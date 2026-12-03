(() => {
  if (window.__REELS_DL_CONTENT__) return;
  window.__REELS_DL_CONTENT__ = true;

  const SHORTCODE_PATH_RE = /\/(?:reels?|p)\/([A-Za-z0-9_-]+)/;
  let toastEl = null;
  let toastTimer = null;
  let pendingRequestCounter = 0;

  function showToast(message, variant = "info") {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.className = "reels-dl-toast";
      document.documentElement.appendChild(toastEl);
    }

    toastEl.textContent = message;
    toastEl.dataset.variant = variant;
    toastEl.classList.add("reels-dl-toast--visible");

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      if (toastEl) {
        toastEl.classList.remove("reels-dl-toast--visible");
      }
    }, 3000);
  }

  function getVisibleArea(rect) {
    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const xOverlap = Math.max(0, Math.min(rect.right, vw) - Math.max(rect.left, 0));
    const yOverlap = Math.max(0, Math.min(rect.bottom, vh) - Math.max(rect.top, 0));
    return xOverlap * yOverlap;
  }

  function findActiveVideo() {
    const videos = Array.from(document.querySelectorAll("video"));
    if (videos.length === 0) return null;

    const vw = window.innerWidth || document.documentElement.clientWidth;
    const vh = window.innerHeight || document.documentElement.clientHeight;
    const centerX = vw / 2;
    const centerY = vh / 2;

    let bestVideo = null;
    let bestScore = 0;

    for (const video of videos) {
      const rect = video.getBoundingClientRect();
      if (rect.width < 80 || rect.height < 80) continue;

      const visibleArea = getVisibleArea(rect);
      if (visibleArea <= 0) continue;

      const totalArea = rect.width * rect.height;
      const visibilityRatio = visibleArea / totalArea;
      if (visibilityRatio < 0.2) continue;

      const vCenterX = rect.left + rect.width / 2;
      const vCenterY = rect.top + rect.height / 2;
      const dist = Math.hypot(vCenterX - centerX, vCenterY - centerY);
      const centerBonus = Math.max(0, 1 - dist / Math.hypot(vw, vh));
      const playingBonus = !video.paused && !video.ended ? 1.5 : 1.0;

      const score = visibleArea * playingBonus * (0.5 + centerBonus);
      if (score > bestScore) {
        bestScore = score;
        bestVideo = video;
      }
    }

    return bestVideo;
  }

  function extractShortcodeFromContext(video) {
    if (video) {
      let el = video;
      for (let i = 0; i < 10 && el; i++) {
        const links = el.querySelectorAll
          ? el.querySelectorAll('a[href*="/reel/"], a[href*="/reels/"], a[href*="/p/"]')
          : [];
        for (const link of links) {
          const href = link.getAttribute("href") || "";
          const match = href.match(SHORTCODE_PATH_RE);
          if (match && match[1]) {
            return match[1];
          }
        }
        if (el.tagName === "ARTICLE") break;
        el = el.parentElement;
      }
    }

    const pathMatch = window.location.pathname.match(SHORTCODE_PATH_RE);
    if (pathMatch && pathMatch[1]) {
      return pathMatch[1];
    }

    return null;
  }

  function resolveVideoUrlFromMainWorld(video, shortcode) {
    return new Promise((resolve) => {
      const requestId = `reels-dl-${Date.now()}-${++pendingRequestCounter}`;
      let settled = false;

      if (video) {
        video.setAttribute("data-reels-dl-target", "1");
      }

      const cleanup = () => {
        if (video) {
          video.removeAttribute("data-reels-dl-target");
        }
        window.removeEventListener("reels-dl-response", onResponse);
      };

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve({
          ok: false,
          error: "Tempo esgotado ao localizar o vídeo do Reel.",
        });
      }, 8000);

      function onResponse(event) {
        const detail = (event && event.detail) || {};
        if (detail.requestId !== requestId) return;
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        cleanup();
        resolve(detail);
      }

      window.addEventListener("reels-dl-response", onResponse);
      window.dispatchEvent(
        new CustomEvent("reels-dl-request", {
          detail: { requestId, shortcode },
        })
      );
    });
  }

  async function downloadReel(targetVideo) {
    const video = targetVideo || findActiveVideo();
    const shortcode = extractShortcodeFromContext(video);

    if (!video && !shortcode) {
      showToast("Nenhum Reel visível na tela.", "error");
      return { ok: false, error: "Nenhum Reel visível na tela." };
    }

    showToast("Localizando vídeo do Reel...", "info");

    const resolved = await resolveVideoUrlFromMainWorld(video, shortcode);
    if (!resolved || !resolved.ok || !resolved.url) {
      const errMsg =
        (resolved && resolved.error) ||
        "Não foi possível obter o vídeo deste Reel.";
      showToast(errMsg, "error");
      return { ok: false, error: errMsg };
    }

    const finalCode = resolved.shortcode || shortcode || Date.now();
    const filename = `instagram_reel_${finalCode}.mp4`;

    return new Promise((resolve) => {
      chrome.runtime.sendMessage(
        {
          type: "START_DOWNLOAD",
          url: resolved.url,
          filename,
        },
        (response) => {
          if (chrome.runtime.lastError || !response || !response.ok) {
            const errMsg =
              (response && response.error) ||
              (chrome.runtime.lastError && chrome.runtime.lastError.message) ||
              "Erro ao iniciar download.";
            showToast(errMsg, "error");
            resolve({ ok: false, error: errMsg });
          } else {
            showToast("Download do Reel iniciado!", "success");
            resolve({ ok: true });
          }
        }
      );
    });
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.type !== "DOWNLOAD_ACTIVE_REEL") {
      return false;
    }

    downloadReel(null).then(sendResponse);
    return true;
  });

  function createDownloadButton(video) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "reels-dl-btn";
    btn.title = "Baixar este Reel (1 clique)";
    btn.setAttribute("aria-label", "Baixar este Reel");
    btn.innerHTML = `
      <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
        <polyline points="7 10 12 15 17 10"/>
        <line x1="12" y1="15" x2="12" y2="3"/>
      </svg>
    `;

    btn.addEventListener(
      "click",
      async (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (btn.dataset.loading === "1") return;
        btn.dataset.loading = "1";
        btn.classList.add("reels-dl-btn--loading");
        try {
          await downloadReel(video);
        } finally {
          btn.dataset.loading = "0";
          btn.classList.remove("reels-dl-btn--loading");
        }
      },
      true
    );

    return btn;
  }

  function attachButtonsToVideos() {
    const videos = document.querySelectorAll("video");
    for (const video of videos) {
      if (video.dataset.reelsDlAttached === "1") continue;
      const rect = video.getBoundingClientRect();
      if (rect.width < 120 || rect.height < 120) continue;

      const container = video.parentElement;
      if (!container) continue;

      const computedPos = window.getComputedStyle(container).position;
      if (computedPos === "static") {
        container.style.position = "relative";
      }

      if (!container.querySelector(":scope > .reels-dl-btn")) {
        const btn = createDownloadButton(video);
        container.appendChild(btn);
      }

      video.dataset.reelsDlAttached = "1";
    }
  }

  let scanScheduled = false;
  function scheduleScan() {
    if (scanScheduled) return;
    scanScheduled = true;
    requestAnimationFrame(() => {
      scanScheduled = false;
      attachButtonsToVideos();
    });
  }

  const observer = new MutationObserver(scheduleScan);
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
  });

  window.addEventListener("scroll", scheduleScan, { passive: true });
  attachButtonsToVideos();
})();

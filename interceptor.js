(() => {
  if (window.__REELS_DL_INTERCEPTOR__) return;
  window.__REELS_DL_INTERCEPTOR__ = true;

  const IG_APP_ID = "936619743392459";
  const SHORTCODE_ALPHABET =
    "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

  const mediaByShortcode = new Map();
  const mediaById = new Map();

  function normalizeId(rawId) {
    if (rawId === null || rawId === undefined) return "";
    return String(rawId).split("_")[0];
  }

  function isValidHttpUrl(url) {
    return typeof url === "string" && /^https?:\/\//i.test(url) && !url.startsWith("blob:");
  }

  function pickBestVideoVersion(versions) {
    if (!Array.isArray(versions) || versions.length === 0) return null;
    let best = null;
    let bestScore = -1;
    for (const v of versions) {
      if (!v || !isValidHttpUrl(v.url)) continue;
      const w = Number(v.width) || 0;
      const h = Number(v.height) || 0;
      const score = w * h;
      if (!best || score > bestScore) {
        best = v.url;
        bestScore = score;
      }
    }
    return best;
  }

  function storeMedia(shortcode, id, url) {
    if (!isValidHttpUrl(url)) return;
    if (shortcode && typeof shortcode === "string") {
      mediaByShortcode.set(shortcode, url);
    }
    const cleanId = normalizeId(id);
    if (cleanId) {
      mediaById.set(cleanId, url);
    }
  }

  function extractMediaFromObject(root) {
    if (!root || typeof root !== "object") return;
    const stack = [root];
    const visited = new Set();
    let steps = 0;
    const MAX_STEPS = 8000;

    while (stack.length > 0 && steps < MAX_STEPS) {
      const node = stack.pop();
      steps++;

      if (!node || typeof node !== "object" || visited.has(node)) continue;
      visited.add(node);

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          const item = node[i];
          if (item && typeof item === "object") stack.push(item);
        }
        continue;
      }

      const shortcode = node.code || node.shortcode;
      const id = node.pk || node.id;

      let videoUrl = pickBestVideoVersion(node.video_versions);
      if (!videoUrl && isValidHttpUrl(node.playable_url_quality_hd)) {
        videoUrl = node.playable_url_quality_hd;
      }
      if (!videoUrl && isValidHttpUrl(node.playable_url)) {
        videoUrl = node.playable_url;
      }
      if (!videoUrl && isValidHttpUrl(node.video_url)) {
        videoUrl = node.video_url;
      }

      if (videoUrl && (shortcode || id)) {
        storeMedia(shortcode, id, videoUrl);
      }

      const keys = Object.keys(node);
      for (let i = 0; i < keys.length; i++) {
        const val = node[keys[i]];
        if (val && typeof val === "object") {
          stack.push(val);
        }
      }
    }
  }

  function tryParseAndExtract(text) {
    if (typeof text !== "string" || text.length < 20) return;
    if (
      !text.includes("video_versions") &&
      !text.includes("video_url") &&
      !text.includes("playable_url")
    ) {
      return;
    }

    const cleaned = text.replace(/^for\s*\(;;\);\s*/, "");
    try {
      const parsed = JSON.parse(cleaned);
      extractMediaFromObject(parsed);
    } catch {
      // Some Instagram responses contain newline-delimited JSON
      const lines = cleaned.split("\n");
      if (lines.length > 1) {
        for (const line of lines) {
          const trimmed = line.trim();
          if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
            try {
              extractMediaFromObject(JSON.parse(trimmed));
            } catch {
              // ignore
            }
          }
        }
      }
    }
  }

  // Hook fetch
  const originalFetch = window.fetch;
  if (typeof originalFetch === "function") {
    window.fetch = async function (...args) {
      const response = await originalFetch.apply(this, args);
      try {
        const reqUrl =
          typeof args[0] === "string"
            ? args[0]
            : args[0] && typeof args[0].url === "string"
              ? args[0].url
              : "";
        if (
          reqUrl.includes("instagram.com") ||
          reqUrl.startsWith("/") ||
          reqUrl.includes("graphql")
        ) {
          const clone = response.clone();
          clone.text().then(tryParseAndExtract).catch(() => {});
        }
      } catch {
        // ignore
      }
      return response;
    };
  }

  // Hook XMLHttpRequest
  const origXhrOpen = XMLHttpRequest.prototype.open;
  const origXhrSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url, ...rest) {
    this.__reelsDlUrl = typeof url === "string" ? url : "";
    return origXhrOpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener("load", function () {
      try {
        if (this.responseType === "" || this.responseType === "text") {
          tryParseAndExtract(this.responseText);
        } else if (this.responseType === "json" && this.response) {
          extractMediaFromObject(this.response);
        }
      } catch {
        // ignore
      }
    });
    return origXhrSend.apply(this, args);
  };

  function scanScriptTags() {
    const scripts = document.querySelectorAll('script[type="application/json"]');
    for (const script of scripts) {
      if (script.dataset.reelsDlScanned) continue;
      script.dataset.reelsDlScanned = "1";
      tryParseAndExtract(script.textContent);
    }
  }

  function shortcodeToMediaId(shortcode) {
    if (!shortcode || typeof shortcode !== "string") return null;
    // Strip any query/extra suffix
    const clean = shortcode.trim();
    if (!/^[A-Za-z0-9_-]+$/.test(clean)) return null;
    try {
      let id = 0n;
      for (let i = 0; i < clean.length; i++) {
        const idx = SHORTCODE_ALPHABET.indexOf(clean[i]);
        if (idx === -1) return null;
        id = id * 64n + BigInt(idx);
      }
      return id.toString();
    } catch {
      return null;
    }
  }

  function inspectReactFiberForTarget() {
    const video = document.querySelector('video[data-reels-dl-target="1"]');
    if (!video) return { url: null, shortcode: null, mediaId: null };

    if (isValidHttpUrl(video.currentSrc)) {
      return { url: video.currentSrc, shortcode: null, mediaId: null };
    }
    if (isValidHttpUrl(video.src)) {
      return { url: video.src, shortcode: null, mediaId: null };
    }

    let foundUrl = null;
    let foundShortcode = null;
    let foundId = null;

    let el = video;
    for (let depth = 0; depth < 14 && el; depth++) {
      const keys = Object.keys(el);
      const fiberKey = keys.find(
        (k) => k.startsWith("__reactFiber$") || k.startsWith("__reactProps$")
      );
      if (fiberKey) {
        let fiber = el[fiberKey];
        const visited = new Set();
        for (let step = 0; step < 30 && fiber; step++) {
          if (visited.has(fiber)) break;
          visited.add(fiber);

          const props = fiber.memoizedProps || fiber.pendingProps || fiber;
          if (props && typeof props === "object") {
            const candidates = [
              props,
              props.media,
              props.item,
              props.post,
              props.videoData,
              props.clips,
            ];
            for (const c of candidates) {
              if (!c || typeof c !== "object") continue;
              if (!foundShortcode && typeof (c.code || c.shortcode) === "string") {
                foundShortcode = c.code || c.shortcode;
              }
              if (!foundId && (c.pk || c.id)) {
                foundId = normalizeId(c.pk || c.id);
              }
              if (!foundUrl) {
                foundUrl =
                  pickBestVideoVersion(c.video_versions) ||
                  (isValidHttpUrl(c.playable_url_quality_hd) && c.playable_url_quality_hd) ||
                  (isValidHttpUrl(c.playable_url) && c.playable_url) ||
                  (isValidHttpUrl(c.video_url) && c.video_url) ||
                  (isValidHttpUrl(c.src) && c.src) ||
                  null;
              }
            }
          }

          if (foundUrl && foundShortcode) break;
          fiber = fiber.return;
        }
      }
      if (foundUrl && foundShortcode) break;
      el = el.parentElement;
    }

    if (foundUrl && (foundShortcode || foundId)) {
      storeMedia(foundShortcode, foundId, foundUrl);
    }

    return { url: foundUrl, shortcode: foundShortcode, mediaId: foundId };
  }

  async function fetchFromInstagramApi(shortcode, mediaId) {
    const targetId = mediaId || (shortcode ? shortcodeToMediaId(shortcode) : null);

    if (targetId) {
      try {
        const res = await originalFetch(
          `https://www.instagram.com/api/v1/media/${targetId}/info/`,
          {
            credentials: "include",
            headers: {
              "x-ig-app-id": IG_APP_ID,
              "x-requested-with": "XMLHttpRequest",
            },
          }
        );
        if (res.ok) {
          const data = await res.json();
          extractMediaFromObject(data);
          if (shortcode && mediaByShortcode.has(shortcode)) {
            return mediaByShortcode.get(shortcode);
          }
          if (mediaById.has(targetId)) {
            return mediaById.get(targetId);
          }
        }
      } catch {
        // continue to fallback
      }
    }

    if (shortcode) {
      try {
        const res = await originalFetch(
          `https://www.instagram.com/reel/${encodeURIComponent(shortcode)}/?__a=1&__d=dis`,
          {
            credentials: "include",
            headers: {
              "x-ig-app-id": IG_APP_ID,
              "x-requested-with": "XMLHttpRequest",
            },
          }
        );
        if (res.ok) {
          const text = await res.text();
          tryParseAndExtract(text);
          if (mediaByShortcode.has(shortcode)) {
            return mediaByShortcode.get(shortcode);
          }
        }
      } catch {
        // ignore
      }
    }

    return null;
  }

  window.addEventListener("reels-dl-request", async (event) => {
    const detail = (event && event.detail) || {};
    const requestId = detail.requestId;
    let shortcode = detail.shortcode || null;
    let mediaId = detail.mediaId || null;

    try {
      scanScriptTags();

      const fiberResult = inspectReactFiberForTarget();
      if (!shortcode && fiberResult.shortcode) shortcode = fiberResult.shortcode;
      if (!mediaId && fiberResult.mediaId) mediaId = fiberResult.mediaId;

      let url = fiberResult.url;

      if (!url && shortcode && mediaByShortcode.has(shortcode)) {
        url = mediaByShortcode.get(shortcode);
      }
      if (!url && mediaId && mediaById.has(mediaId)) {
        url = mediaById.get(mediaId);
      }

      if (!url && (shortcode || mediaId)) {
        url = await fetchFromInstagramApi(shortcode, mediaId);
      }

      window.dispatchEvent(
        new CustomEvent("reels-dl-response", {
          detail: {
            requestId,
            ok: Boolean(url),
            url: url || null,
            shortcode: shortcode || null,
            error: url ? null : "Não foi possível extrair a URL do vídeo deste Reel.",
          },
        })
      );
    } catch (err) {
      window.dispatchEvent(
        new CustomEvent("reels-dl-response", {
          detail: {
            requestId,
            ok: false,
            url: null,
            shortcode,
            error: err && err.message ? err.message : "Erro interno ao extrair vídeo.",
          },
        })
      );
    }
  });
})();

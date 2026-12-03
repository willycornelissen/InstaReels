const BADGE_RESET_MS = 2500;

function setTabBadge(tabId, text, color) {
  if (typeof tabId !== "number") return;
  chrome.action.setBadgeText({ tabId, text });
  if (color) {
    chrome.action.setBadgeBackgroundColor({ tabId, color });
  }
  if (text && text !== "...") {
    setTimeout(() => {
      chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
    }, BADGE_RESET_MS);
  }
}

chrome.action.onClicked.addListener(async (tab) => {
  if (!tab || typeof tab.id !== "number") return;

  if (!tab.url || !/^https?:\/\/([^/]+\.)?instagram\.com\//i.test(tab.url)) {
    setTabBadge(tab.id, "IG?", "#E1306C");
    return;
  }

  setTabBadge(tab.id, "...", "#405DE6");

  try {
    const response = await chrome.tabs.sendMessage(tab.id, {
      type: "DOWNLOAD_ACTIVE_REEL",
    });

    if (response && response.ok) {
      setTabBadge(tab.id, "OK", "#2E7D32");
    } else {
      setTabBadge(tab.id, "ERR", "#C62828");
    }
  } catch (err) {
    console.error("[InstaReels DL] Falha ao comunicar com a aba:", err);
    setTabBadge(tab.id, "ERR", "#C62828");
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.type !== "START_DOWNLOAD") {
    return false;
  }

  const tabId = sender.tab ? sender.tab.id : undefined;
  const { url, filename } = message;

  if (!url || typeof url !== "string") {
    if (tabId !== undefined) setTabBadge(tabId, "ERR", "#C62828");
    sendResponse({ ok: false, error: "URL de vídeo inválida." });
    return false;
  }

  chrome.downloads.download(
    {
      url,
      filename: filename || `instagram_reel_${Date.now()}.mp4`,
      saveAs: false,
      conflictAction: "uniquify",
    },
    (downloadId) => {
      if (chrome.runtime.lastError || !downloadId) {
        const errMsg = chrome.runtime.lastError
          ? chrome.runtime.lastError.message
          : "Falha ao iniciar download.";
        console.error("[InstaReels DL] Erro no download:", errMsg);
        if (tabId !== undefined) setTabBadge(tabId, "ERR", "#C62828");
        sendResponse({ ok: false, error: errMsg });
      } else {
        if (tabId !== undefined) setTabBadge(tabId, "OK", "#2E7D32");
        sendResponse({ ok: true, downloadId });
      }
    }
  );

  return true;
});

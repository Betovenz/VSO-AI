// ShopFlowV1 — service worker. The whole app (queue, Shopee details, Flow calls,
// storage) runs in the app page (app.html). The toolbar popup asks this worker
// to open (or focus) that page; links pasted in the popup ride along in the
// URL hash (#add=...) and the app page adds them to the queue.

const APP_URL = chrome.runtime.getURL("app.html");

async function openApp(addText = "") {
  const hash = addText ? `#add=${encodeURIComponent(addText)}` : "";
  const [existing] = await chrome.tabs.query({ url: `${APP_URL}*` });
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true, ...(hash ? { url: APP_URL + hash } : {}) });
    await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
    return;
  }
  await chrome.tabs.create({ url: APP_URL + hash, active: true });
}

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (sender.id !== chrome.runtime.id || message?.type !== "open-app") return false;
  openApp(typeof message.add === "string" ? message.add.slice(0, 20_000) : "")
    .then(() => reply({ ok: true }), (error) => reply({ ok: false, error: String(error?.message || error) }));
  return true;
});

// Without a popup (older builds) the icon still opens the app.
chrome.action.onClicked.addListener(() => { void openApp(); });
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install" || details.reason === "update") void openApp();
});

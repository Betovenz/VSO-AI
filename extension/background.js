// ShopFlowV1 — service worker. The whole app (queue, Shopee details, Flow calls,
// storage) runs in the app page (app.html). The toolbar popup asks this worker
// to open (or focus) that page; links pasted in the popup ride along in the
// URL hash (#add=...) and the app page adds them to the queue.

const APP_URL = chrome.runtime.getURL("app.html");
const NATIVE_HOST = "com.flow2face.bridge";

let bridgeWakeInFlight = null;
function ensureBridge() {
  if (!chrome.runtime?.sendNativeMessage) return Promise.resolve({ ok: false });
  if (bridgeWakeInFlight) return bridgeWakeInFlight;
  bridgeWakeInFlight = new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST, { action: "ensure" }, (resp) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(resp || { ok: true });
        }
      });
    } catch (err) {
      resolve({ ok: false, error: String(err?.message || err) });
    }
  }).finally(() => { bridgeWakeInFlight = null; });
  return bridgeWakeInFlight;
}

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
  if (sender.id !== chrome.runtime.id) return false;
  if (message?.type === "open-app") {
    openApp(typeof message.add === "string" ? message.add.slice(0, 20_000) : "")
      .then(() => reply({ ok: true }), (error) => reply({ ok: false, error: String(error?.message || error) }));
    return true;
  }
  if (message?.type === "open-sidepanel") {
    const winId = message.windowId;
    const open = chrome.sidePanel?.open
      ? (winId ? chrome.sidePanel.open({ windowId: winId }) : Promise.reject(new Error("ไม่มี windowId")))
      : Promise.reject(new Error("เบราว์เซอร์ไม่รองรับ Side Panel"));
    open.then(() => reply({ ok: true }), (error) => reply({ ok: false, error: String(error?.message || error) }));
    return true;
  }
  if (message?.type === "ensure-bridge") {
    ensureBridge().then((res) => reply(res));
    return true;
  }
  return false;
});

// Wake up the shared folder bridge when Chrome starts or extension loads.
void ensureBridge();
chrome.runtime.onStartup?.addListener(() => { void ensureBridge(); });

// Without a popup (older builds) the icon still opens the app.
chrome.action.onClicked.addListener(() => { void openApp(); });
chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install" || details.reason === "update") void openApp();
});

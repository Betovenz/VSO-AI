// Flow2Face toolbar popup: log in with one serial, then "เปิดโปรแกรม".
// The service worker opens (or focuses) the app page; the app page is locked
// until a serial is logged in (see lib/license.js).
import { checkLicense, login, logout, maskSerial, formatExpiry } from "./lib/license.js";

const $ = (sel) => document.querySelector(sel);
const form = $("[data-login]");
const input = $("#serial");
const loginBtn = $("[data-login-btn]");
const errorNode = $("[data-error]");

async function openApp() {
  try {
    await chrome.runtime.sendMessage({ type: "open-app" });
  } finally {
    window.close();
  }
}

async function openSidePanel(mode = "reels") {
  try {
    try { localStorage.setItem("vso-sp-tab", mode); } catch { /* ignore */ }
    chrome.storage?.local?.set?.({ vsoSpTab: mode, vsoSpTabAt: Date.now() });
    const win = await chrome.windows.getCurrent();
    if (chrome.sidePanel?.open && win?.id) {
      await chrome.sidePanel.open({ windowId: win.id });
    } else {
      await chrome.runtime.sendMessage({ type: "open-sidepanel", windowId: win?.id });
    }
  } finally {
    window.close();
  }
}

function showLogin(message = "") {
  $("[data-session]").hidden = true;
  form.hidden = false;
  errorNode.textContent = message;
  input.focus();
}

function showSession(state) {
  form.hidden = true;
  $("[data-session]").hidden = false;
  $("[data-serial]").textContent = maskSerial(state.serial);
  $("[data-expiry]").textContent = formatExpiry(state.expiresAt);
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  const serial = input.value.trim();
  if (!serial) { showLogin("กรุณากรอกโค้ดเข้าใช้งาน"); return; }
  loginBtn.disabled = true;
  loginBtn.textContent = "กำลังตรวจสอบ…";
  errorNode.textContent = "";
  try {
    const state = await login(serial);
    input.value = "";
    showSession(state);
  } catch (error) {
    showLogin(error.message || "เข้าสู่ระบบไม่สำเร็จ");
    input.select();
  } finally {
    loginBtn.disabled = false;
    loginBtn.textContent = "เข้าสู่ระบบ";
  }
});

$("[data-open-app]").addEventListener("click", openApp);
document.querySelectorAll("[data-open-sidepanel]").forEach((btn) => {
  btn.addEventListener("click", () => openSidePanel(btn.dataset.openSidepanel || "reels"));
});
$("[data-logout]").addEventListener("click", async () => {
  await logout();
  // an open app page locks itself when the login is gone
  showLogin("");
});

async function showFlow() {
  const flowNode = $("[data-flow]");
  let cls = "";
  let text = "ตรวจ Flow ไม่ได้";
  try {
    // The app page checks sign-in itself; here an open Flow tab is enough.
    const tabs = await chrome.tabs.query({ url: "https://flow.google.com/*" });
    [cls, text] = tabs.length ? ["ok", "เปิด Flow อยู่"] : ["bad", "ยังไม่ได้เปิด Flow"];
  } catch { /* keep the fallback text */ }
  const dot = document.createElement("span");
  dot.className = "dot";
  dot.setAttribute("aria-hidden", "true");
  flowNode.className = `flow ${cls}`;
  flowNode.replaceChildren(dot, text);
}

$("[data-version]").textContent = `v${chrome.runtime.getManifest().version}`;
showFlow();
checkLicense().then((res) => (res.ok ? showSession(res.state) : showLogin(res.error)));

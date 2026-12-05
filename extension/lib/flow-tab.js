// Drives the signed-in flow.google.com tab of this Chrome profile from the
// ShopFlowV1 app page (an extension page, so chrome.tabs and chrome.scripting are
// available). Moved from the old background.js bridge; behaviour is unchanged.

const FLOW_HOME = "https://flow.google.com/";
const RECAPTCHA_SITE_KEY = "6LdsFiUsAAAAAIjVDZcuLhaHiDn5nnHVXVRQGeMV";
let reloading = null;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ------------------------------------------------------------------ Flow tab
function isFlowApp(url) {
  try {
    const parsed = new URL(url || "");
    return parsed.hostname === "flow.google.com" && !parsed.pathname.startsWith("/about");
  } catch {
    return false;
  }
}

async function findFlowTab() {
  const tabs = await chrome.tabs.query({ url: "https://flow.google.com/*" });
  return tabs
    .filter((tab) => isFlowApp(tab.url))
    .sort((a, b) => (b.lastAccessed || 0) - (a.lastAccessed || 0))[0] || null;
}

/** Wait until the tab has really LOADED flow.google.com. A freshly created or
 *  navigated tab reports status "complete" while it is still about:blank (or the
 *  previous page), which made commands run in an empty page before. */
async function waitComplete(tabId, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error("แท็บ Flow ถูกปิด");
    const url = String(tab.url || "");
    if (tab.status === "complete" && !tab.pendingUrl) {
      if (/^https:\/\/accounts\.google\.com\//.test(url)) {
        throw new Error("Flow ให้ล็อกอิน Google ก่อน — ล็อกอินในแท็บ Flow ของ Chrome นี้แล้วลองใหม่");
      }
      if (/^https:\/\/flow\.google\.com\/about/.test(url)) {
        throw new Error("แท็บ Flow ยังไม่ได้ล็อกอิน (อยู่หน้า flow.google.com/about) — ล็อกอินแล้วลองใหม่");
      }
      if (isFlowApp(url)) return tab;
    }
    await wait(400);
  }
  throw new Error("แท็บ Flow โหลดไม่เสร็จภายในเวลาที่กำหนด");
}

function projectUrl(projectId) {
  return /^[A-Za-z0-9-]{8,64}$/.test(String(projectId || "")) ? `${FLOW_HOME}project/${projectId}` : "";
}

/** The Flow tab to run in; opens one in the background if there is none, and
 *  parks it on a project page when it is not on any project yet. */
async function ensureFlowTab(projectId) {
  if (reloading) await reloading;
  let tab = await findFlowTab();
  if (!tab) {
    tab = await chrome.tabs.create({ url: projectUrl(projectId) || FLOW_HOME, active: false });
    await wait(500);
    await waitComplete(tab.id);
    await wait(4000);
    tab = await chrome.tabs.get(tab.id);
  }
  const target = projectUrl(projectId);
  if (target && !String(tab.url || "").startsWith(`${FLOW_HOME}project/`)) {
    await chrome.tabs.update(tab.id, { url: target });
    await wait(500); // the old page still reads "complete" until navigation starts
    await waitComplete(tab.id);
    await wait(4000);
  }
  return tab.id;
}

async function runInTab(tabId, func, arg) {
  // Never run Flow code anywhere but a loaded flow.google.com page; retry briefly while navigating.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await waitComplete(tabId, 30000);
    try {
      const out = await chrome.scripting.executeScript({ target: { tabId }, world: "MAIN", func, args: [arg] });
      return out?.[0]?.result;
    } catch (error) {
      const msg = String(error?.message || error || "");
      if (attempt < 2 && /Execution context|Cannot find context|Cannot access|frame was removed/i.test(msg)) {
        await wait(800);
        continue;
      }
      throw error;
    }
  }
}

// ------------------------------------------------------------------ in-page
// These run inside flow.google.com (MAIN world) and may only use their argument.
async function flowRpcInPage(input) {
  const page = (typeof window !== "undefined" && window.WIZ_global_data) || {};
  const at = String(page.SNlM0e || "");
  const sid = String(page.FdrFJe || "");
  const bl = String(page.cfb2h || "");
  if (!at || !bl) return { ok: false, error: `page tokens missing at=${Boolean(at)} bl=${Boolean(bl)} url=${location.href}` };
  const rpcId = String(input && input.rpcId || "");
  if (!/^[A-Za-z0-9]{4,12}$/.test(rpcId)) return { ok: false, error: "invalid rpcId" };
  const sourcePath = String(input.sourcePath || location.pathname || "/");
  const freq = JSON.stringify([[[rpcId, JSON.stringify(input.payload), null, "generic"]]]);
  const params = new URLSearchParams({
    rpcids: rpcId, "source-path": sourcePath, bl,
    hl: document.documentElement.lang || "en",
    _reqid: String(Math.floor(Math.random() * 900000) + 100000), rt: "c",
  });
  if (sid) params.set("f.sid", sid);
  let text = "";
  try {
    const response = await fetch(`/_/AiSandboxAngularFrontend/data/batchexecute?${params}`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8", "X-Same-Domain": "1" },
      body: `f.req=${encodeURIComponent(freq)}&at=${encodeURIComponent(at)}&`,
    });
    text = await response.text();
    if (!response.ok) {
      const ra = parseInt(response.headers.get("retry-after") || "", 10);
      return { ok: false, error: `HTTP ${response.status}`, body: text.slice(0, 400), retryAfterSec: Number.isFinite(ra) && ra > 0 ? ra : 0 };
    }
  } catch (error) {
    return { ok: false, error: String(error && error.message || error) };
  }
  let frame;
  const visit = (value) => {
    if (frame !== undefined || !Array.isArray(value)) return;
    if (value[0] === "wrb.fr" && value[1] === rpcId) { frame = value; return; }
    for (const child of value) visit(child);
  };
  for (const rawLine of String(text).replace(/^\)\]\}'\s*/, "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("[")) continue;
    try { visit(JSON.parse(line)); } catch { /* length prefix */ }
    if (frame !== undefined) break;
  }
  if (frame === undefined) return { ok: false, error: `${rpcId} response frame missing`, body: text.slice(0, 400) };
  if (typeof frame[2] !== "string") return { ok: false, error: `${rpcId} rejected`, body: JSON.stringify(frame).slice(0, 400) };
  try {
    return { ok: true, payload: JSON.parse(frame[2]) };
  } catch (error) {
    return { ok: false, error: `parse failed: ${error && error.message || error}`, body: frame[2].slice(0, 400) };
  }
}

async function mintRecaptchaInPage(input) {
  try {
    const deadline = Date.now() + 20000;
    while ((typeof grecaptcha === "undefined" || !grecaptcha.enterprise) && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    if (typeof grecaptcha === "undefined" || !grecaptcha.enterprise) {
      return { token: null, error: `grecaptcha.enterprise not ready at ${location.href}` };
    }
    await new Promise((resolve) => grecaptcha.enterprise.ready(resolve));
    const token = await Promise.race([
      grecaptcha.enterprise.execute(input.siteKey, { action: input.action }),
      new Promise((_, reject) => setTimeout(() => reject(new Error("reCAPTCHA execute timed out")), 15000)),
    ]);
    return { token, error: null };
  } catch (error) {
    return { token: null, error: error && error.message || String(error) };
  }
}

function pageState() {
  return {
    url: location.href,
    hasTokens: Boolean(window.WIZ_global_data && window.WIZ_global_data.SNlM0e),
  };
}

// ------------------------------------------------------------------ exports
/** Reject when the job is cancelled or the call takes too long; the in-page
 *  work itself cannot be interrupted, its late result is simply ignored. */
function guarded(promise, { signal, timeoutMs = 120_000, label = "Flow" } = {}) {
  if (signal?.aborted) return Promise.reject(new Error("ยกเลิกโดยผู้ใช้"));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} ไม่ตอบภายใน ${Math.round(timeoutMs / 1000)}s`)), timeoutMs);
    const onAbort = () => { clearTimeout(timer); reject(new Error("ยกเลิกโดยผู้ใช้")); };
    signal?.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); resolve(value); },
      (error) => { clearTimeout(timer); signal?.removeEventListener("abort", onAbort); reject(error); },
    );
  });
}

/** Run one Flow RPC in the Flow tab. Throws with Flow's own rejection text. */
export function runRpc(rpcId, payload, { projectId = "", sourcePath = "/", signal, timeoutMs = 120_000 } = {}) {
  return guarded((async () => {
    const tabId = await ensureFlowTab(projectId);
    const result = await runInTab(tabId, flowRpcInPage, { rpcId, payload, sourcePath });
    if (!result?.ok) {
      const detail = String(result?.body || "").replace(/\s+/g, " ").slice(0, 300);
      const err = new Error(`${result?.error || `${rpcId} failed`}${detail ? ` — ${detail}` : ""}`);
      if (result?.retryAfterSec > 0) err.retryAfterMs = Math.min(60_000, result.retryAfterSec * 1000);
      throw err;
    }
    return result.payload;
  })(), { signal, timeoutMs, label: rpcId });
}

const MINT_MIN_SPACING_MS = 4000;
let mintChain = Promise.resolve();
let lastMintAt = 0;

function gateMint(fn) {
  const run = async () => {
    const since = Date.now() - lastMintAt;
    if (since < MINT_MIN_SPACING_MS) await wait(MINT_MIN_SPACING_MS - since);
    lastMintAt = Date.now();
    return fn();
  };
  const next = mintChain.then(run, run);
  mintChain = next.catch(() => {});
  return next;
}

/** reCAPTCHA Enterprise token for `action`, minted in the Flow tab (2 tries). */
export function mintCaptcha(action, projectId = "", signal) {
  return guarded(gateMint(async () => {
    const tabId = await ensureFlowTab(projectId);
    let lastError = "reCAPTCHA Enterprise is not ready";
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const result = await runInTab(tabId, mintRecaptchaInPage, { siteKey: RECAPTCHA_SITE_KEY, action }).catch((e) => ({ error: e.message }));
      if (typeof result?.token === "string" && result.token) return result.token;
      lastError = result?.error || lastError;
      if (attempt === 0) await wait(2000);
    }
    throw new Error(`ขอ reCAPTCHA ไม่สำเร็จ: ${lastError}`);
  }), { signal, timeoutMs: 90_000, label: "reCAPTCHA" });
}

/** Reload the Flow tab (after captcha / unusual-activity rejections). */
export function reloadFlow(projectId = "") {
  if (!reloading) {
    reloading = (async () => {
      const tab = await findFlowTab();
      const url = projectUrl(projectId) || FLOW_HOME;
      const target = tab
        ? await chrome.tabs.update(tab.id, { url })
        : await chrome.tabs.create({ url, active: false });
      await wait(500);
      await waitComplete(target.id);
      await wait(8000);
    })().finally(() => { reloading = null; });
  }
  return reloading;
}

/** Bring the Flow tab to the front (or open one) so the user can sign in. */
export async function openFlow() {
  const tabs = await chrome.tabs.query({ url: "https://flow.google.com/*" });
  const tab = tabs.find((t) => isFlowApp(t.url)) || tabs[0];
  if (tab) {
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
  } else {
    await chrome.tabs.create({ url: FLOW_HOME, active: true });
  }
}

/** For the status chip: is there a signed-in Flow tab with its page tokens? */
export async function flowStatus() {
  const tab = await findFlowTab();
  if (!tab) return { flowReady: false, detail: "ยังไม่มีแท็บ flow.google.com — กด \"เปิดแท็บ Flow\" แล้วล็อกอิน" };
  try {
    if (tab.status !== "complete") return { flowReady: false, detail: "แท็บ Flow กำลังโหลด…" };
    const out = await chrome.scripting.executeScript({ target: { tabId: tab.id }, world: "MAIN", func: pageState, args: [null] });
    const state = out?.[0]?.result;
    if (!state?.hasTokens) return { flowReady: false, detail: "แท็บ Flow ยังโหลดไม่เสร็จหรือยังไม่ได้ล็อกอิน" };
    return { flowReady: true, detail: "Flow พร้อม", url: state.url };
  } catch (error) {
    return { flowReady: false, detail: `อ่านแท็บ Flow ไม่ได้: ${error.message}` };
  }
}

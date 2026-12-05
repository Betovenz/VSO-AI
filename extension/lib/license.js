// License login: one serial, checked against the same Firestore license server
// as AutomateTik (collection "licenses", document id = serial). A serial is valid
// while its document has status "active" and expiresAt (if set) is in the future.
// Used by the toolbar popup (login form) and the app page (locked until logged in).

const CONFIG = {
  projectId: "autonimationgt-license",
  apiKey: "AIzaSyCmlpiiOOLWFh7c8z-IHYKtUzia6AaK_Ps",
};
/** Where licenses (and each serial's Facebook pages, lib/page-sync.js) live. */
export const LICENSE_SERVER = CONFIG;
const STORAGE_KEY = "license";
const RECHECK_MS = 6 * 60 * 60 * 1000; // ask the server again after 6 h
const OFFLINE_GRACE_MS = 3 * 24 * 60 * 60 * 1000; // keep working offline for 3 days

class LicenseError extends Error {
  constructor(message, { network = false } = {}) {
    super(message);
    this.network = network;
  }
}

const field = (fields, key) => fields?.[key] || {};
const str = (fields, key) => String(field(fields, key).stringValue ?? "").trim();

/** Ask the license server about a serial. Returns the license state or throws. */
export async function validateSerial(serial, { fetchImpl = fetch } = {}) {
  const clean = String(serial || "").trim();
  if (!clean) throw new LicenseError("กรุณากรอกโค้ดเข้าใช้งาน");
  if (clean.length > 200 || /[/\\?#]/.test(clean)) throw new LicenseError("โค้ดไม่ถูกต้อง");
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(CONFIG.projectId)}`
    + `/databases/(default)/documents/licenses/${encodeURIComponent(clean)}?key=${encodeURIComponent(CONFIG.apiKey)}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  let res;
  try {
    res = await fetchImpl(url, { signal: controller.signal, cache: "no-store" });
  } catch (error) {
    throw new LicenseError(error?.name === "AbortError" ? "เชื่อมต่อเซิร์ฟเวอร์ช้าเกินไป กรุณาลองใหม่" : "เชื่อมต่อเซิร์ฟเวอร์ไม่ได้ — ตรวจอินเทอร์เน็ตแล้วลองใหม่", { network: true });
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 404) throw new LicenseError("โค้ดไม่ถูกต้อง");
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status >= 500) throw new LicenseError("เซิร์ฟเวอร์ไม่ตอบ กรุณาลองใหม่", { network: true });
    throw new LicenseError(data?.error?.message || "ตรวจสอบโค้ดไม่สำเร็จ");
  }
  const fields = data.fields || {};
  if (!Object.keys(fields).length) throw new LicenseError("โค้ดไม่ถูกต้อง");
  if (str(fields, "status").toLowerCase() !== "active") throw new LicenseError("โค้ดนี้ถูกปิดการใช้งาน");
  const expiresAt = field(fields, "expiresAt").timestampValue || null;
  const expiresMs = expiresAt ? Date.parse(expiresAt) : NaN;
  if (Number.isFinite(expiresMs) && expiresMs <= Date.now()) throw new LicenseError("โค้ดนี้หมดอายุแล้ว");
  return { serial: clean, status: "active", expiresAt, checkedAt: Date.now() };
}

function storage() {
  const area = globalThis.chrome?.storage?.local;
  if (!area) throw new LicenseError("เปิดหน้านี้ได้เฉพาะใน Chrome extension");
  return area;
}

export async function getLicense() {
  const out = await storage().get(STORAGE_KEY);
  return out?.[STORAGE_KEY] || null;
}

export async function login(serial) {
  const state = await validateSerial(serial);
  await storage().set({ [STORAGE_KEY]: state });
  return state;
}

export async function logout() {
  await storage().remove(STORAGE_KEY);
}

/** Is this browser logged in? Re-asks the server every few hours; a revoked or
 *  expired serial logs out. Offline, a recent good check is still accepted. */
export async function checkLicense({ force = false } = {}) {
  let state;
  try {
    state = await getLicense();
  } catch (error) {
    return { ok: false, error: error.message };
  }
  if (!state?.serial) return { ok: false, error: "" };
  const expiresMs = state.expiresAt ? Date.parse(state.expiresAt) : NaN;
  if (Number.isFinite(expiresMs) && expiresMs <= Date.now()) {
    await logout().catch(() => {});
    return { ok: false, error: "โค้ดนี้หมดอายุแล้ว" };
  }
  if (!force && Date.now() - (state.checkedAt || 0) < RECHECK_MS) return { ok: true, state };
  try {
    const fresh = await validateSerial(state.serial);
    await storage().set({ [STORAGE_KEY]: fresh });
    return { ok: true, state: fresh };
  } catch (error) {
    if (error.network && Date.now() - (state.checkedAt || 0) < OFFLINE_GRACE_MS) return { ok: true, state, offline: true };
    if (!error.network) await logout().catch(() => {});
    return { ok: false, error: error.message };
  }
}

/** Call fn() whenever the login changes (logged in or out in another page). */
export function onLicenseChange(fn) {
  globalThis.chrome?.storage?.onChanged?.addListener((changes, area) => {
    if (area === "local" && STORAGE_KEY in changes) fn(changes[STORAGE_KEY].newValue || null);
  });
}

/** "ABCD••••7890" for showing which serial is in use. */
export function maskSerial(serial) {
  const s = String(serial || "");
  return s.length <= 8 ? s : `${s.slice(0, 4)}••••${s.slice(-4)}`;
}

export function formatExpiry(expiresAt) {
  if (!expiresAt) return "ไม่มีวันหมดอายุ";
  const d = new Date(expiresAt);
  return Number.isNaN(d.getTime()) ? "" : `ใช้ได้ถึง ${d.toLocaleDateString("th-TH", { day: "numeric", month: "short", year: "numeric" })}`;
}

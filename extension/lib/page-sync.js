// Facebook pages (name, Page ID, token) kept on the license server under the
// login serial, so the same serial on another computer gets the same pages, and
// a different serial gets its own pages.
//
// Document: licensePages/{serial} in the same Firestore as "licenses".
// The page list is encrypted in the browser (AES-GCM, key derived from the
// serial), so the database never holds readable tokens.

import { LICENSE_SERVER } from "./license.js";

const COLLECTION = "licensePages";
const SALT = "ShopFlowV1/licensePages/v1";
const ITERATIONS = 120_000;

export class SyncError extends Error {
  constructor(message, { network = false, status = 0 } = {}) {
    super(message);
    this.network = network;
    this.status = status;
  }
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const keyCache = new Map();

async function keyFor(serial) {
  if (keyCache.has(serial)) return keyCache.get(serial);
  const base = await crypto.subtle.importKey("raw", enc.encode(serial), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: enc.encode(SALT), iterations: ITERATIONS },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
  keyCache.set(serial, key);
  return key;
}

const toB64 = (bytes) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

/** Only the fields that should follow the serial. */
export function cleanPages(pages) {
  return (Array.isArray(pages) ? pages : [])
    .filter((p) => p?.id && p?.token)
    .map((p) => ({
      id: String(p.id),
      name: String(p.name || ""),
      token: String(p.token),
      tokenUpdatedAt: Number(p.tokenUpdatedAt || 0),
      disabled: Boolean(p.disabled),
    }));
}

export async function encryptPages(pages, serial) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await keyFor(serial), enc.encode(JSON.stringify(cleanPages(pages)))));
  const out = new Uint8Array(iv.length + data.length);
  out.set(iv);
  out.set(data, iv.length);
  return toB64(out);
}

export async function decryptPages(blob, serial) {
  const bytes = fromB64(blob);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, await keyFor(serial), bytes.subarray(12));
  return cleanPages(JSON.parse(dec.decode(plain)));
}

function docUrl(serial, query = "") {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(LICENSE_SERVER.projectId)}`
    + `/databases/(default)/documents/${COLLECTION}/${encodeURIComponent(serial)}`
    + `?key=${encodeURIComponent(LICENSE_SERVER.apiKey)}${query}`;
}

async function request(url, init, fetchImpl) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal, cache: "no-store" });
  } catch {
    throw new SyncError("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้", { network: true });
  } finally {
    clearTimeout(timer);
  }
}

async function failure(res) {
  const data = await res.json().catch(() => ({}));
  if (res.status === 403) {
    return new SyncError("เซิร์ฟเวอร์ยังไม่อนุญาตให้เก็บเพจ (ต้องเพิ่ม Firestore Rules ของ licensePages)", { status: 403 });
  }
  return new SyncError(data?.error?.message || `เซิร์ฟเวอร์ตอบ HTTP ${res.status}`, { network: res.status >= 500, status: res.status });
}

/** The pages saved for this serial, or null if none were saved yet. */
export async function pullPages(serial, { fetchImpl = fetch } = {}) {
  const res = await request(docUrl(serial), {}, fetchImpl);
  if (res.status === 404) return null;
  if (!res.ok) throw await failure(res);
  const data = await res.json().catch(() => ({}));
  const blob = data?.fields?.data?.stringValue;
  if (!blob) return null;
  try {
    return { pages: await decryptPages(blob, serial), updatedAt: data.fields.updatedAt?.timestampValue || null };
  } catch {
    throw new SyncError("อ่านข้อมูลเพจจากเซิร์ฟเวอร์ไม่ได้");
  }
}

/** Save the pages for this serial (creates or replaces the document). */
export async function pushPages(serial, pages, { fetchImpl = fetch } = {}) {
  const clean = cleanPages(pages);
  const fields = {
    v: { integerValue: "1" },
    data: { stringValue: await encryptPages(clean, serial) },
    count: { integerValue: String(clean.length) },
    updatedAt: { timestampValue: new Date().toISOString() },
  };
  const mask = Object.keys(fields).map((f) => `&updateMask.fieldPaths=${f}`).join("");
  const res = await request(docUrl(serial, mask), {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ fields }),
  }, fetchImpl);
  if (!res.ok) throw await failure(res);
  return clean.length;
}

/** Same pages (order, names, tokens, on/off)? */
export function samePages(a, b) {
  return JSON.stringify(cleanPages(a)) === JSON.stringify(cleanPages(b));
}

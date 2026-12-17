// Shared Downloads\ShopFlowV1 storage:
// Primary: Local Folder Bridge (http://127.0.0.1:47821) -> reads/writes/trashes
// directly in C:\Users\<user>\Downloads\ShopFlowV1 so EVERY Chrome browser &
// profile on the same PC shares the exact same library automatically with ZERO
// folder picking.
// Fallback: IndexedDB when the bridge is not running.

const BRIDGE_BASES = ["http://127.0.0.1:47821", "http://localhost:47821"];
let activeBridgeBase = BRIDGE_BASES[0];

const DB_NAME = "shopflow_clips_db";
const CLIPS_STORE = "clips";
const TRASH_STORE = "trash";
const THUMBS_STORE = "thumbs";
const BACKUP_KEY = "shopflow_settings_backup_v1";
const TRASH_TTL_MS = 24 * 60 * 60 * 1000;
const FIXED_FOLDER_NAME = "Downloads\\ShopFlowV1";

function notifyReelsChanged() {
  try {
    const ch = new BroadcastChannel("shopflow-reels");
    ch.postMessage({ type: "updated", at: Date.now() });
    ch.close();
  } catch { /* ignore */ }
  try {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      void chrome.storage.local.set({ reelsUpdatedAt: Date.now() });
    }
  } catch { /* ignore */ }
}

let lastWakeAttempt = 0;
async function tryWakeBridge() {
  if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) return false;
  const now = Date.now();
  if (now - lastWakeAttempt < 5000) return false;
  lastWakeAttempt = now;
  try {
    const res = await chrome.runtime.sendMessage({ type: "ensure-bridge" });
    return Boolean(res?.ok);
  } catch {
    return false;
  }
}

async function bridgeFetch(path, init = {}, allowWake = true) {
  for (const base of [activeBridgeBase, ...BRIDGE_BASES.filter((b) => b !== activeBridgeBase)]) {
    try {
      const resp = await fetch(`${base}${path}`, { ...init, cache: "no-store" });
      activeBridgeBase = base;
      return resp;
    } catch { /* try next base */ }
  }
  if (allowWake && await tryWakeBridge()) {
    return bridgeFetch(path, init, false);
  }
  return null;
}

export async function isBridgeOnline() {
  const resp = await bridgeFetch("/health");
  return Boolean(resp?.ok);
}

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(CLIPS_STORE)) db.createObjectStore(CLIPS_STORE, { keyPath: "jsonFile" });
      if (!db.objectStoreNames.contains(TRASH_STORE)) db.createObjectStore(TRASH_STORE, { keyPath: "jsonFile" });
      if (!db.objectStoreNames.contains(THUMBS_STORE)) db.createObjectStore(THUMBS_STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function idbGetAll(storeName) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

async function idbGet(storeName, key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const req = tx.objectStore(storeName).get(key);
    req.onsuccess = () => resolve(req.result ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function idbPut(storeName, value, key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const req = key !== undefined ? tx.objectStore(storeName).put(value, key) : tx.objectStore(storeName).put(value);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbDelete(storeName, key) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const req = tx.objectStore(storeName).delete(key);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

async function idbClear(storeName) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const req = tx.objectStore(storeName).clear();
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function getFolderStatus() {
  const bridge = await isBridgeOnline();
  return { configured: true, granted: true, bridge, name: FIXED_FOLDER_NAME, permission: "granted" };
}

export async function pickFolder() {
  return getFolderStatus();
}

export async function ensurePermission() {
  return true;
}

export async function saveVideoAndJson({ baseName, videoBlob, meta }) {
  const tinyHeader = {
    baseName,
    folder: meta?.folder || "",
    source: meta?.source || "",
  };
  const bridgeResp = await bridgeFetch("/reels/save", {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Meta": encodeURIComponent(JSON.stringify(tinyHeader)),
    },
    body: videoBlob,
  });
  if (bridgeResp?.ok) {
    const saved = await bridgeResp.json();
    const updResp = await bridgeFetch("/reels/update", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonFile: saved.jsonFile,
        patch: meta || {},
        folder: meta?.folder || "",
        source: meta?.source || "",
      }),
    });
    const fullMeta = updResp?.ok ? await updResp.json() : { ...(meta || {}), ...saved };
    notifyReelsChanged();
    return fullMeta;
  }

  const existing = await idbGetAll(CLIPS_STORE);
  const used = new Set(existing.map((c) => c.jsonFile));
  const cleanBase = String(baseName || "video").replace(/\.mp4$/i, "").trim() || "video";
  let candidate = cleanBase;
  let n = 1;
  while (used.has(`${candidate}.json`)) {
    n += 1;
    candidate = `${cleanBase} (${n})`;
  }
  const videoFile = `${candidate}.mp4`;
  const jsonFile = `${candidate}.json`;
  const fullMeta = { ...meta, videoFile, jsonFile };
  await idbPut(CLIPS_STORE, {
    jsonFile,
    videoFile,
    videoBlob,
    meta: fullMeta,
  });
  notifyReelsChanged();
  return fullMeta;
}

export async function listUnindexedMp4s() {
  return 0;
}

export async function writeJsonForExistingVideo({ videoFile, meta }) {
  const cleanBase = String(videoFile || "video").replace(/\.mp4$/i, "").trim() || "video";
  const jsonFile = `${cleanBase}.json`;
  const bridgeResp = await bridgeFetch("/reels/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonFile, patch: { ...meta, videoFile, jsonFile } }),
  });
  if (bridgeResp?.ok) {
    const updated = await bridgeResp.json();
    notifyReelsChanged();
    return updated;
  }

  const fullMeta = { ...meta, videoFile, jsonFile };
  const existing = await idbGet(CLIPS_STORE, jsonFile);
  await idbPut(CLIPS_STORE, {
    jsonFile,
    videoFile,
    videoBlob: existing?.videoBlob || null,
    meta: fullMeta,
  });
  notifyReelsChanged();
  return fullMeta;
}

export async function purgeExpiredTrash() {
  const now = Date.now();
  const rows = await idbGetAll(TRASH_STORE);
  let removed = 0;
  for (const row of rows) {
    const trashedAt = Number(row?.meta?.trashedAt || row?.trashedAt || 0);
    if (trashedAt && now - trashedAt > TRASH_TTL_MS) {
      await idbDelete(TRASH_STORE, row.jsonFile);
      if (row.meta?.imageFile) await idbDelete(THUMBS_STORE, row.meta.imageFile).catch(() => {});
      removed += 1;
    }
  }
  return removed;
}

export async function listReels() {
  const bridgeResp = await bridgeFetch("/reels");
  if (bridgeResp?.ok) {
    return bridgeResp.json();
  }

  await purgeExpiredTrash().catch(() => 0);
  const rows = await idbGetAll(CLIPS_STORE);
  const trashRows = await idbGetAll(TRASH_STORE);

  const items = [];
  const posted = [];
  for (const row of rows) {
    const meta = row.meta || { videoFile: row.videoFile, jsonFile: row.jsonFile };
    if (meta.status === "posted") posted.push(meta);
    else items.push(meta);
  }
  items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  posted.sort((a, b) => (b.postedAt || b.createdAt || 0) - (a.postedAt || a.createdAt || 0));

  return {
    items,
    posted,
    trashCount: trashRows.length,
    status: { configured: true, granted: true, bridge: false, name: FIXED_FOLDER_NAME, permission: "granted" },
  };
}

export async function updateReelJson(jsonFile, patch) {
  const bridgeResp = await bridgeFetch("/reels/update", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonFile, patch }),
  });
  if (bridgeResp?.ok) {
    const nextMeta = await bridgeResp.json();
    notifyReelsChanged();
    return nextMeta;
  }

  const row = await idbGet(CLIPS_STORE, jsonFile);
  if (!row) throw new Error(`ไม่พบข้อมูลคลิป ${jsonFile}`);
  const nextMeta = { ...(row.meta || {}), ...patch };
  await idbPut(CLIPS_STORE, { ...row, meta: nextMeta });
  notifyReelsChanged();
  return nextMeta;
}

export async function readVideoFile(videoFile) {
  const bridgeResp = await bridgeFetch(`/reels/video/${encodeURIComponent(videoFile)}`);
  if (bridgeResp?.ok) {
    const blob = await bridgeResp.blob();
    return new File([blob], videoFile, { type: "video/mp4" });
  }

  const rows = await idbGetAll(CLIPS_STORE);
  const hit = rows.find((r) => r.videoFile === videoFile || r.meta?.videoFile === videoFile);
  if (!hit?.videoBlob) throw new Error(`ไม่พบไฟล์วิดีโอ ${videoFile}`);
  return new File([hit.videoBlob], hit.videoFile, { type: "video/mp4" });
}

export async function deleteReelFiles(jsonFile, videoFile, imageFile) {
  const bridgeResp = await bridgeFetch("/reels/delete", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonFile, videoFile, imageFile }),
  });
  if (bridgeResp?.ok) {
    notifyReelsChanged();
    return;
  }

  const row = jsonFile ? await idbGet(CLIPS_STORE, jsonFile).catch(() => null) : null;
  if (jsonFile) await idbDelete(CLIPS_STORE, jsonFile).catch(() => {});
  if (imageFile) await idbDelete(THUMBS_STORE, imageFile).catch(() => {});
  if (row?.meta?.downloadId && typeof chrome !== "undefined" && chrome.downloads?.removeFile) {
    await chrome.downloads.removeFile(row.meta.downloadId).catch(() => {});
  }
  notifyReelsChanged();
}

export async function saveTempPic(baseName, imageUrl, opts = {}) {
  if (!imageUrl) return "";
  const bridgeResp = await bridgeFetch("/thumbs/save", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ baseName, imageUrl, folder: opts.folder || "", source: opts.source || "" }),
  });
  if (bridgeResp?.ok) {
    const out = await bridgeResp.json();
    return out.imageFile || "";
  }

  try {
    const resp = await fetch(imageUrl);
    if (!resp.ok) return "";
    const blob = await resp.blob();
    const ext = (blob.type || "").includes("png") ? "png" : (blob.type || "").includes("webp") ? "webp" : "jpg";
    const cleanBase = String(baseName || "pic").replace(/[^a-zA-Z0-9ก-๙._-]+/g, "_").slice(0, 80) || "pic";
    const imageFile = `${cleanBase}.${ext}`;
    await idbPut(THUMBS_STORE, blob, imageFile);
    return imageFile;
  } catch {
    return "";
  }
}

export async function readTempPicFile(imageFile) {
  if (!imageFile) throw new Error("ไม่พบรูปภาพ");
  const bridgeResp = await bridgeFetch(`/thumbs/${encodeURIComponent(imageFile)}`);
  if (bridgeResp?.ok) {
    const blob = await bridgeResp.blob();
    return new File([blob], imageFile, { type: blob.type || "image/jpeg" });
  }

  const blob = await idbGet(THUMBS_STORE, imageFile);
  if (!blob) throw new Error(`ไม่พบรูปภาพ ${imageFile}`);
  return new File([blob], imageFile, { type: blob.type || "image/jpeg" });
}

export async function moveToTrash(jsonFile, videoFile, imageFile, patch = {}) {
  const bridgeResp = await bridgeFetch("/reels/trash", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonFile, videoFile, imageFile, patch }),
  });
  if (bridgeResp?.ok) {
    notifyReelsChanged();
    return;
  }

  const row = jsonFile ? await idbGet(CLIPS_STORE, jsonFile) : null;
  const nextMeta = {
    ...(row?.meta || { videoFile, jsonFile, imageFile }),
    ...patch,
    trashedAt: Date.now(),
  };
  await idbPut(TRASH_STORE, {
    jsonFile: jsonFile || `${videoFile}.json`,
    videoFile: videoFile || "",
    meta: nextMeta,
    trashedAt: nextMeta.trashedAt,
  });
  if (jsonFile) await idbDelete(CLIPS_STORE, jsonFile).catch(() => {});
  notifyReelsChanged();
}

export async function clearTrash() {
  const bridgeResp = await bridgeFetch("/reels/clear-trash", { method: "POST" });
  if (bridgeResp?.ok) {
    const out = await bridgeResp.json();
    notifyReelsChanged();
    return out.removed || 0;
  }

  const rows = await idbGetAll(TRASH_STORE);
  for (const row of rows) {
    if (row.meta?.imageFile) await idbDelete(THUMBS_STORE, row.meta.imageFile).catch(() => {});
  }
  await idbClear(TRASH_STORE);
  notifyReelsChanged();
  return rows.length;
}

export async function saveSettingsBackup(settingsData) {
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    await chrome.storage.local.set({ [BACKUP_KEY]: settingsData });
  }
  return FIXED_FOLDER_NAME;
}

export async function readSettingsBackup() {
  if (typeof chrome !== "undefined" && chrome.storage?.local) {
    const out = await chrome.storage.local.get(BACKUP_KEY);
    return out?.[BACKUP_KEY] || null;
  }
  return null;
}

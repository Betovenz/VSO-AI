// Local folder storage via File System Access API (showDirectoryPicker).
// Persists the DirectoryHandle in IndexedDB so the user picks the folder once
// and only needs a 1-click permission confirm after restarting Chrome.

const DB_NAME = "shopflow_handles_db";
const STORE_NAME = "handles";
const DIR_KEY = "reelsDir";
const TRASH_DIR = "trash";
const TRASH_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const SETTINGS_BACKUP_FILE = "ShopFlowV1-settings.json";

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function getSavedHandle() {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const req = tx.objectStore(STORE_NAME).get(DIR_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function saveHandle(handle) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const req = tx.objectStore(STORE_NAME).put(handle, DIR_KEY);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
  });
}

export async function pickFolder() {
  if (typeof window.showDirectoryPicker !== "function") {
    throw new Error("เบราว์เซอร์นี้ไม่รองรับการเลือกโฟลเดอร์ (showDirectoryPicker)");
  }
  // A web page cannot open a fixed path, so start the picker in Downloads (or in the
  // folder chosen last time); the user picks or creates Downloads/ShopFlowV1 once.
  const previous = await getSavedHandle().catch(() => null);
  let handle;
  try {
    handle = await window.showDirectoryPicker({ id: "shopflow-reels", mode: "readwrite", startIn: previous || "downloads" });
  } catch (error) {
    if (error?.name === "AbortError") return { ...(await getFolderStatus()), cancelled: true };
    if (previous && error?.name !== "SecurityError") {
      // the saved folder may be gone: try again from Downloads
      handle = await window.showDirectoryPicker({ id: "shopflow-reels", mode: "readwrite", startIn: "downloads" })
        .catch((e) => { if (e?.name === "AbortError") return null; throw e; });
      if (!handle) return { ...(await getFolderStatus()), cancelled: true };
    } else throw error;
  }
  await saveHandle(handle);
  return getFolderStatus();
}

export async function getFolderStatus() {
  const handle = await getSavedHandle().catch(() => null);
  if (!handle) return { configured: false, name: "", permission: "none" };
  const permission = await handle.queryPermission({ mode: "readwrite" }).catch(() => "prompt");
  return { configured: true, name: handle.name || "", permission };
}

export async function ensurePermission({ request = false } = {}) {
  const handle = await getSavedHandle().catch(() => null);
  if (!handle) return null;
  let perm = await handle.queryPermission({ mode: "readwrite" }).catch(() => "prompt");
  if (perm !== "granted" && request) {
    perm = await handle.requestPermission({ mode: "readwrite" }).catch(() => "denied");
  }
  return perm === "granted" ? handle : null;
}

async function fileExists(dir, name) {
  try {
    await dir.getFileHandle(name, { create: false });
    return true;
  } catch {
    return false;
  }
}

async function writeFile(dir, name, data) {
  const fh = await dir.getFileHandle(name, { create: true });
  const writable = await fh.createWritable();
  await writable.write(data);
  await writable.close();
}

export async function saveVideoAndJson({ baseName, videoBlob, meta }) {
  const dir = await ensurePermission({ request: false });
  if (!dir) return null;

  const cleanBase = String(baseName || "video").replace(/\.mp4$/i, "").trim() || "video";
  let candidate = cleanBase;
  let n = 1;
  while (await fileExists(dir, `${candidate}.mp4`) || await fileExists(dir, `${candidate}.json`)) {
    n += 1;
    candidate = `${cleanBase} (${n})`;
  }

  const videoFile = `${candidate}.mp4`;
  const jsonFile = `${candidate}.json`;
  const fullMeta = { ...meta, videoFile, jsonFile };

  await writeFile(dir, videoFile, videoBlob);
  await writeFile(dir, jsonFile, JSON.stringify(fullMeta, null, 2));
  return fullMeta;
}

export async function listUnindexedMp4s() {
  const dir = await ensurePermission({ request: false });
  if (!dir) return [];
  const mp4s = [];
  const jsons = new Set();
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind !== "file") continue;
    const lower = name.toLowerCase();
    if (lower.endsWith(".mp4")) mp4s.push(name);
    else if (lower.endsWith(".json")) jsons.add(name.slice(0, -5).toLowerCase());
  }
  const loose = mp4s.filter((name) => !jsons.has(name.slice(0, -4).toLowerCase()));
  if (!loose.length) return loose;
  const trashDir = await dir.getDirectoryHandle(TRASH_DIR, { create: false }).catch(() => null);
  const trashed = new Set();
  if (trashDir) for await (const [name] of trashDir.entries()) trashed.add(name.toLowerCase());
  // A loose "X (1).mp4" with the same size as an indexed "X.mp4" / "X (2).mp4" is a
  // second copy of a clip already in the library (old versions downloaded the
  // clip AND wrote it to this folder): never import it as a new clip.
  const stem = (name) => name.slice(0, -4).replace(/\s*\(\d+\)$/, "").trim().toLowerCase();
  const indexedSizes = new Map();
  for (const name of mp4s) {
    if (!jsons.has(name.slice(0, -4).toLowerCase())) continue;
    const size = await dir.getFileHandle(name).then((h) => h.getFile()).then((f) => f.size).catch(() => -1);
    const key = stem(name);
    if (!indexedSizes.has(key)) indexedSizes.set(key, new Set());
    indexedSizes.get(key).add(size);
  }
  const out = [];
  for (const name of loose) {
    if (trashed.has(name.toLowerCase())) {
      await dir.removeEntry(name).catch(() => {}); // finish an earlier move to trash
      continue;
    }
    const sizes = indexedSizes.get(stem(name));
    if (sizes) {
      const size = await dir.getFileHandle(name).then((h) => h.getFile()).then((f) => f.size).catch(() => -2);
      if (sizes.has(size)) continue;
    }
    out.push(name);
  }
  return out;
}

export async function writeJsonForExistingVideo({ videoFile, meta }) {
  const dir = await ensurePermission({ request: false });
  if (!dir) return null;
  const jsonFile = `${videoFile.replace(/\.mp4$/i, "")}.json`;
  const fullMeta = { ...meta, videoFile, jsonFile };
  await writeFile(dir, jsonFile, JSON.stringify(fullMeta, null, 2));
  return fullMeta;
}

export async function listReels({ requestPermission = false } = {}) {
  const dir = await ensurePermission({ request: requestPermission });
  if (!dir) return { items: [], posted: [], trashCount: 0, status: await getFolderStatus() };

  await purgeExpiredTrash(dir).catch(() => {});
  const trashCount = await countTrash(dir).catch(() => 0);

  const items = [];
  for await (const [name, handle] of dir.entries()) {
    if (handle.kind !== "file" || !name.toLowerCase().endsWith(".json")) continue;
    try {
      const file = await handle.getFile();
      const parsed = JSON.parse(await file.text());
      if (!parsed || typeof parsed !== "object" || !parsed.videoFile) continue;
      items.push({ ...parsed, jsonFile: name });
    } catch {
      // Ignore unrelated or malformed JSON files in the folder.
    }
  }
  items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  const posted = await listPostedInTrash(dir).catch(() => []);
  return { items, posted, trashCount, status: await getFolderStatus() };
}

export async function updateReelJson(jsonFile, patch) {
  const dir = await ensurePermission({ request: false });
  if (!dir) throw new Error("ยังไม่ได้อนุญาตเข้าถึงโฟลเดอร์เก็บคลิป");
  const fh = await dir.getFileHandle(jsonFile, { create: false });
  const file = await fh.getFile();
  const current = JSON.parse(await file.text());
  const next = { ...current, ...patch, updatedAt: Date.now() };
  await writeFile(dir, jsonFile, JSON.stringify(next, null, 2));
  return next;
}

export async function readVideoFile(videoFile) {
  const dir = await ensurePermission({ request: false });
  if (!dir) throw new Error("ยังไม่ได้อนุญาตเข้าถึงโฟลเดอร์เก็บคลิป");
  const fh = await dir.getFileHandle(videoFile, { create: false });
  return fh.getFile();
}

export async function deleteReelFiles(jsonFile, videoFile, imageFile) {
  const dir = await ensurePermission({ request: false });
  if (!dir) throw new Error("ยังไม่ได้อนุญาตเข้าถึงโฟลเดอร์เก็บคลิป");
  // Video first: if Windows still holds it, keep the .json so the clip is not
  // forgotten (and its .mp4 not re-imported as a new clip). A later pass retries.
  if (videoFile) await removeWithRetry(dir, videoFile);
  if (jsonFile) await dir.removeEntry(jsonFile).catch(() => {});
  if (imageFile) {
    const picName = String(imageFile).split("/").pop();
    if (picName) {
      const picDir = await dir.getDirectoryHandle("temp_pic", { create: false }).catch(() => null);
      if (picDir) await picDir.removeEntry(picName).catch(() => {});
    }
  }
}

export async function saveTempPic(baseName, imageUrl) {
  const url = String(imageUrl || "").trim();
  if (!url) return "";
  const dir = await ensurePermission({ request: false });
  if (!dir) return "";
  try {
    const resp = await fetch(url, { credentials: "omit" });
    if (!resp.ok) return "";
    const blob = await resp.blob();
    if (!blob.size) return "";
    const type = String(blob.type || "").toLowerCase();
    const ext = type.includes("png") ? "png" : type.includes("webp") ? "webp" : "jpg";
    const cleanBase = String(baseName || "pic").replace(/\.mp4$/i, "").trim() || "pic";
    const picDir = await dir.getDirectoryHandle("temp_pic", { create: true });
    const fileName = `${cleanBase}.${ext}`;
    await writeFile(picDir, fileName, blob);
    return `temp_pic/${fileName}`;
  } catch {
    return "";
  }
}

export async function readTempPicFile(imageFile) {
  const picName = String(imageFile || "").split("/").pop();
  if (!picName) return null;
  const dir = await ensurePermission({ request: false });
  if (!dir) return null;
  const picDir = await dir.getDirectoryHandle("temp_pic", { create: false }).catch(() => null);
  if (!picDir) return null;
  const fh = await picDir.getFileHandle(picName, { create: false }).catch(() => null);
  return fh ? fh.getFile() : null;
}

export async function moveToTrash(jsonFile, videoFile, imageFile, patch = {}) {
  const dir = await ensurePermission({ request: false });
  if (!dir) throw new Error("ยังไม่ได้อนุญาตเข้าถึงโฟลเดอร์เก็บคลิป");

  const trashDir = await dir.getDirectoryHandle(TRASH_DIR, { create: true });
  const trashedAt = Date.now();

  // Video first. If it cannot leave the folder, the .json stays too (marked posted
  // by the caller), so a later pass can finish the move instead of the .mp4 being
  // picked up again as a brand-new clip.
  if (videoFile) {
    const vh = await dir.getFileHandle(videoFile, { create: false }).catch(() => null);
    if (vh) {
      await writeFile(trashDir, videoFile, await vh.getFile());
      try {
        await removeWithRetry(dir, videoFile);
      } catch (error) {
        await trashDir.removeEntry(videoFile).catch(() => {});
        throw error;
      }
    }
  }

  if (jsonFile) {
    const jh = await dir.getFileHandle(jsonFile, { create: false }).catch(() => null);
    if (jh) {
      const data = JSON.parse(await (await jh.getFile()).text());
      const next = { ...data, ...patch, trashedAt, updatedAt: trashedAt };
      await writeFile(trashDir, jsonFile, JSON.stringify(next, null, 2));
      await dir.removeEntry(jsonFile).catch(() => {});
    }
  }

  if (imageFile) {
    const picName = String(imageFile).split("/").pop();
    if (picName) {
      const picDir = await dir.getDirectoryHandle("temp_pic", { create: false }).catch(() => null);
      if (picDir) await picDir.removeEntry(picName).catch(() => {});
    }
  }
}

/** Remove a file, retrying a few times: Windows can hold a just-read video for a moment. */
async function removeWithRetry(dir, name) {
  const delays = [0, 200, 600, 1500, 3000];
  let lastError = null;
  for (const ms of delays) {
    if (ms) await new Promise((r) => setTimeout(r, ms));
    try {
      await dir.removeEntry(name);
      return;
    } catch (error) {
      if (error?.name === "NotFoundError") return;
      lastError = error;
    }
  }
  throw new Error(`ลบ/ย้ายไฟล์ ${name} ไม่ได้ (ไฟล์อาจถูกเปิดค้างอยู่): ${lastError?.message || lastError}`);
}

/** Clips already posted (their .json moved to trash/, kept 24 h) for the posting timeline. */
async function listPostedInTrash(dir) {
  const trashDir = await dir.getDirectoryHandle(TRASH_DIR, { create: false }).catch(() => null);
  if (!trashDir) return [];
  const posted = [];
  for await (const [name, handle] of trashDir.entries()) {
    if (handle.kind !== "file" || !name.toLowerCase().endsWith(".json")) continue;
    try {
      const parsed = JSON.parse(await (await handle.getFile()).text());
      if (parsed?.status === "posted" && parsed.postedAt) posted.push({ ...parsed, jsonFile: name, inTrash: true });
    } catch {
      // Ignore malformed JSON in trash.
    }
  }
  return posted;
}

async function countTrash(dir) {
  const trashDir = await dir.getDirectoryHandle(TRASH_DIR, { create: false }).catch(() => null);
  if (!trashDir) return 0;
  let count = 0;
  for await (const [name, handle] of trashDir.entries()) {
    if (handle.kind === "file" && name.toLowerCase().endsWith(".mp4")) count += 1;
  }
  return count;
}

export async function purgeExpiredTrash(existingDir = null) {
  const dir = existingDir || await ensurePermission({ request: false });
  if (!dir) return 0;
  const trashDir = await dir.getDirectoryHandle(TRASH_DIR, { create: false }).catch(() => null);
  if (!trashDir) return 0;

  const now = Date.now();
  let removed = 0;
  const entries = [];
  for await (const [name, handle] of trashDir.entries()) {
    if (handle.kind === "file") entries.push([name, handle]);
  }
  for (const [name, handle] of entries) {
    if (!name.toLowerCase().endsWith(".json")) continue;
    try {
      const data = JSON.parse(await (await handle.getFile()).text());
      const ts = Number(data?.trashedAt || data?.postedAt || 0);
      if (ts && now - ts >= TRASH_TTL_MS) {
        if (data.videoFile) await trashDir.removeEntry(data.videoFile).catch(() => {});
        await trashDir.removeEntry(name).catch(() => {});
        removed += 1;
      }
    } catch {
      // Ignore malformed JSON
    }
  }
  return removed;
}

export async function clearTrash() {
  const dir = await ensurePermission({ request: false });
  if (!dir) throw new Error("ยังไม่ได้อนุญาตเข้าถึงโฟลเดอร์เก็บคลิป");
  const trashDir = await dir.getDirectoryHandle(TRASH_DIR, { create: false }).catch(() => null);
  if (!trashDir) return 0;

  let removed = 0;
  const names = [];
  for await (const [name] of trashDir.entries()) names.push(name);
  for (const name of names) {
    await trashDir.removeEntry(name, { recursive: true }).catch(() => {});
    if (name.toLowerCase().endsWith(".mp4")) removed += 1;
  }
  return removed;
}

export async function saveSettingsBackup(settingsData) {
  const dir = await ensurePermission({ request: false });
  if (!dir) return false;
  await writeFile(dir, SETTINGS_BACKUP_FILE, JSON.stringify(settingsData, null, 2));
  return true;
}

export async function readSettingsBackup({ requestPermission = true } = {}) {
  const dir = await ensurePermission({ request: requestPermission });
  if (!dir) throw new Error("ยังไม่ได้เลือกโฟลเดอร์ หรือยังไม่ได้กดอนุญาตเข้าถึงโฟลเดอร์");
  const fh = await dir.getFileHandle(SETTINGS_BACKUP_FILE, { create: false }).catch(() => null);
  if (!fh) throw new Error(`ไม่พบไฟล์ ${SETTINGS_BACKUP_FILE} ในโฟลเดอร์ที่เลือก`);
  const file = await fh.getFile();
  return file.text();
}

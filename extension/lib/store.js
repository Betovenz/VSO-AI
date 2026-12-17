// Settings, jobs and the activity log, kept in chrome.storage.local (with the
// unlimitedStorage permission). Same API as the old server/store.mjs, so the
// runner did not change shape. Call `await init()` once before using it.

import { DEFAULT_SCENE_PROMPTS, DEFAULT_CAPTION_PROMPT, DEFAULT_IMAGE_PROMPT } from "./default-prompts.js";
import { VIDEO_MODELS, DEFAULT_VIDEO_MODEL } from "./models.js";
import {
  CUSTOM_PREFIX,
  DEFAULT_TEXT_MODE,
  DIR_BLANK,
  DIRECTION_FIELDS,
  MAX_CUSTOM_DIRECTION_LEN,
  STYLE_OPTIONS,
  isCustomValue,
} from "./catalog.js";

const KEY = "vso";
const MAX_LOG = 500;
const MAX_HISTORY = 5000;
export const MAX_CONCURRENCY = 10;

export const JOB = {
  PENDING: "pending", // added, waiting for the user to press Start
  QUEUED: "queued",   // started by the user, waiting for a free lane
  RUNNING: "running",
  DONE: "done",
  FAILED: "failed",
  CANCELLED: "cancelled",
};

function defaultSettings() {
  return {
    concurrency: 1,
    // Per-scene prompts. `null` = use the default from default-prompts.js.
    scenePrompts: [null, null],
    imagePrompt: null,
    generateReviewImage: true,
    appendProductInfo: true,
    useSpitePrompt: true,
    direction: { ...DIR_BLANK },
    textMode: DEFAULT_TEXT_MODE,
    extraPrompt: "",
    metaAiPlanPrompt: "",
    metaAiScene1Prompt: "",
    metaAiScene2Prompt: "",
    metaAiConcurrency: 2,
    videoModel: DEFAULT_VIDEO_MODEL,
    captionProvider: "gemini",
    geminiApiKey: "",
    geminiModel: "gemini-2.5-flash",
    openaiApiKey: "",
    openaiModel: "gpt-4o-mini",
    openrouterApiKey: "",
    openrouterModel: "google/gemini-2.5-flash",
    captionPrompt: null,
    fbPageId: "",
    fbPageToken: "",
    fbPageName: "",
    fbPages: [],
    fbIntervalMinutes: 15,
    fbAfterPost: "trash",
    // Send new captioned clips from the create page to the least-loaded enabled page.
    autoAssignPages: false,
  };
}

function emptyDb() {
  return { version: 1, settings: defaultSettings(), jobs: [], log: [], history: [], orderSeq: 0 };
}

let db = emptyDb();
let saveTimer = null;
let area = globalThis.chrome?.storage?.local || null;

/** Tests may pass an in-memory stand-in for chrome.storage.local. */
export async function init(storageArea = area) {
  area = storageArea;
  const saved = area ? (await area.get(KEY))[KEY] : null;
  db = saved
    ? { ...emptyDb(), ...saved, settings: { ...defaultSettings(), ...(saved.settings || {}) } }
    : emptyDb();
  // History came later: seed it once from jobs that were already started.
  if (!Array.isArray(db.history)) {
    db.history = [];
    for (const item of db.jobs) if (item.startedAt) recordHistory(item, item.startedAt);
  }
  // A model removed from the list falls back to the default.
  if (!VIDEO_MODELS.some((m) => m.id === db.settings.videoModel)) db.settings.videoModel = DEFAULT_VIDEO_MODEL;
  // Migrate single fbPageId/fbPageToken into fbPages[] if needed.
  if (!Array.isArray(db.settings.fbPages)) db.settings.fbPages = [];
  if (!db.settings.fbPages.length && db.settings.fbPageId && db.settings.fbPageToken) {
    db.settings.fbPages = [{ id: db.settings.fbPageId, token: db.settings.fbPageToken, name: db.settings.fbPageName || "" }];
  }
  return db;
}

export async function flushNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (area) await area.set({ [KEY]: db });
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; void flushNow(); }, 300);
}

// ------------------------------------------------------------------ settings
export function settings() {
  return db.settings;
}

export function resolvedScenePrompts() {
  const saved = settings().scenePrompts || [];
  return DEFAULT_SCENE_PROMPTS.map((fallback, index) => {
    const value = saved[index];
    return typeof value === "string" && value.trim() ? value : fallback;
  });
}

export function findFbPage(pageId) {
  const s = settings();
  const id = String(pageId || "").trim();
  const pages = Array.isArray(s.fbPages) ? s.fbPages : [];
  if (id) {
    const hit = pages.find((p) => p.id === id);
    if (hit) return hit;
    if (s.fbPageId === id && s.fbPageToken) return { id: s.fbPageId, token: s.fbPageToken, name: s.fbPageName || "" };
  }
  return null;
}

/** Pages that are switched on (a page can be paused without removing it). */
export function activeFbPages() {
  const pages = Array.isArray(settings().fbPages) ? settings().fbPages : [];
  return pages.filter((p) => !p.disabled);
}

export function resolvedCaptionPrompt() {
  const value = settings().captionPrompt;
  return typeof value === "string" && value.trim() ? value : DEFAULT_CAPTION_PROMPT;
}

export function resolvedImagePrompt() {
  const value = settings().imagePrompt;
  return typeof value === "string" && value.trim() ? value : DEFAULT_IMAGE_PROMPT;
}

function sanitizeDirection(raw, base = DIR_BLANK) {
  const src = raw && typeof raw === "object" ? raw : {};
  const out = {};
  for (const [field] of DIRECTION_FIELDS) {
    const val = src[field] !== undefined ? String(src[field] || "").trim() : (base[field] || "");
    if (!val) {
      out[field] = "";
    } else if (isCustomValue(val)) {
      const text = val.slice(CUSTOM_PREFIX.length).trim().slice(0, MAX_CUSTOM_DIRECTION_LEN);
      out[field] = text ? `${CUSTOM_PREFIX}${text}` : "";
    } else if ((STYLE_OPTIONS[field] || []).some(([key]) => key === val)) {
      out[field] = val;
    } else {
      out[field] = "";
    }
  }
  return out;
}

export function updateSettings(patch = {}) {
  const current = settings();
  const next = { ...current };
  if (patch.concurrency !== undefined) {
    next.concurrency = Math.max(1, Math.min(MAX_CONCURRENCY, Math.round(Number(patch.concurrency)) || 1));
  }
  if (patch.appendProductInfo !== undefined) next.appendProductInfo = Boolean(patch.appendProductInfo);
  if (patch.generateReviewImage !== undefined) next.generateReviewImage = Boolean(patch.generateReviewImage);
  if (patch.useSpitePrompt !== undefined) next.useSpitePrompt = Boolean(patch.useSpitePrompt);
  if (patch.direction && typeof patch.direction === "object") {
    next.direction = sanitizeDirection(patch.direction, current.direction || DIR_BLANK);
  }
  if (patch.textMode !== undefined) {
    next.textMode = patch.textMode === "noText" ? "noText" : DEFAULT_TEXT_MODE;
  }
  if (patch.extraPrompt !== undefined) {
    next.extraPrompt = String(patch.extraPrompt || "").trim();
  }
  if (patch.metaAiPlanPrompt !== undefined) {
    next.metaAiPlanPrompt = String(patch.metaAiPlanPrompt || "").trim();
  }
  if (patch.metaAiScene1Prompt !== undefined) {
    next.metaAiScene1Prompt = String(patch.metaAiScene1Prompt || "").trim();
  }
  if (patch.metaAiScene2Prompt !== undefined) {
    next.metaAiScene2Prompt = String(patch.metaAiScene2Prompt || "").trim();
  }
  if (patch.metaAiConcurrency !== undefined) {
    const n = Number(patch.metaAiConcurrency);
    if (Number.isFinite(n)) next.metaAiConcurrency = Math.min(10, Math.max(1, Math.round(n)));
  }
  if (patch.imagePrompt !== undefined) {
    if (patch.imagePrompt === null) {
      next.imagePrompt = null;
    } else {
      const text = String(patch.imagePrompt).slice(0, 20_000);
      next.imagePrompt = text.trim() && text.trim() !== DEFAULT_IMAGE_PROMPT.trim() ? text : null;
    }
  }
  if (patch.videoModel !== undefined && VIDEO_MODELS.some((m) => m.id === patch.videoModel)) next.videoModel = patch.videoModel;
  if (patch.geminiApiKey !== undefined) next.geminiApiKey = String(patch.geminiApiKey || "").trim().slice(0, 500);
  if (patch.geminiModel !== undefined) next.geminiModel = String(patch.geminiModel || "").trim().slice(0, 100) || "gemini-2.5-flash";
  if (["gemini", "openai", "openrouter"].includes(patch.captionProvider)) next.captionProvider = patch.captionProvider;
  if (patch.openaiApiKey !== undefined) next.openaiApiKey = String(patch.openaiApiKey || "").trim().slice(0, 500);
  if (patch.openaiModel !== undefined) next.openaiModel = String(patch.openaiModel || "").trim().slice(0, 100) || "gpt-4o-mini";
  if (patch.openrouterApiKey !== undefined) next.openrouterApiKey = String(patch.openrouterApiKey || "").trim().slice(0, 500);
  if (patch.openrouterModel !== undefined) next.openrouterModel = String(patch.openrouterModel || "").trim().slice(0, 150) || "google/gemini-2.5-flash";
  if (patch.captionPrompt !== undefined) {
    if (patch.captionPrompt === null) {
      next.captionPrompt = null;
    } else {
      const text = String(patch.captionPrompt).slice(0, 20_000);
      next.captionPrompt = text.trim() && text.trim() !== DEFAULT_CAPTION_PROMPT.trim() ? text : null;
    }
  }
  if (Array.isArray(patch.fbPages)) {
    const seen = new Set();
    const pages = [];
    for (const p of patch.fbPages) {
      const id = String(p?.id || "").trim().slice(0, 100);
      const token = String(p?.token || "").trim().slice(0, 1000);
      const name = String(p?.name || "").trim().slice(0, 200);
      if (!id || !token || seen.has(id)) continue;
      seen.add(id);
      pages.push({ id, token, name, tokenUpdatedAt: Number(p?.tokenUpdatedAt || 0) || Date.now(), disabled: Boolean(p?.disabled) });
    }
    next.fbPages = pages.slice(0, 50);
    next.fbPageId = next.fbPages[0]?.id || "";
    next.fbPageToken = next.fbPages[0]?.token || "";
    next.fbPageName = next.fbPages[0]?.name || "";
    if (next.fbPages[0]?.tokenUpdatedAt) next.fbTokenUpdatedAt = next.fbPages[0].tokenUpdatedAt;
  }
  // Server copy of the pages (lib/page-sync.js): which serial the local pages
  // belong to, and whether they changed here since the last upload.
  if (patch.fbPagesOwner !== undefined) next.fbPagesOwner = String(patch.fbPagesOwner || "").slice(0, 200);
  const pagesChanged = Array.isArray(patch.fbPages) && JSON.stringify(next.fbPages) !== JSON.stringify(current.fbPages || []);
  if (patch.fbPagesDirty !== undefined) next.fbPagesDirty = Boolean(patch.fbPagesDirty);
  else if (pagesChanged) next.fbPagesDirty = true;
  if (patch.fbPageId !== undefined && !Array.isArray(patch.fbPages)) {
    const nextId = String(patch.fbPageId || "").trim().slice(0, 100);
    if (nextId !== current.fbPageId && patch.fbPageName === undefined) next.fbPageName = "";
    next.fbPageId = nextId;
  }
  if (patch.fbPageToken !== undefined && !Array.isArray(patch.fbPages)) {
    const token = String(patch.fbPageToken || "").trim().slice(0, 1000);
    if (token !== (current.fbPageToken || "")) next.fbTokenUpdatedAt = Date.now();
    next.fbPageToken = token;
  }
  if (patch.fbPageName !== undefined && !Array.isArray(patch.fbPages)) next.fbPageName = String(patch.fbPageName || "").trim().slice(0, 200);
  if (patch.fbIntervalMinutes !== undefined) {
    next.fbIntervalMinutes = Math.max(1, Math.min(1440, Math.round(Number(patch.fbIntervalMinutes)) || 15));
  }
  if (patch.autoAssignPages !== undefined) next.autoAssignPages = Boolean(patch.autoAssignPages);
  if (patch.fbAfterPost === "trash" || patch.fbAfterPost === "delete") {
    next.fbAfterPost = patch.fbAfterPost;
  }
  // `scenePrompts` is a map {sceneIndex: text | null}; scenes not named stay.
  if (patch.scenePrompts && typeof patch.scenePrompts === "object") {
    next.scenePrompts = DEFAULT_SCENE_PROMPTS.map((fallback, index) => {
      const has = Object.prototype.hasOwnProperty.call(patch.scenePrompts, String(index));
      const value = patch.scenePrompts[index];
      if (!has || value === undefined) return current.scenePrompts?.[index] ?? null;
      if (value === null) return null;
      const text = String(value).slice(0, 20_000);
      return text.trim() && text.trim() !== fallback.trim() ? text : null;
    });
  }
  db.settings = next;
  scheduleSave();
  // A change made here (not one copied from the server) is uploaded.
  if (pagesChanged && patch.fbPagesDirty === undefined) {
    try { onFbPagesChange(); } catch { /* never block saving */ }
  }
  return next;
}

let onFbPagesChange = () => {};
/** Called after the Facebook page list was changed on this computer. */
export function setOnFbPagesChange(fn) { onFbPagesChange = typeof fn === "function" ? fn : () => {}; }

export function publicSettings() {
  const s = settings();
  return {
    concurrency: s.concurrency,
    appendProductInfo: s.appendProductInfo,
    generateReviewImage: s.generateReviewImage !== false,
    useSpitePrompt: s.useSpitePrompt !== false,
    direction: sanitizeDirection(s.direction),
    textMode: s.textMode === "noText" ? "noText" : DEFAULT_TEXT_MODE,
    extraPrompt: s.extraPrompt || "",
    metaAiPlanPrompt: s.metaAiPlanPrompt || "",
    metaAiScene1Prompt: s.metaAiScene1Prompt || "",
    metaAiScene2Prompt: s.metaAiScene2Prompt || "",
    metaAiConcurrency: Math.min(10, Math.max(1, Number(s.metaAiConcurrency) || 2)),
    imagePrompt: resolvedImagePrompt(),
    imagePromptIsDefault: !(typeof s.imagePrompt === "string" && s.imagePrompt.trim()),
    defaultImagePrompt: DEFAULT_IMAGE_PROMPT,
    videoModel: s.videoModel,
    videoModels: VIDEO_MODELS.map(({ id, label, seconds, note }) => ({ id, label, seconds, note })),
    scenePrompts: resolvedScenePrompts(),
    scenePromptIsDefault: DEFAULT_SCENE_PROMPTS.map((_, i) => !(typeof s.scenePrompts?.[i] === "string" && s.scenePrompts[i].trim())),
    defaultScenePrompts: DEFAULT_SCENE_PROMPTS,
    geminiApiKey: s.geminiApiKey || "",
    geminiModel: s.geminiModel || "gemini-2.5-flash",
    captionProvider: s.captionProvider || "gemini",
    openaiApiKey: s.openaiApiKey || "",
    openaiModel: s.openaiModel || "gpt-4o-mini",
    openrouterApiKey: s.openrouterApiKey || "",
    openrouterModel: s.openrouterModel || "google/gemini-2.5-flash",
    captionPrompt: resolvedCaptionPrompt(),
    captionPromptIsDefault: !(typeof s.captionPrompt === "string" && s.captionPrompt.trim()),
    defaultCaptionPrompt: DEFAULT_CAPTION_PROMPT,
    fbPageId: s.fbPageId || "",
    fbPageToken: s.fbPageToken || "",
    fbTokenUpdatedAt: s.fbTokenUpdatedAt || 0,
    fbPageName: s.fbPageName || "",
    fbPages: Array.isArray(s.fbPages) ? s.fbPages.map(({ id, name, token, tokenUpdatedAt, disabled }) => ({ id, name: name || id, token: token || "", tokenUpdatedAt: tokenUpdatedAt || 0, disabled: Boolean(disabled) })) : [],
    fbIntervalMinutes: s.fbIntervalMinutes || 15,
    fbAfterPost: s.fbAfterPost === "delete" ? "delete" : "trash",
    autoAssignPages: Boolean(s.autoAssignPages),
    maxConcurrency: MAX_CONCURRENCY,
  };
}

// ------------------------------------------------------------------ jobs
export function jobs() {
  return db.jobs;
}

export function job(id) {
  return db.jobs.find((item) => item.id === id) || null;
}

function randomLetters(count) {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  let out = "";
  for (let i = 0; i < count; i += 1) out += letters[Math.floor(Math.random() * letters.length)];
  return out;
}

export function nextOrderNumber() {
  db.orderSeq = (db.orderSeq || 0) + 1;
  scheduleSave();
  const seq = String(db.orderSeq).padStart(4, "0");
  const tail = String(Math.floor(Math.random() * 1000)).padStart(3, "0");
  return `${randomLetters(2)}-${seq}-${tail}`;
}

export function addJob(fields) {
  const now = Date.now();
  const entry = {
    id: `j${now.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    status: JOB.PENDING,
    createdAt: now,
    updatedAt: now,
    step: "รอกดเริ่ม",
    error: "",
    checkpoints: {},
    ...fields,
  };
  db.jobs.push(entry);
  scheduleSave();
  return entry;
}

export function updateJob(id, patch) {
  const entry = job(id);
  if (!entry) return null;
  Object.assign(entry, patch, { updatedAt: Date.now() });
  scheduleSave();
  return entry;
}

export function removeJobs(ids) {
  const wanted = new Set(ids);
  db.jobs = db.jobs.filter((item) => !wanted.has(item.id) || item.status === JOB.RUNNING);
  scheduleSave();
}

/** On open: a job left `running` (the app tab was closed) can never finish —
 *  mark it failed; jobs left `queued` go back to waiting for Start. */
export function reconcileOrphans() {
  let count = 0;
  for (const item of db.jobs) {
    if (item.status === JOB.QUEUED) {
      item.status = JOB.PENDING;
      item.step = "รอกดเริ่ม";
    }
    if (item.productLoading) item.productLoading = false;
    if (item.status === JOB.RUNNING) {
      item.status = JOB.FAILED;
      item.error = "หน้า ShopFlowV1 ถูกปิดระหว่างทำงาน — กดลองใหม่ได้ (งานที่ Flow รับแล้วจะทำต่อจากจุดเดิม)";
      item.updatedAt = Date.now();
      count += 1;
    }
  }
  scheduleSave();
  return count;
}

// ------------------------------------------------------------------ settings file
/** The saved settings as a .json file the user can keep and load again. */
export function exportSettings() {
  const s = settings();
  return {
    app: "Flow2Face",
    kind: "settings",
    version: 1,
    savedAt: new Date().toISOString(),
    settings: {
      concurrency: s.concurrency,
      appendProductInfo: s.appendProductInfo,
      generateReviewImage: s.generateReviewImage !== false,
      useSpitePrompt: s.useSpitePrompt !== false,
      direction: sanitizeDirection(s.direction),
      textMode: s.textMode === "noText" ? "noText" : DEFAULT_TEXT_MODE,
      extraPrompt: s.extraPrompt || "",
      metaAiPlanPrompt: s.metaAiPlanPrompt || "",
      metaAiScene1Prompt: s.metaAiScene1Prompt || "",
      metaAiScene2Prompt: s.metaAiScene2Prompt || "",
      metaAiConcurrency: s.metaAiConcurrency || 2,
      imagePrompt: s.imagePrompt ?? null,
      videoModel: s.videoModel,
      scenePrompts: [...(s.scenePrompts || [null, null])],
      captionProvider: s.captionProvider || "gemini",
      geminiApiKey: s.geminiApiKey || "",
      geminiModel: s.geminiModel || "gemini-2.5-flash",
      openaiApiKey: s.openaiApiKey || "",
      openaiModel: s.openaiModel || "gpt-4o-mini",
      openrouterApiKey: s.openrouterApiKey || "",
      openrouterModel: s.openrouterModel || "google/gemini-2.5-flash",
      captionPrompt: s.captionPrompt ?? null,
      fbPageId: s.fbPageId || "",
      fbPageToken: s.fbPageToken || "",
      fbPageName: s.fbPageName || "",
      fbPages: Array.isArray(s.fbPages) ? s.fbPages : [],
      fbIntervalMinutes: s.fbIntervalMinutes || 15,
      fbAfterPost: s.fbAfterPost === "delete" ? "delete" : "trash",
      autoAssignPages: Boolean(s.autoAssignPages),
    },
  };
}

function applyFileSettings(s = {}) {
  updateSettings({
    concurrency: s.concurrency ?? db.settings.concurrency,
    appendProductInfo: s.appendProductInfo ?? db.settings.appendProductInfo,
    generateReviewImage: s.generateReviewImage,
    useSpitePrompt: s.useSpitePrompt,
    direction: s.direction,
    textMode: s.textMode,
    extraPrompt: s.extraPrompt,
    metaAiPlanPrompt: s.metaAiPlanPrompt,
    metaAiScene1Prompt: s.metaAiScene1Prompt,
    metaAiScene2Prompt: s.metaAiScene2Prompt,
    metaAiConcurrency: s.metaAiConcurrency,
    imagePrompt: s.imagePrompt,
    videoModel: s.videoModel,
    scenePrompts: Array.isArray(s.scenePrompts) ? { 0: s.scenePrompts[0] ?? null, 1: s.scenePrompts[1] ?? null } : undefined,
    captionProvider: s.captionProvider,
    geminiApiKey: s.geminiApiKey,
    geminiModel: s.geminiModel,
    openaiApiKey: s.openaiApiKey,
    openaiModel: s.openaiModel,
    openrouterApiKey: s.openrouterApiKey,
    openrouterModel: s.openrouterModel,
    captionPrompt: s.captionPrompt,
    fbPageId: s.fbPageId,
    fbPageToken: s.fbPageToken,
    fbPageName: s.fbPageName,
    fbPages: Array.isArray(s.fbPages) ? s.fbPages : undefined,
    fbIntervalMinutes: s.fbIntervalMinutes,
    fbAfterPost: s.fbAfterPost,
    autoAssignPages: s.autoAssignPages,
  });
}

// ------------------------------------------------------------------ import
/** Import a settings .json (exportSettings) or data/vso.json from the old Node
 *  version (jobs, prompts, counters). Returns { added, settingsOnly }. */
export function importFile(raw) {
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (["Flow2Face", "ShopFlowV1", "VSO_ai"].includes(data?.app) && data.kind === "settings" && data.settings) {
    applyFileSettings(data.settings);
    scheduleSave();
    return { added: 0, settingsOnly: true };
  }
  return { added: importLegacy(data), settingsOnly: false };
}

export function importLegacy(raw) {
  const data = typeof raw === "string" ? JSON.parse(raw) : raw;
  if (!data || !Array.isArray(data.jobs)) throw new Error("ไฟล์นี้ไม่ใช่ข้อมูลของ ShopFlowV1 (data/vso.json หรือไฟล์ตั้งค่า .json)");
  const known = new Set(db.jobs.map((item) => item.id));
  let added = 0;
  for (const item of data.jobs) {
    if (!item?.id || known.has(item.id)) continue;
    const copy = { ...item };
    if (copy.status === JOB.RUNNING || copy.status === JOB.QUEUED) copy.status = JOB.PENDING;
    delete copy.files; // old /output/... links do not exist here
    db.jobs.push(copy);
    if (copy.startedAt) recordHistory(copy, copy.startedAt);
    added += 1;
  }
  db.orderSeq = Math.max(db.orderSeq || 0, Number(data.orderSeq) || 0);
  applyFileSettings(data.settings || {});
  scheduleSave();
  return added;
}

// ------------------------------------------------------------------ history
// One row per order the moment it is first started: order number, Shopee
// link, product name and start time. Kept when the job is deleted from the queue.
export function recordHistory(item, startedAt = Date.now()) {
  if (!item?.id) return null;
  const title = item.product?.title || item.title || "";
  let row = db.history.find((h) => h.jobId === item.id);
  if (row) {
    if (title && row.title !== title) { row.title = title; scheduleSave(); }
    return row;
  }
  row = { jobId: item.id, orderNumber: item.orderNumber || "", url: item.url || "", title, startedAt };
  db.history.push(row);
  if (db.history.length > MAX_HISTORY) db.history.splice(0, db.history.length - MAX_HISTORY);
  scheduleSave();
  return row;
}

export function history() {
  return db.history;
}

export function clearHistory() {
  const count = db.history.length;
  db.history = [];
  scheduleSave();
  return count;
}

// ------------------------------------------------------------------ log
export function log(message, level = "info") {
  db.log.push({ ts: Date.now(), level, message: String(message) });
  if (db.log.length > MAX_LOG) db.log.splice(0, db.log.length - MAX_LOG);
  scheduleSave();
}

export function logs() {
  return db.log;
}

export function clearLog() {
  db.log = [];
  scheduleSave();
}

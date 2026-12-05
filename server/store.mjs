// JSON store for settings, jobs and the activity log (atomic writes, debounced).
// Lives in data/vso.json next to the project, (override with
// VSO_DATA_DIR). No secrets are stored.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_SCENE_PROMPTS } from "./default-prompts.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const DATA_DIR = process.env.VSO_DATA_DIR || join(ROOT, "data");
export const OUTPUT_DIR = process.env.VSO_OUTPUT_DIR || join(ROOT, "output");
const DB_FILE = join(DATA_DIR, "vso.json");
const MAX_LOG = 500;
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
    // Per-scene prompts. `null` means "use the default from default-prompts.mjs";
    // editing in Settings stores the text, "คืนค่าเริ่มต้น" sets it back to null.
    scenePrompts: [null, null],
    appendProductInfo: true,
  };
}

function emptyDb() {
  return { version: 1, settings: defaultSettings(), jobs: [], log: [], orderSeq: 0 };
}

let db = null;
let saveTimer = null;

function load() {
  if (db) return db;
  mkdirSync(DATA_DIR, { recursive: true });
  if (existsSync(DB_FILE)) {
    try {
      const raw = JSON.parse(readFileSync(DB_FILE, "utf8"));
      db = { ...emptyDb(), ...raw, settings: { ...defaultSettings(), ...(raw.settings || {}) } };
      if ("shopeeCookie" in db.settings) {
        delete db.settings.shopeeCookie;
        scheduleSave();
      }
    } catch (error) {
      console.error("[VSO] data/vso.json อ่านไม่ได้ — เริ่มไฟล์ใหม่:", error.message);
      renameSync(DB_FILE, `${DB_FILE}.broken-${Date.now()}`);
      db = emptyDb();
    }
  } else {
    db = emptyDb();
  }
  return db;
}

export function flushNow() {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  const data = load();
  mkdirSync(DATA_DIR, { recursive: true });
  const tmp = `${DB_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2));
  renameSync(tmp, DB_FILE);
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; flushNow(); }, 300);
}

// ------------------------------------------------------------------ settings
export function settings() {
  return load().settings;
}

export function resolvedScenePrompts() {
  const saved = settings().scenePrompts || [];
  return DEFAULT_SCENE_PROMPTS.map((fallback, index) => {
    const value = saved[index];
    return typeof value === "string" && value.trim() ? value : fallback;
  });
}

export function updateSettings(patch = {}) {
  const current = settings();
  const next = { ...current };
  if (patch.concurrency !== undefined) {
    next.concurrency = Math.max(1, Math.min(MAX_CONCURRENCY, Math.round(Number(patch.concurrency)) || 1));
  }
  if (patch.appendProductInfo !== undefined) next.appendProductInfo = Boolean(patch.appendProductInfo);
  // `scenePrompts` is a map {sceneIndex: text | null}; scenes not named stay as
  // they are (an array would turn "unchanged" into null through JSON).
  if (patch.scenePrompts && typeof patch.scenePrompts === "object") {
    next.scenePrompts = DEFAULT_SCENE_PROMPTS.map((fallback, index) => {
      const has = Object.prototype.hasOwnProperty.call(patch.scenePrompts, String(index));
      const value = patch.scenePrompts[index];
      if (!has || value === undefined) return current.scenePrompts?.[index] ?? null;
      if (value === null) return null;
      const text = String(value).slice(0, 20_000);
      // Saving the untouched default keeps following future default updates.
      return text.trim() && text.trim() !== fallback.trim() ? text : null;
    });
  }
  load().settings = next;
  scheduleSave();
  return next;
}

/** Settings as the browser sees them. */
export function publicSettings() {
  const s = settings();
  return {
    concurrency: s.concurrency,
    appendProductInfo: s.appendProductInfo,
    scenePrompts: resolvedScenePrompts(),
    scenePromptIsDefault: DEFAULT_SCENE_PROMPTS.map((_, i) => !(typeof s.scenePrompts?.[i] === "string" && s.scenePrompts[i].trim())),
    defaultScenePrompts: DEFAULT_SCENE_PROMPTS,
    maxConcurrency: MAX_CONCURRENCY,
  };
}

// ------------------------------------------------------------------ jobs
export function jobs() {
  return load().jobs;
}

export function job(id) {
  return load().jobs.find((item) => item.id === id) || null;
}

function randomLetters(count) {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  let out = "";
  for (let i = 0; i < count; i += 1) out += letters[Math.floor(Math.random() * letters.length)];
  return out;
}

export function nextOrderNumber() {
  const data = load();
  data.orderSeq = (data.orderSeq || 0) + 1;
  scheduleSave();
  const seq = String(data.orderSeq).padStart(4, "0");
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
  load().jobs.push(entry);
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
  const data = load();
  data.jobs = data.jobs.filter((item) => !wanted.has(item.id) || item.status === JOB.RUNNING);
  scheduleSave();
}

/** A job left `running` by a previous process can never finish — mark it
 *  failed. Jobs left `queued` go back to waiting for Start: nothing runs
 *  until the user presses Start after a restart. */
export function reconcileOrphans() {
  let count = 0;
  for (const item of jobs()) {
    if (item.status === JOB.QUEUED) {
      item.status = JOB.PENDING;
      item.step = "รอกดเริ่ม";
      item.updatedAt = Date.now();
    }
    if (item.status === JOB.RUNNING) {
      item.status = JOB.FAILED;
      item.error = "โปรแกรมปิดไประหว่างทำงาน — กดลองใหม่ได้ (งานที่ Flow รับแล้วจะทำต่อจากจุดเดิม)";
      item.updatedAt = Date.now();
      count += 1;
    }
  }
  if (count) flushNow();
  return count;
}

// ------------------------------------------------------------------ log
export function log(message, level = "info") {
  const data = load();
  data.log.push({ ts: Date.now(), level, message: String(message) });
  if (data.log.length > MAX_LOG) data.log.splice(0, data.log.length - MAX_LOG);
  const prefix = level === "error" ? "✗" : level === "warn" ? "!" : "·";
  console.log(`[VSO] ${prefix} ${message}`);
  scheduleSave();
}

export function logs() {
  return load().log;
}

export function clearLog() {
  load().log = [];
  scheduleSave();
}

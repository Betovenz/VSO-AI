// Command broker between the VSO_ai backend and the "VSO_ai Flow Bridge"
// Chrome extension (extension/ in this project).
//
// The extension runs in the user's own Chrome profile, long-polls /ext/poll for
// commands, runs them in the signed-in flow.google.com tab and posts the result
// to /ext/result. It only touches Google Flow — never Shopee.

import { randomUUID } from "node:crypto";

const POLL_WINDOW_MS = 25_000;
const ONLINE_GRACE_MS = 40_000;
const DEFAULT_TIMEOUT_MS = 120_000;

const outbox = [];
const waitingPolls = [];
const pending = new Map();
const presence = { lastSeen: 0, version: "", flow: null };

export function status() {
  const online = Date.now() - presence.lastSeen < ONLINE_GRACE_MS;
  const flow = presence.flow || {};
  return {
    extension: online,
    version: presence.version,
    flowReady: online && Boolean(flow.ready),
    detail: !online
      ? "ยังไม่ได้เชื่อมต่อ VSO_ai Flow Bridge (extension)"
      : flow.ready ? "Flow พร้อม" : (flow.detail || "ยังไม่มีแท็บ flow.google.com ที่ล็อกอินแล้ว"),
    url: flow.url || "",
  };
}

/** The extension says hello (on start and every few seconds) with its Flow tab state. */
export function noteHello({ version = "", flow = null } = {}) {
  presence.lastSeen = Date.now();
  presence.version = String(version || "").slice(0, 20);
  if (flow && typeof flow === "object") {
    presence.flow = {
      ready: Boolean(flow.ready),
      detail: String(flow.detail || "").slice(0, 200),
      url: String(flow.url || "").slice(0, 300),
    };
  }
  return status();
}

/** Queue a command for the extension and resolve with its result. */
export function command(action, data = {}, { timeoutMs = DEFAULT_TIMEOUT_MS, signal } = {}) {
  if (!status().extension) {
    return Promise.reject(new Error("ยังไม่ได้เชื่อมต่อ VSO_ai Flow Bridge — เปิด Chrome ที่ติดตั้ง extension ไว้ (ดูวิธีติดตั้งในหน้าตั้งค่า)"));
  }
  if (signal?.aborted) return Promise.reject(new Error("ยกเลิกโดยผู้ใช้"));
  const id = randomUUID();
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      pending.delete(id);
      const index = outbox.findIndex((item) => item.id === id);
      if (index >= 0) outbox.splice(index, 1);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = () => { cleanup(); reject(new Error("ยกเลิกโดยผู้ใช้")); };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`extension ไม่ตอบคำสั่ง ${action} ภายใน ${Math.round(timeoutMs / 1000)}s`));
    }, timeoutMs);
    pending.set(id, {
      action,
      resolve: (value) => { cleanup(); resolve(value); },
      reject: (error) => { cleanup(); reject(error); },
    });
    signal?.addEventListener("abort", onAbort, { once: true });
    outbox.push({ id, action, data });
    drain();
  });
}

function drain() {
  while (outbox.length && waitingPolls.length) {
    const poll = waitingPolls.shift();
    clearTimeout(poll.timer);
    poll.resolve(outbox.shift());
  }
}

/** Long poll: resolves with the next command, or null when the window ends. */
export function poll() {
  presence.lastSeen = Date.now();
  if (outbox.length) return Promise.resolve(outbox.shift());
  return new Promise((resolve) => {
    const entry = { resolve, timer: null };
    entry.timer = setTimeout(() => {
      const index = waitingPolls.indexOf(entry);
      if (index >= 0) waitingPolls.splice(index, 1);
      resolve(null);
    }, POLL_WINDOW_MS);
    waitingPolls.push(entry);
  });
}

/** The extension reports a command's outcome. Late results are ignored. */
export function settle({ id, ok, result, error } = {}) {
  presence.lastSeen = Date.now();
  const entry = pending.get(id);
  if (!entry) return false;
  if (ok) entry.resolve(result ?? null);
  else entry.reject(new Error(String(error || `${entry.action} ล้มเหลว`)));
  return true;
}

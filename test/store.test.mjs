import assert from "node:assert/strict";
import * as store from "../extension/lib/store.js";
import { DEFAULT_SCENE_PROMPTS } from "../extension/lib/default-prompts.js";

// In-memory stand-in for chrome.storage.local.
function memoryArea() {
  const data = {};
  return {
    data,
    async get(key) { return { [key]: data[key] ? structuredClone(data[key]) : undefined }; },
    async set(obj) { Object.assign(data, structuredClone(obj)); },
  };
}

const area = memoryArea();
await store.init(area);

// concurrency is clamped
assert.equal(store.updateSettings({ concurrency: 99 }).concurrency, store.MAX_CONCURRENCY);
assert.equal(store.updateSettings({ concurrency: 0 }).concurrency, 1);

// per-scene prompts: editing one scene leaves the other alone
store.updateSettings({ scenePrompts: { 1: "my scene 2" } });
assert.deepEqual(store.resolvedScenePrompts(), [DEFAULT_SCENE_PROMPTS[0], "my scene 2"]);
store.updateSettings({ scenePrompts: { 0: "my scene 1" } });
assert.deepEqual(store.resolvedScenePrompts(), ["my scene 1", "my scene 2"]);
store.updateSettings({ scenePrompts: { 1: null } });
assert.deepEqual(store.resolvedScenePrompts(), ["my scene 1", DEFAULT_SCENE_PROMPTS[1]]);
assert.deepEqual(store.publicSettings().scenePromptIsDefault, [false, true]);

// AI caption provider: defaults, saving, and an unknown provider is ignored
assert.equal(store.publicSettings().captionProvider, "gemini");
store.updateSettings({ captionProvider: "openrouter", openrouterApiKey: "  sk-or-1  ", openrouterModel: "" });
assert.equal(store.publicSettings().captionProvider, "openrouter");
assert.equal(store.publicSettings().openrouterApiKey, "sk-or-1");
assert.equal(store.publicSettings().openrouterModel, "google/gemini-2.5-flash");
store.updateSettings({ captionProvider: "nope", openaiModel: "gpt-4.1-mini" });
assert.equal(store.publicSettings().captionProvider, "openrouter");
assert.equal(store.publicSettings().openaiModel, "gpt-4.1-mini");
store.updateSettings({ captionProvider: "gemini" });

// a new Facebook token is time-stamped (old "token expired" failures stop warning); saving the same token is not
assert.equal(store.publicSettings().fbTokenUpdatedAt, 0);
store.updateSettings({ fbPageToken: "EAA-new" });
const tokenAt = store.publicSettings().fbTokenUpdatedAt;
assert.ok(tokenAt > 0);
store.updateSettings({ fbPageToken: " EAA-new ", fbPageId: "123" });
assert.equal(store.publicSettings().fbTokenUpdatedAt, tokenAt);

// no Shopee cookie setting exists at all
store.updateSettings({ shopeeCookie: "SPC_EC=secret" });
assert.ok(!("shopeeCookie" in store.settings()));

// jobs wait for Start; reopening the app never starts anything by itself
assert.match(store.nextOrderNumber(), /^[A-Z]{2}-0001-\d{3}$/);
const job = store.addJob({ url: "https://shopee.co.th/product/1/2", orderNumber: "AA-0001-001" });
assert.equal(job.status, store.JOB.PENDING);
const queued = store.addJob({ url: "https://shopee.co.th/product/1/3", orderNumber: "AA-0002-001" });
store.updateJob(queued.id, { status: store.JOB.QUEUED });
store.updateJob(job.id, { status: store.JOB.RUNNING });
assert.equal(store.reconcileOrphans(), 1);
assert.equal(store.job(job.id).status, store.JOB.FAILED);
assert.equal(store.job(queued.id).status, store.JOB.PENDING);

// persisted to chrome.storage and read back
await store.flushNow();
await store.init(area);
assert.equal(store.jobs().length, 2);
assert.equal(store.settings().scenePrompts[0], "my scene 1");

// importing data/vso.json from the Node version
const added = store.importLegacy(JSON.stringify({
  orderSeq: 40,
  settings: { concurrency: 3, appendProductInfo: false, scenePrompts: [null, "old scene 2"], shopeeCookie: "x" },
  jobs: [
    { id: "old1", status: "done", url: "u1", orderNumber: "XX-0039-001", files: { final: "/output/x.mp4" } },
    { id: "old2", status: "running", url: "u2", orderNumber: "XX-0040-001" },
    { id: job.id, status: "done" }, // already here: skipped
  ],
}));
assert.equal(added, 2);
assert.equal(store.job("old1").files, undefined, "old /output links are dropped");
assert.equal(store.job("old2").status, store.JOB.PENDING);
assert.equal(store.settings().concurrency, 3);
assert.equal(store.settings().appendProductInfo, false);
assert.equal(store.resolvedScenePrompts()[1], "old scene 2");
assert.match(store.nextOrderNumber(), /-0041-/);
assert.throws(() => store.importLegacy("{}"), /ไม่ใช่ข้อมูลของ ShopFlowV1/);

console.log("store checks passed");

// video model setting + settings .json round trip
assert.equal(store.settings().videoModel, "veo_3_1_r2v_lite_low_priority");
store.updateSettings({ videoModel: "not-a-model" });
assert.equal(store.settings().videoModel, "veo_3_1_r2v_lite_low_priority", "unknown models are ignored");
assert.equal(store.publicSettings().videoModels.length >= 1, true);
const file = JSON.parse(JSON.stringify(store.exportSettings()));
assert.equal(file.kind, "settings");
assert.equal(file.settings.videoModel, "veo_3_1_r2v_lite_low_priority");
store.updateSettings({ concurrency: 5, scenePrompts: { 0: "changed" } });
const jobsBefore = store.jobs().length;
assert.deepEqual(store.importFile(JSON.stringify(file)), { added: 0, settingsOnly: true });
assert.equal(store.settings().videoModel, "veo_3_1_r2v_lite_low_priority");
assert.equal(store.settings().concurrency, file.settings.concurrency);
assert.equal(store.resolvedScenePrompts()[1], "old scene 2");
assert.equal(store.jobs().length, jobsBefore, "a settings file adds no jobs");
console.log("store settings-file checks passed");

// history: one row per started order, kept after the job is deleted
const hJob = store.addJob({ url: "https://shopee.co.th/product/9/9", orderNumber: "HH-0100-001", title: "สินค้า H" });
const before = store.history().length;
store.recordHistory(hJob, 1700000000000);
store.recordHistory(hJob, 1800000000000); // a retry does not add a second row
assert.equal(store.history().length, before + 1);
const row = store.history().at(-1);
assert.deepEqual(row, { jobId: hJob.id, orderNumber: "HH-0100-001", url: "https://shopee.co.th/product/9/9", title: "สินค้า H", startedAt: 1700000000000 });
store.updateJob(hJob.id, { product: { title: "สินค้า H ชื่อเต็ม" } });
store.recordHistory(store.job(hJob.id));
assert.equal(store.history().at(-1).title, "สินค้า H ชื่อเต็ม");
store.removeJobs([hJob.id]);
assert.equal(store.history().at(-1).orderNumber, "HH-0100-001", "history stays after delete");
await store.flushNow();
await store.init(area);
assert.equal(store.history().at(-1).orderNumber, "HH-0100-001", "history is persisted");
console.log("store history checks passed");

// clear history
assert.ok(store.history().length > 0);
assert.equal(store.clearHistory() > 0, true);
assert.equal(store.history().length, 0);
await store.flushNow();
await store.init(area);
assert.equal(store.history().length, 0, "cleared history stays cleared (not re-seeded from jobs)");
console.log("store clear-history checks passed");

// pages can be paused; auto-assign switch is kept
store.updateSettings({ fbPages: [{ id: "p1", token: "t1", name: "A" }, { id: "p2", token: "t2", name: "B", disabled: true }], autoAssignPages: true });
assert.deepEqual(store.activeFbPages().map((p) => p.id), ["p1"]);
assert.equal(store.publicSettings().fbPages.find((p) => p.id === "p2").disabled, true);
assert.equal(store.publicSettings().autoAssignPages, true);
await store.flushNow();
await store.init(area);
assert.deepEqual(store.activeFbPages().map((p) => p.id), ["p1"], "paused page survives reload");
assert.equal(store.settings().autoAssignPages, true);
console.log("store page enable checks passed");

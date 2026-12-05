// Queue runner: one job = one Shopee link -> a joined 20-second Flow clip.
//
//   1. product   Shopee details + image, Ref_Dou's method (shopee.mjs)
//   2. project   new Flow project named after the order number
//   3. image     upload the product image
//   4. clip 1    MZZa6b abra_r2v_10s with the image + scene-1 prompt
//   5. clip 2    jIps6 abra_edit continuing clip 1 + scene-2 prompt
//   6. join      rqZuUc + GjQLTd + IxdSwd -> final.mp4
//
// Every step writes a checkpoint to the job before it waits, so a retry (or a
// restart) continues from the last finished step. A clip Flow has accepted is
// never submitted again unless Flow itself reports it failed.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as store from "./store.mjs";
import * as shopee from "./shopee.mjs";
import * as flow from "./flow-rpc.mjs";
import { runRpc, mintCaptcha, reloadFlow } from "./flow-page.mjs";
import { buildScenePrompt } from "./prompt.mjs";

// Every Flow call goes through the extension; the project id (taken from the
// RPC's source path) lets it park the Flow tab on that project first.
const projectOf = (sourcePath = "") => (/\/project\/([A-Za-z0-9-]{8,64})/.exec(sourcePath) || [])[1] || "";
flow.configure({
  rpc: (rpcId, payload, { sourcePath = "/", timeoutMs, signal } = {}) =>
    runRpc(rpcId, payload, { projectId: projectOf(sourcePath), sourcePath, timeoutMs, signal }),
  mintCaptcha: (action, projectId, signal) => mintCaptcha(action, projectId, signal),
});

const SUBMIT_ATTEMPTS = 3;
const FAILED_CLIP_RESUBMITS = 2;

let onChange = () => {};
let draining = false;
let stopRequested = false;
const controllers = new Map();
let reloadInFlight = null;

export function setOnChange(fn) { onChange = fn; }
export function state() { return { draining, stopRequested, running: [...controllers.keys()] }; }

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("ยกเลิกโดยผู้ใช้"));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("ยกเลิกโดยผู้ใช้")); }, { once: true });
  });
}

// ------------------------------------------------------------------ error classes
export function classify(error) {
  const message = String(error?.message || error || "");
  if (/ยกเลิกโดยผู้ใช้/.test(message)) return "cancelled";
  if (/PUBLIC_ERROR_MODEL_ACCESS_DENIED/i.test(message)) return "modelAccess";
  if (/USER_QUOTA_REACHED|quota (?:reached|exhausted)|insufficient credit/i.test(message)) return "quota";
  if (/captcha|unusual activity|permission_denied|page tokens missing|\bHTTP 403\b|การเชื่อมต่อกับ Chrome หลุด|Execution context|Cannot find context/i.test(message)) return "page";
  if (/\b429\b|RESOURCE_EXHAUSTED|rate limit/i.test(message)) return "rateLimit";
  return null;
}

/** One reload shared by every lane that hit a page-class error at once. */
async function reloadFlowTab(projectId) {
  if (!reloadInFlight) {
    store.log("รีเฟรชหน้า Flow แล้วลองใหม่ (captcha / หน้าเว็บไม่พร้อม)", "warn");
    reloadInFlight = reloadFlow(projectId).finally(() => { reloadInFlight = null; });
  }
  return reloadInFlight;
}

/** Retry a SUBMIT step (nothing accepted yet) through page/rate-limit errors. */
async function withRetry(label, job, signal, attempt) {
  let lastError = null;
  for (let i = 0; i < SUBMIT_ATTEMPTS; i += 1) {
    try {
      return await attempt();
    } catch (error) {
      lastError = error;
      const kind = classify(error);
      if (kind === "cancelled" || signal.aborted) throw error;
      if (kind === "modelAccess") {
        throw new Error("บัญชี Google Flow นี้ไม่มีสิทธิ์ใช้โมเดล Omni Flash (PUBLIC_ERROR_MODEL_ACCESS_DENIED)");
      }
      if (kind === "quota") {
        const quota = new Error("เครดิต/โควตา Google Flow หมด — เติมเครดิตแล้วกดลองใหม่");
        quota.quota = true;
        throw quota;
      }
      if (i === SUBMIT_ATTEMPTS - 1) break;
      store.log(`${job.orderNumber} ${label}: ${error.message} — ลองใหม่ (${i + 1}/${SUBMIT_ATTEMPTS - 1})`, "warn");
      if (kind === "page") await reloadFlowTab(job.checkpoints?.projectId);
      else await sleep(3000 * (i + 1), signal);
    }
  }
  throw lastError;
}

// ------------------------------------------------------------------ job steps
function step(job, text) {
  store.updateJob(job.id, { step: text });
  onChange();
}

function checkpoint(job, patch) {
  const current = store.job(job.id);
  const checkpoints = { ...(current?.checkpoints || {}), ...patch };
  store.updateJob(job.id, { checkpoints });
  store.flushNow();
  job.checkpoints = checkpoints;
}

async function download(url, dest, signal) {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`ดาวน์โหลดคลิปไม่สำเร็จ (HTTP ${res.status})`);
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  return dest;
}

async function runClip({ job, signal, index, submit }) {
  const key = `clip${index}`;
  const label = `คลิป ${index}`;
  let resubmits = 0;
  for (;;) {
    let accepted = job.checkpoints[key];
    if (!accepted?.mediaId) {
      step(job, `${label}: ส่งงานให้ Flow`);
      accepted = await withRetry(label, job, signal, submit);
      checkpoint(job, { [key]: { mediaId: accepted.mediaId, workflowId: accepted.workflowId, acceptedAt: Date.now() } });
      store.log(`${job.orderNumber} ${label}: Flow รับงานแล้ว${accepted.creditsLeft != null ? ` (เครดิตคงเหลือ ${accepted.creditsLeft})` : ""}`);
    }
    if (accepted.url) return accepted;
    step(job, `${label}: รอ Flow สร้างวิดีโอ`);
    try {
      const url = await flow.waitForVideo(job.checkpoints.projectId, accepted.mediaId, {
        signal,
        onTick: (ticks, note) => step(job, `${label}: รอ Flow สร้างวิดีโอ (${ticks * 5} วิ)${note ? ` — ${note}` : ""}`),
      });
      const done = { ...accepted, url, finishedAt: Date.now() };
      checkpoint(job, { [key]: done });
      return done;
    } catch (error) {
      if (!error.definitive || resubmits >= FAILED_CLIP_RESUBMITS) throw error;
      resubmits += 1;
      store.log(`${job.orderNumber} ${label}: ${error.message} — ส่งใหม่ (${resubmits}/${FAILED_CLIP_RESUBMITS})`, "warn");
      checkpoint(job, { [key]: null, ...(index === 1 ? { clip2: null } : {}) });
    }
  }
}

// ------------------------------------------------------------------ product prefetch
// Details are fetched as soon as a link is added (Shopee only, Flow is not
// touched), one link at a time so a long paste does not hammer Shopee.
const productFetches = new Map();
let prefetchChain = Promise.resolve();

export function prefetchProduct(id) {
  if (productFetches.has(id)) return productFetches.get(id);
  const run = prefetchChain.then(async () => {
    const entry = store.job(id);
    if (!entry || entry.product?.image || entry.status === store.JOB.RUNNING) return;
    store.updateJob(id, { productLoading: true, productError: "" });
    onChange();
    try {
      const product = await shopee.fetchShopeeProductInfo(entry.url);
      store.updateJob(id, {
        product,
        title: product.title,
        productLoading: false,
        productError: product.image ? "" : `ไม่ได้รูปสินค้า (${product.extraction_method}) — กดเริ่มแล้วระบบจะลองดึงใหม่`,
      });
      store.log(`${entry.orderNumber}: ดึงข้อมูลสินค้าแล้ว — ${product.extraction_method} → "${product.title.slice(0, 60)}"${product.image ? ` + รูป ${product.images?.length || 1} รูป` : " (ไม่มีรูป)"}`);
    } catch (error) {
      store.updateJob(id, { productLoading: false, productError: error.message });
      store.log(`${entry.orderNumber}: ดึงข้อมูลสินค้าไม่สำเร็จ — ${error.message}`, "warn");
    }
    onChange();
  });
  prefetchChain = run.catch(() => {});
  const tracked = run.finally(() => productFetches.delete(id));
  productFetches.set(id, tracked);
  return tracked;
}

async function runJob(job, signal) {
  const settings = store.settings();
  // A prefetch for this job may still be running: use its result.
  if (productFetches.has(job.id)) await productFetches.get(job.id).catch(() => {});
  const outDir = join(store.OUTPUT_DIR, job.orderNumber);
  mkdirSync(outDir, { recursive: true });
  job.checkpoints = { ...(job.checkpoints || {}) };

  // 1. product (normally already fetched when the link was added)
  let product = store.job(job.id)?.product || job.product;
  if (!product?.image) {
    step(job, "ดึงข้อมูลสินค้า Shopee");
    product = await shopee.fetchShopeeProductInfo(job.url, { signal });
    store.updateJob(job.id, { product, title: product.title, productError: "" });
    store.log(`${job.orderNumber}: ${product.extraction_method} → "${product.title.slice(0, 60)}"${product.image ? ` + รูป ${product.images?.length || 1} รูป` : " (ไม่มีรูป)"}`);
    if (!product.image) {
      throw new Error(`ได้ชื่อสินค้า "${product.title}" แต่ไม่ได้รูปสินค้า (${product.extraction_method}) — Flow ต้องใช้รูปสินค้าเป็นภาพอ้างอิง`);
    }
  }

  // 2. project
  if (!job.checkpoints.projectId) {
    step(job, "สร้างโปรเจกต์ใน Flow");
    const projectId = await withRetry("สร้างโปรเจกต์", job, signal, () => flow.createProject(job.orderNumber, signal));
    checkpoint(job, { projectId, imageMediaIds: null, clip1: null, clip2: null });
  }
  const projectId = job.checkpoints.projectId;

  // 3. images
  if (!job.checkpoints.imageMediaIds?.length) {
    const urls = [product.image];
    const ids = [];
    for (let i = 0; i < urls.length; i += 1) {
      step(job, `อัปโหลดรูปสินค้า ${i + 1}/${urls.length}`);
      ids.push(await withRetry("อัปโหลดรูป", job, signal, () => flow.uploadImage(projectId, urls[i], signal)));
    }
    checkpoint(job, { imageMediaIds: ids });
  }

  // prompts (resolved now so Settings edits apply to jobs that have not started a clip)
  const templates = store.resolvedScenePrompts();
  const prompts = job.prompts?.length === 2 ? job.prompts : templates.map((template) => buildScenePrompt(template, product, {
    appendProductInfo: settings.appendProductInfo,
  }));
  if (!job.prompts) store.updateJob(job.id, { prompts });

  // 4. clip 1
  const clip1 = await runClip({
    job, signal, index: 1,
    submit: () => flow.submitClip1({ projectId, prompt: prompts[0], imageMediaIds: job.checkpoints.imageMediaIds, signal }),
  });
  const clip1File = join(outDir, `${job.orderNumber}-clip1.mp4`);
  await download(clip1.url, clip1File, signal).catch((error) => store.log(`${job.orderNumber}: บันทึกคลิป 1 ไม่สำเร็จ — ${error.message}`, "warn"));

  // 5. clip 2 (continues from clip 1)
  const clip2 = await runClip({
    job, signal, index: 2,
    submit: () => flow.submitClip2({ projectId, prompt: prompts[1], clip1MediaId: clip1.mediaId, signal }),
  });
  const clip2File = join(outDir, `${job.orderNumber}-clip2.mp4`);
  await download(clip2.url, clip2File, signal).catch((error) => store.log(`${job.orderNumber}: บันทึกคลิป 2 ไม่สำเร็จ — ${error.message}`, "warn"));

  // 6. join
  step(job, "ต่อคลิป 1 + คลิป 2 ใน Flow");
  const bytes = await withRetry("ต่อคลิป", job, signal, () => flow.joinClips({
    projectId,
    workflowIds: [clip1.workflowId, clip2.workflowId].filter(Boolean),
    fallbackMediaIds: [clip1.mediaId, clip2.mediaId],
    signal,
  }));
  const finalFile = join(outDir, `${job.orderNumber}-final.mp4`);
  writeFileSync(finalFile, bytes);
  writeFileSync(join(outDir, `${job.orderNumber}.json`), JSON.stringify({
    orderNumber: job.orderNumber, url: job.url, product: { ...product, description: product.description?.slice(0, 2000) },
    projectId, clip1, clip2, prompts, finishedAt: new Date().toISOString(),
  }, null, 2));
  return {
    finalFile,
    files: {
      final: `/output/${job.orderNumber}/${job.orderNumber}-final.mp4`,
      clip1: `/output/${job.orderNumber}/${job.orderNumber}-clip1.mp4`,
      clip2: `/output/${job.orderNumber}/${job.orderNumber}-clip2.mp4`,
    },
  };
}

// ------------------------------------------------------------------ queue
function claimNext() {
  const next = store.jobs().find((item) => item.status === store.JOB.QUEUED);
  if (!next) return null;
  store.updateJob(next.id, { status: store.JOB.RUNNING, startedAt: Date.now(), error: "" });
  return next;
}

async function lane() {
  while (!stopRequested) {
    if (controllers.size >= store.settings().concurrency) break;
    const job = claimNext();
    if (!job) break;
    const controller = new AbortController();
    controllers.set(job.id, controller);
    store.log(`${job.orderNumber}: เริ่มงาน ${job.url}`);
    onChange();
    try {
      const result = await runJob(job, controller.signal);
      store.updateJob(job.id, { status: store.JOB.DONE, step: "เสร็จแล้ว", finishedAt: Date.now(), ...result });
      store.log(`${job.orderNumber}: เสร็จ → ${result.finalFile}`);
    } catch (error) {
      const cancelled = controller.signal.aborted || classify(error) === "cancelled";
      store.updateJob(job.id, {
        status: cancelled ? store.JOB.CANCELLED : store.JOB.FAILED,
        error: cancelled ? "ยกเลิกโดยผู้ใช้" : error.message,
        finishedAt: Date.now(),
      });
      store.log(`${job.orderNumber}: ${cancelled ? "ยกเลิก" : `ล้มเหลว — ${error.message}`}`, cancelled ? "warn" : "error");
      if (error.quota) {
        stopRequested = true;
        store.log("หยุดคิว: เครดิต Google Flow หมด", "error");
      }
    } finally {
      controllers.delete(job.id);
      store.flushNow();
      onChange();
    }
  }
}

/** Start enough lanes to reach the concurrency setting; safe to call often. */
export function startQueue() {
  stopRequested = false;
  if (draining) {
    // Concurrency may have been raised while running: top up lanes.
    const missing = store.settings().concurrency - controllers.size;
    for (let i = 0; i < missing; i += 1) void lane();
    return true;
  }
  if (!store.jobs().some((item) => item.status === store.JOB.QUEUED)) return false;
  draining = true;
  onChange();
  (async () => {
    try {
      for (;;) {
        const free = store.settings().concurrency - controllers.size;
        const lanes = [];
        for (let i = 0; i < free; i += 1) lanes.push(lane());
        await Promise.all(lanes);
        if (stopRequested || !store.jobs().some((item) => item.status === store.JOB.QUEUED)) {
          while (controllers.size) await sleep(500);
          if (stopRequested || !store.jobs().some((item) => item.status === store.JOB.QUEUED)) break;
        }
      }
    } finally {
      draining = false;
      onChange();
    }
  })();
  return true;
}

/** Stop after the running jobs; jobs not started yet go back to waiting. */
export function stopQueue() {
  stopRequested = true;
  for (const item of store.jobs()) {
    if (item.status === store.JOB.QUEUED) store.updateJob(item.id, { status: store.JOB.PENDING, step: "รอกดเริ่ม" });
  }
  onChange();
}

function enqueue(ids) {
  let count = 0;
  for (const id of ids) {
    const entry = store.job(id);
    if (!entry || entry.status === store.JOB.RUNNING || entry.status === store.JOB.DONE || entry.status === store.JOB.QUEUED) continue;
    store.updateJob(id, { status: store.JOB.QUEUED, error: "", step: "รอคิว" });
    count += 1;
  }
  if (count) startQueue();
  onChange();
  return count;
}

/** Card "เริ่ม": start one waiting job. */
export function startJob(id) {
  const entry = store.job(id);
  if (entry?.status !== store.JOB.PENDING) return false;
  return enqueue([id]) > 0;
}

/** Top "เริ่มทั้งหมด": every job still waiting to start. */
export function startAll() {
  const ids = store.jobs().filter((item) => item.status === store.JOB.PENDING).map((item) => item.id);
  const count = enqueue(ids);
  if (!count) startQueue(); // already-queued jobs after a stop
  return count;
}

/** Top "ลองใหม่ที่ล้มเหลว": every failed or cancelled job. */
export function retryFailed() {
  return enqueue(store.jobs()
    .filter((item) => item.status === store.JOB.FAILED || item.status === store.JOB.CANCELLED)
    .map((item) => item.id));
}

export function cancelJob(id) {
  const controller = controllers.get(id);
  if (controller) { controller.abort(); return true; }
  const entry = store.job(id);
  if (entry?.status === store.JOB.QUEUED || entry?.status === store.JOB.PENDING) {
    store.updateJob(id, { status: store.JOB.CANCELLED, error: "ยกเลิกโดยผู้ใช้" });
    onChange();
    return true;
  }
  return false;
}

/** Card "ลองใหม่": a failed or cancelled job; continues from its checkpoints. */
export function retryJob(id) {
  const entry = store.job(id);
  if (entry?.status !== store.JOB.FAILED && entry?.status !== store.JOB.CANCELLED) return false;
  return enqueue([id]) > 0;
}

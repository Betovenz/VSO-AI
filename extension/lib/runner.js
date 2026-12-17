// Queue runner: one job = one Shopee link -> a joined 20-second Flow clip.
//
//   1. product   Shopee details + image, Ref_Dou's method (shopee.mjs)
//   2. project   new Flow project named after the order number
//   3. image     upload the product image
//   4. clip 1    MZZa6b with the chosen R2V model, the image + scene-1 prompt
//   5. clip 2    continues clip 1 + scene-2 prompt: jIps6 abra_edit (Omni
//                Flash) or rqZuUc scene + fZytfe Extend (Veo), see models.js
//   6. join      (rqZuUc) + GjQLTd + IxdSwd -> the only downloaded file
//
// Every step writes a checkpoint to the job before it waits, so a retry (or a
// reopened app tab) continues from the last finished step. A clip Flow has
// accepted is never submitted again unless Flow itself reports it failed.
//
// Runs inside the ShopFlowV1 app page of the extension. Only the joined video is
// downloaded, to Downloads/ShopFlowV1/<product name>.mp4 through chrome.downloads.

import * as store from "./store.js";
import * as shopee from "./shopee.js";
import * as flow from "./flow-rpc.js";
import { runRpc, mintCaptcha, reloadFlow } from "./flow-tab.js";
import { buildScenePrompt, buildSpitePrompt } from "./prompt.js";
import { videoModel, DEFAULT_VIDEO_MODEL } from "./models.js";
import * as reelsFolder from "./reels-folder.js";
import * as gemini from "./gemini.js";

// The project id (taken from the RPC's source path) lets the Flow tab be
// parked on that project first.
const projectOf = (sourcePath = "") => (/\/project\/([A-Za-z0-9-]{8,64})/.exec(sourcePath) || [])[1] || "";
flow.configure({
  rpc: (rpcId, payload, { sourcePath = "/", timeoutMs, signal } = {}) =>
    runRpc(rpcId, payload, { projectId: projectOf(sourcePath), sourcePath, timeoutMs, signal }),
  mintCaptcha: (action, projectId, signal) => mintCaptcha(action, projectId, signal),
});

const SUBMIT_ATTEMPTS = 10;
const FAILED_CLIP_RESUBMITS = 2;

let onChange = () => {};
let draining = false;
let stopRequested = false;
const controllers = new Map();
let reloadInFlight = null;

export function setOnChange(fn) { onChange = fn; }
let onReelSaved = async () => {};
/** Called after a clip lands in the reels folder (the backend uses it for auto page assignment). */
export function setOnReelSaved(fn) { onReelSaved = fn; }
let onCaptionApiError = async () => "fallback";
export function setOnCaptionApiError(fn) { onCaptionApiError = typeof fn === "function" ? fn : async () => "fallback"; }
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
async function withRetry(label, job, signal, attempt, modelLabel = "") {
  let lastError = null;
  for (let i = 0; i < SUBMIT_ATTEMPTS; i += 1) {
    try {
      return await attempt();
    } catch (error) {
      lastError = error;
      const kind = classify(error);
      if (kind === "cancelled" || signal.aborted) throw error;
      if (kind === "modelAccess") {
        throw new Error(`บัญชี Google Flow นี้ไม่มีสิทธิ์ใช้โมเดล ${modelLabel || "นี้"} — เลือกโมเดลอื่นในตั้งค่าแล้วกดลองใหม่ (PUBLIC_ERROR_MODEL_ACCESS_DENIED)`);
      }
      if (kind === "quota") {
        const quota = new Error("เครดิต/โควตา Google Flow หมด — เติมเครดิตแล้วกดลองใหม่");
        quota.quota = true;
        throw quota;
      }
      if (i === SUBMIT_ATTEMPTS - 1) break;
      store.log(`${job.orderNumber} ${label}: ${error.message} — ลองใหม่ (${i + 1}/${SUBMIT_ATTEMPTS - 1})`, "warn");
      if (kind === "page") await reloadFlowTab(job.checkpoints?.projectId);
      else await sleep(error.retryAfterMs > 0 ? error.retryAfterMs : Math.min(15_000, 3000 * (i + 1)), signal);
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
  void store.flushNow();
  job.checkpoints = checkpoints;
}

/** Save a URL to Downloads/<filename> (a folder path inside Downloads is allowed). */
function download(url, filename) {
  return chrome.downloads.download({ url, filename, conflictAction: "uniquify", saveAs: false });
}

/** Save in-memory data (blob) the same way; the object URL is released later. */
async function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  try {
    return await download(url, filename);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 120_000);
  }
}

/** A product name that Windows and chrome.downloads accept as a file name. */
export function fileSafeName(name, fallback = "ShopFlowV1") {
  const clean = String(name || "")
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120)
    .replace(/^[.\s]+|[.\s]+$/g, "");
  if (!clean || /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(clean)) return fallback;
  return clean;
}

function base64ToBlob(base64, type) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

async function runClip({ job, signal, index, submit, modelLabel }) {
  const key = `clip${index}`;
  const label = `คลิป ${index}`;
  let resubmits = 0;
  for (;;) {
    let accepted = job.checkpoints[key];
    if (!accepted?.mediaId) {
      step(job, `${label}: ส่งงานให้ Flow`);
      accepted = await withRetry(label, job, signal, submit, modelLabel);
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
      checkpoint(job, { [key]: null, ...(index === 1 ? { clip2: null, scene: null } : {}) });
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
  job.checkpoints = { ...(job.checkpoints || {}) };

  // 1. product (normally already fetched when the link was added)
  let product = store.job(job.id)?.product || job.product;
  if (!product?.image) {
    step(job, "ดึงข้อมูลสินค้า Shopee");
    product = await shopee.fetchShopeeProductInfo(job.url, { signal });
    store.updateJob(job.id, { product, title: product.title, productError: "" });
    store.recordHistory(store.job(job.id));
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

  // model: fixed once clip 1 is accepted, so a retry never mixes models;
  // before that the current Settings choice applies.
  const modelId = job.checkpoints.clip1?.mediaId
    ? (job.videoModel || DEFAULT_VIDEO_MODEL)
    : settings.videoModel;
  const model = videoModel(modelId);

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

  const spite = buildSpitePrompt({
    product,
    direction: settings.direction,
    videoModel: model.id,
    videoSeconds: model.seconds,
    extraPrompt: settings.extraPrompt,
    textMode: settings.textMode,
  });

  // 3.5. generate reviewer photo from product image (unless disabled in Settings)
  if (settings.generateReviewImage !== false && !job.checkpoints.reviewImageMediaIds?.length) {
    step(job, "เจนรูปคนรีวิวสินค้า");
    const customImg = typeof settings.imagePrompt === "string" && settings.imagePrompt.trim() ? settings.imagePrompt : null;
    const imagePrompt = customImg
      ? buildScenePrompt(customImg, product, { appendProductInfo: true })
      : spite.imagePrompt;
    const reviewId = await withRetry("เจนรูปคนรีวิว", job, signal, () => flow.generateReviewImage({
      projectId,
      prompt: imagePrompt,
      referenceMediaId: job.checkpoints.imageMediaIds[0],
      signal,
    }));
    checkpoint(job, { reviewImageMediaIds: [reviewId] });
    store.log(`${job.orderNumber}: เจนรูปคนรีวิวสินค้าแล้ว (${reviewId})`);
  }
  const videoImageMediaIds = settings.generateReviewImage !== false && job.checkpoints.reviewImageMediaIds?.length
    ? job.checkpoints.reviewImageMediaIds
    : job.checkpoints.imageMediaIds;

  // prompts (custom override from Prompts tab if saved, otherwise AI_Spite's buildSpitePrompt)
  const spiteScenes = [spite.videoPrompt, spite.videoPromptPart2];
  const prompts = job.prompts?.length === 2
    ? job.prompts
    : spiteScenes.map((spiteText, idx) => {
        const custom = settings.scenePrompts?.[idx];
        return typeof custom === "string" && custom.trim()
          ? buildScenePrompt(custom, product, { appendProductInfo: true })
          : spiteText;
      });
  if (!job.prompts) store.updateJob(job.id, { prompts });

  if (job.videoModel !== model.id) {
    store.updateJob(job.id, { videoModel: model.id });
    job.videoModel = model.id;
  }

  // 4. clip 1
  const clip1 = await runClip({
    job, signal, index: 1, modelLabel: model.label,
    submit: () => flow.submitClip1({
      projectId, prompt: prompts[0], imageMediaIds: videoImageMediaIds, model: model.clip1Model, signal,
    }),
  });

  // 5. clip 2 (continues from clip 1)
  let scene = null;
  if (model.continuation === "extend") {
    scene = job.checkpoints.scene;
    if (!scene?.sceneId) {
      if (!clip1.workflowId) throw new Error("Flow ไม่คืน workflowId ของคลิป 1 จึงสร้าง Scene สำหรับ Extend ไม่ได้");
      step(job, "สร้าง Scene สำหรับต่อคลิป");
      scene = await withRetry("สร้าง Scene", job, signal, () => flow.createScene(projectId, [clip1.workflowId], signal));
      checkpoint(job, { scene });
    }
  }
  const clip2 = await runClip({
    job, signal, index: 2, modelLabel: model.label,
    submit: () => (model.continuation === "extend"
      ? flow.submitExtend({
          projectId, prompt: prompts[1], sourceMediaId: scene.mediaIds[0], sceneId: scene.sceneId, model: model.clip2Model, signal,
        })
      : model.continuation === "r2v"
        ? flow.submitClip1({
            projectId, prompt: prompts[1], imageMediaIds: videoImageMediaIds, model: model.clip2Model, signal,
          })
        : flow.submitClip2({ projectId, prompt: prompts[1], clip1MediaId: clip1.mediaId, seconds: model.seconds, signal })),
  });

  // 6. join, then download only the joined video, named after the product
  step(job, "ต่อคลิป 1 + คลิป 2 ใน Flow");
  const base64 = await withRetry("ต่อคลิป", job, signal, () => flow.joinClips({
    projectId,
    workflowIds: [clip1.workflowId, clip2.workflowId].filter(Boolean),
    fallbackMediaIds: [clip1.mediaId, clip2.mediaId],
    scene: scene ? { sceneId: scene.sceneId, mediaIds: [scene.mediaIds[0], clip2.mediaId] } : null,
    seconds: model.seconds,
    signal,
  }));
  step(job, "ดาวน์โหลดวิดีโอ");
  const baseName = fileSafeName(product.title, job.orderNumber);
  const finalFile = `ShopFlowV1/${baseName}.mp4`;
  const videoBlob = base64ToBlob(base64, "video/mp4");
  let finalDownload = null;
  let savedName = "";
  let savedReel = null;
  const bridgeOnline = await reelsFolder.isBridgeOnline().catch(() => false);
  const downloadFinal = async () => {
    finalDownload = await downloadBlob(videoBlob, finalFile);
    // chrome.downloads adds " (1)" on a name clash: show the name actually used.
    const saved = await chrome.downloads.search({ id: finalDownload }).catch(() => []);
    savedName = String(saved?.[0]?.filename || "").split(/[\\/]/).pop();
  };
  if (!bridgeOnline) await downloadFinal();

  // 7. Save video + JSON to the built-in clip library (Downloads/ShopFlowV1 + IndexedDB)
  try {
    step(job, "สร้างแคปชั่นและส่งเข้าคลังคลิป");
      const shopeeUrl = product.input_url || job.url;
      let caption = "";
      let captionSource = "fallback";
      const aiOpts = gemini.captionAiOptions(settings);
      try {
        const res = await gemini.generateCaption({
          ...aiOpts,
          promptTemplate: store.resolvedCaptionPrompt(),
          product,
          url: shopeeUrl,
          signal,
        });
        caption = res.caption;
        captionSource = res.source;
      } catch (capErr) {
        if (signal?.aborted) throw capErr;
        store.log(`${job.orderNumber}: API ไม่ตอบสนองหรือเงินหมด (${capErr.message})`, "warn");
        const choice = aiOpts.apiKey
          ? await onCaptionApiError({ jobId: job.id, orderNumber: job.orderNumber, error: capErr.message })
          : "fallback";
        if (choice !== "fallback") {
          throw new Error(`API ไม่ตอบสนองหรือเงินหมด — ${capErr.message}`);
        }
        caption = gemini.buildFallbackCaption(product, shopeeUrl);
        store.log(`${job.orderNumber}: ใช้แคปชั่นแบบไม่ใช้ API (เทมเพลตสำรอง) แทนแล้ว`, "warn");
      }
      const imageFile = await reelsFolder.saveTempPic(baseName, product.image);
      savedReel = await reelsFolder.saveVideoAndJson({
        baseName,
        videoBlob,
        meta: {
          id: job.id,
          orderNumber: job.orderNumber,
          downloadId: finalDownload || null,
          source: "flow",
          fbPageId: job.targetPageId || "",
          fbPageName: job.targetPageName || "",
          shopeeUrl,
          productTitle: product.title || "",
          imageFile,
          productImageUrl: product.image || "",
          product: {
            title: product.title || "",
            price: product.price || 0,
            price_before_discount: product.price_before_discount || 0,
            rating_star: product.rating_star || 0,
            rating_count: product.rating_count || 0,
            sold: product.sold || 0,
            shop_name: product.shop_name || "",
            description_highlights: product.description_highlights || [],
            description: String(product.description || "").slice(0, 1000),
          },
          caption,
          captionSource,
          status: "ready",
          scheduledAt: null,
          postedAt: null,
          fbVideoId: null,
          error: "",
          createdAt: Date.now(),
        },
      });
      if (savedReel) {
        if (!bridgeOnline) {
          const jsonDlName = `ShopFlowV1/${(savedName || `${baseName}.mp4`).replace(/\.mp4$/i, "")}.json`;
          await downloadBlob(new Blob([JSON.stringify(savedReel, null, 2)], { type: "application/json" }), jsonDlName).catch(() => {});
        }
        store.log(`${job.orderNumber}: ส่งเข้าคลังคลิปแล้ว → ${savedReel.jsonFile}`);
        await onReelSaved(savedReel).catch(() => {});
      }
  } catch (reelErr) {
    if (signal?.aborted) throw reelErr;
    store.log(`${job.orderNumber}: บันทึกเข้าคลังคลิปไม่สำเร็จ — ${reelErr.message}`, "warn");
  }
  if (!finalDownload && !savedReel) await downloadFinal();

  // 8. Delete the temporary Flow project now that the final video is downloaded
  try {
    step(job, "ลบโปรเจกต์ใน Flow");
    await flow.deleteProject(projectId, signal);
    store.log(`${job.orderNumber}: ลบโปรเจกต์ใน Flow แล้ว (${projectId})`);
  } catch (delErr) {
    if (signal?.aborted) throw delErr;
    store.log(`${job.orderNumber}: ลบโปรเจกต์ใน Flow ไม่สำเร็จ — ${delErr.message}`, "warn");
  }

  if (!finalDownload && savedReel) {
    return { finalFile: `Downloads/ShopFlowV1/${savedReel.videoFile}`, files: {} };
  }
  return {
    finalFile: `Downloads/ShopFlowV1/${savedName || finalFile.slice("ShopFlowV1/".length)}`,
    files: { final: finalDownload },
  };
}

// ------------------------------------------------------------------ queue
function claimNext() {
  const next = store.jobs().find((item) => item.status === store.JOB.QUEUED);
  if (!next) return null;
  const startedAt = Date.now();
  store.updateJob(next.id, { status: store.JOB.RUNNING, startedAt, error: "" });
  store.recordHistory(next, startedAt);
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
      void store.flushNow();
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

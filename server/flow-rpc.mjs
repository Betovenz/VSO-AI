// Google Flow RPC payloads and parsers for the 10+10 second review clip.
//
// Every shape here was read from Flow's own UI in
// "Flow 131169 Full Step.har" (2026-11-13), following the user's guide
// "Google_Flow_วิธีเจนคลิป_AI":
//   jHPbke  create project
//   maseQ   upload product image          (captcha UPLOAD_IMAGE)
//   MZZa6b  clip 1, abra_r2v_10s + image   (captcha VIDEO_GENERATION)
//   jIps6   clip 2, abra_edit from clip 1  (captcha VIDEO_GENERATION)
//   jwpduf  poll (6/4 -> 2 -> 3 = done; first-poll "Media not found." is transient)
//   as29s   media detail with the signed flow-content.google URL
//   rqZuUc  "Add clip": scene from both workflows -> media copies
//   GjQLTd  concatenate the copies, [seconds] per clip
//   IxdSwd  concat status -> [3,"","",3,"<base64 mp4>"]
// Payload builders and parsers are pure so they are unit tested; the transport
// (Chrome tab) is injected with configure().

import { randomUUID } from "node:crypto";

export const CAPTCHA = { UPLOAD: "UPLOAD_IMAGE", VIDEO: "VIDEO_GENERATION" };
export const CLIP1_MODEL = "abra_r2v_10s";
export const CLIP2_MODEL = "abra_edit";
export const CLIP_SECONDS = 10;
// jIps6 source window on clip 1, as Flow's UI sent it: frames 0..240 (10s @ 24fps).
const CLIP2_SOURCE_RANGE = [0, 240];
const TOOL_CODE = 22;
const VIDEO_STATUS_DONE = 3;
const VIDEO_STATUS_NOT_FOUND = 4;

let deps = { rpc: null, mintCaptcha: null };
export function configure(next) { deps = { ...deps, ...next }; }

function rpc(rpcId, payload, opts) {
  if (typeof deps.rpc !== "function") throw new Error("flow-rpc: transport not configured");
  return deps.rpc(rpcId, payload, opts);
}

function uuid() {
  return randomUUID().toUpperCase();
}

const projectPath = (projectId) => (projectId ? `/project/${projectId}` : "/");
const toolContext = (projectId, captcha) => [null, TOOL_CODE, null, null, null, projectId, null, null, null, null, [captcha, 1]];

export function findString(value, test) {
  if (typeof value === "string") return test(value) ? value : "";
  if (Array.isArray(value)) {
    for (const child of value) {
      const hit = findString(child, test);
      if (hit) return hit;
    }
  }
  return "";
}

function sleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new Error("ยกเลิกโดยผู้ใช้"));
    const timer = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("ยกเลิกโดยผู้ใช้")); }, { once: true });
  });
}

// ------------------------------------------------------------------ project
export function buildCreateProject(title) {
  return ["projects/*", [null, [String(title || "VSO_ai")]], [null, TOOL_CODE]];
}

export function parseCreateProject(result) {
  if (Array.isArray(result) && typeof result[0] === "string" && result[0]) return result[0];
  throw new Error(`Flow ไม่คืน projectId — ${JSON.stringify(result).slice(0, 300)}`);
}

export async function createProject(title, signal) {
  return parseCreateProject(await rpc("jHPbke", buildCreateProject(title), { sourcePath: "/", signal }));
}

// ------------------------------------------------------------------ upload
export function buildUpload({ projectId, captcha, base64, mimeType, fileName }) {
  return [toolContext(projectId, captcha), base64, mimeType, 1, null, null, null, null, fileName, null, uuid(), uuid()];
}

export function parseUpload(result) {
  const mediaId = Array.isArray(result?.[0]) && typeof result[0][0] === "string" ? result[0][0] : "";
  if (!mediaId) throw new Error(`Flow ไม่คืน mediaId ของรูปที่อัปโหลด — ${JSON.stringify(result).slice(0, 300)}`);
  return mediaId;
}

function mimeOf(res, url) {
  const header = String(res.headers?.get?.("content-type") || "").split(";")[0].trim().toLowerCase();
  if (/^image\/(png|jpeg|webp)$/.test(header)) return header;
  if (header === "image/jpg") return "image/jpeg";
  if (/\.png(\?|$)/i.test(url)) return "image/png";
  if (/\.webp(\?|$)/i.test(url)) return "image/webp";
  return "image/jpeg";
}

export async function uploadImage(projectId, imageUrl, signal) {
  const res = await fetch(imageUrl, { signal });
  if (!res.ok) throw new Error(`โหลดรูปสินค้าไม่ได้ (HTTP ${res.status}): ${imageUrl}`);
  const base64 = Buffer.from(await res.arrayBuffer()).toString("base64");
  const mimeType = mimeOf(res, imageUrl);
  const captcha = await deps.mintCaptcha(CAPTCHA.UPLOAD, projectId, signal);
  const payload = buildUpload({ projectId, captcha, base64, mimeType, fileName: `product.${mimeType.split("/")[1].replace("jpeg", "jpg")}` });
  return parseUpload(await rpc("maseQ", payload, { sourcePath: projectPath(projectId), signal, timeoutMs: 180_000 }));
}

// ------------------------------------------------------------------ clips
export function buildClip1({ projectId, captcha, prompt, imageMediaIds, batchId = uuid() }) {
  return [
    [[[null, null, [[[prompt]]]], imageMediaIds.map((id) => [null, id]), CLIP1_MODEL, 1, null,
      [null, null, null, null, uuid(), uuid()]]],
    toolContext(projectId, captcha),
    [batchId, 2],
  ];
}

export function buildClip2({ projectId, captcha, prompt, clip1MediaId, batchId = uuid() }) {
  return [
    [[[null, clip1MediaId, ...CLIP2_SOURCE_RANGE], [null, null, [[[prompt]]]], CLIP2_MODEL, 1,
      [null, null, null, null, uuid(), uuid()]]],
    toolContext(projectId, captcha),
    [batchId, 2],
  ];
}

/** MZZa6b and jIps6 answer the same way: workflow in [2], media in [3]. */
export function parseSubmit(result) {
  const mediaId = typeof result?.[3]?.[0]?.[0] === "string" ? result[3][0][0] : "";
  const workflowId = typeof result?.[2]?.[0]?.[0] === "string"
    ? result[2][0][0]
    : (typeof result?.[3]?.[0]?.[2] === "string" ? result[3][0][2] : "");
  if (!mediaId) throw new Error(`Flow ไม่คืน media ของงานที่ส่ง — ${JSON.stringify(result).slice(0, 300)}`);
  return { mediaId, workflowId, creditsLeft: Number.isFinite(result?.[1]) ? result[1] : null };
}

export async function submitClip1({ projectId, prompt, imageMediaIds, signal }) {
  const captcha = await deps.mintCaptcha(CAPTCHA.VIDEO, projectId, signal);
  const result = await rpc("MZZa6b", buildClip1({ projectId, captcha, prompt, imageMediaIds }), {
    sourcePath: projectPath(projectId), signal, timeoutMs: 180_000,
  });
  return parseSubmit(result);
}

export async function submitClip2({ projectId, prompt, clip1MediaId, signal }) {
  const captcha = await deps.mintCaptcha(CAPTCHA.VIDEO, projectId, signal);
  const result = await rpc("jIps6", buildClip2({ projectId, captcha, prompt, clip1MediaId }), {
    sourcePath: projectPath(projectId), signal, timeoutMs: 180_000,
  });
  return parseSubmit(result);
}

// ------------------------------------------------------------------ poll + URL
export function parsePoll(result, mediaId) {
  const rows = Array.isArray(result?.[0]) && Array.isArray(result[0][0])
    ? result[0]
    : (Array.isArray(result?.[2]) ? result[2] : []);
  const row = rows.find((item) => Array.isArray(item) && item[0] === mediaId) || rows[0];
  const statusField = row?.[5]?.[8];
  const code = Array.isArray(statusField) ? Number(statusField[0]) : NaN;
  const message = Array.isArray(statusField) ? findString(statusField.slice(1), (s) => s.trim().length > 0) : "";
  if (code === VIDEO_STATUS_DONE) return { done: true, code };
  if (code === VIDEO_STATUS_NOT_FOUND && /media not found/i.test(message)) return { done: false, code };
  if (message) {
    const error = new Error(`Flow แจ้งว่างานล้มเหลว (code ${code}) — ${message}`);
    error.definitive = true;
    throw error;
  }
  return { done: false, code: Number.isFinite(code) ? code : null };
}

export async function pollVideo(projectId, mediaId, signal) {
  try {
    return parsePoll(await rpc("iFxMud", [[mediaId], null, null, [1]], { sourcePath: projectPath(projectId), signal }), mediaId);
  } catch (err) {
    if (err?.definitive || signal?.aborted) throw err;
    return parsePoll(await rpc("jwpduf", [null, null, [[mediaId]]], { sourcePath: projectPath(projectId), signal }), mediaId);
  }
}

const isVideoUrl = (s) => s.startsWith("https://flow-content.google/video/");

export async function videoUrl(projectId, mediaId, signal) {
  const detail = await rpc("as29s", [mediaId], { sourcePath: projectPath(projectId), signal });
  return findString(detail, isVideoUrl);
}

/** Poll until done, then return the signed clip URL. Never resubmits. */
export async function waitForVideo(projectId, mediaId, { signal, onTick, intervalMs = 5000, timeoutMs = 15 * 60_000 } = {}) {
  const deadline = Date.now() + timeoutMs;
  let ticks = 0;
  while (Date.now() < deadline) {
    await sleep(intervalMs, signal);
    ticks += 1;
    let state;
    try {
      state = await pollVideo(projectId, mediaId, signal);
    } catch (error) {
      if (error.definitive || signal?.aborted) throw error;
      onTick?.(ticks, `ตรวจสถานะไม่สำเร็จ (${error.message}) — รอต่อ`);
      continue;
    }
    if (state.done) {
      for (let i = 0; i < 6; i += 1) {
        const url = await videoUrl(projectId, mediaId, signal).catch(() => "");
        if (url) return url;
        await sleep(3000, signal);
      }
      throw new Error("วิดีโอเสร็จแล้วแต่ยังไม่ได้ลิงก์ดาวน์โหลด");
    }
    onTick?.(ticks);
  }
  const error = new Error("รอผลวิดีโอจาก Flow นานเกินกำหนด (งานถูกส่งแล้ว จะไม่ส่งซ้ำ — กดลองใหม่เพื่อรอต่อ)");
  error.accepted = true;
  throw error;
}

// ------------------------------------------------------------------ join
export function buildCreateScene(projectId, workflowIds) {
  return [`projects/${projectId}`, workflowIds, null, null, 1];
}

/** rqZuUc -> { sceneId, mediaIds } with the scene's media copies in clip order. */
export function parseCreateScene(result) {
  const sceneId = typeof result?.[0]?.[0] === "string" ? result[0][0] : "";
  const entries = Array.isArray(result?.[1]) ? result[1] : [];
  const copies = entries
    .map((entry) => ({ order: Number(entry?.[2]?.[0] ?? 0) || 0, mediaId: entry?.[0]?.[3]?.[4] }))
    .filter((item) => typeof item.mediaId === "string" && item.mediaId)
    .sort((a, b) => a.order - b.order)
    .map((item) => item.mediaId);
  if (!sceneId || !copies.length) throw new Error(`Flow ไม่คืน scene สำหรับต่อคลิป — ${JSON.stringify(result).slice(0, 300)}`);
  return { sceneId, mediaIds: copies };
}

export function buildConcat(mediaIds, seconds = CLIP_SECONDS) {
  return [mediaIds.filter(Boolean).map((id) => [id, null, [], [seconds]])];
}

export function parseConcatStatus(result) {
  if (!Array.isArray(result)) return { done: false };
  const code = Number(result[0]);
  const inline = findString(result, (s) => s.length > 1000 && /^[A-Za-z0-9+/=]+$/.test(s.slice(0, 200)));
  if (inline) return { done: true, base64: inline };
  if (code === 0 || code === 1 || code === 2 || !Number.isFinite(code)) return { done: false, code };
  throw new Error(`Flow ต่อคลิปไม่สำเร็จ (code ${code}) — ${JSON.stringify(result).slice(0, 300)}`);
}

/** "Add clip" both clips and return the joined MP4 bytes. */
export async function joinClips({ projectId, workflowIds, fallbackMediaIds, signal }) {
  let mediaIds = fallbackMediaIds;
  let sourcePath = projectPath(projectId);
  try {
    const scene = parseCreateScene(await rpc("rqZuUc", buildCreateScene(projectId, workflowIds), {
      sourcePath: `/project/${projectId}/edit/${workflowIds[0]}`, signal,
    }));
    mediaIds = scene.mediaIds;
    sourcePath = `/project/${projectId}/scene/${scene.sceneId}`;
  } catch (error) {
    if (signal?.aborted) throw error;
    // The original media ids also concatenate (proven in AI_Spite); keep going.
  }
  const start = await rpc("GjQLTd", buildConcat(mediaIds), { sourcePath, signal });
  const jobName = typeof start?.[1]?.[0]?.[0] === "string" ? start[1][0][0] : "";
  if (!jobName) throw new Error(`Flow ไม่คืนชื่องานต่อคลิป — ${JSON.stringify(start).slice(0, 300)}`);
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    await sleep(3000, signal);
    const state = parseConcatStatus(await rpc("IxdSwd", [[[jobName]]], { sourcePath, signal, timeoutMs: 300_000 }));
    if (state.done) return Buffer.from(state.base64, "base64");
  }
  throw new Error("รอผลการต่อคลิปนานเกินกำหนด");
}

// Google Flow RPC payloads and parsers for the 10+10 second review clip.
//
// Every shape here was read from Flow's own UI in
// "Flow 131169 Full Step.har" (2026-11-13), following the user's guide
// "Google_Flow_วิธีเจนคลิป_AI":
//   jHPbke  create project
//   maseQ   upload product image          (captcha UPLOAD_IMAGE)
//   MZZa6b  clip 1, abra_r2v_10s + image   (captcha VIDEO_GENERATION)
//   jIps6   clip 2, abra_edit from clip 1  (captcha VIDEO_GENERATION)
//   fZytfe  clip 2 for Veo: Extend inside an rqZuUc scene (AI_Spite extended2.har)
//   jwpduf  poll (6/4 -> 2 -> 3 = done; first-poll "Media not found." is transient)
//   as29s   media detail with the signed flow-content.google URL
//   rqZuUc  "Add clip": scene from both workflows -> media copies
//   GjQLTd  concatenate the copies, [seconds] per clip
//   IxdSwd  concat status -> [3,"","",3,"<base64 mp4>"]
// Payload builders and parsers are pure so they are unit tested; the transport
// (Chrome tab) is injected with configure().

const randomUUID = () => globalThis.crypto.randomUUID();

/** ArrayBuffer -> base64 without Node's Buffer (works in the extension). */
function bytesToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

export const CAPTCHA = { UPLOAD: "UPLOAD_IMAGE", IMAGE: "IMAGE_GENERATION", VIDEO: "VIDEO_GENERATION" };
export const IMAGE_MODEL = "BELUGA";
export const CLIP1_MODEL = "abra_r2v_10s";
export const CLIP2_MODEL = "abra_edit";
export const CLIP_SECONDS = 10;
// jIps6 source window on clip 1, as Flow's UI sent it: frames 0..240 (10s @ 24fps).
const FPS = 24;
const clip2SourceRange = (seconds = CLIP_SECONDS) => [0, Math.round(seconds * FPS)];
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
  return ["projects/*", [null, [String(title || "ShopFlowV1")]], [null, TOOL_CODE]];
}

export function parseCreateProject(result) {
  if (Array.isArray(result) && typeof result[0] === "string" && result[0]) return result[0];
  throw new Error(`Flow ไม่คืน projectId — ${JSON.stringify(result).slice(0, 300)}`);
}

export async function createProject(title, signal) {
  return parseCreateProject(await rpc("jHPbke", buildCreateProject(title), { sourcePath: "/", signal }));
}

export function buildDeleteProject(projectId) {
  return [`projects/${projectId}`];
}

export async function deleteProject(projectId, signal) {
  if (!projectId) return;
  await rpc("QI2zvc", buildDeleteProject(projectId), { sourcePath: "/", signal });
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
  const res = await fetch(imageUrl, { signal, credentials: "omit" });
  if (!res.ok) throw new Error(`โหลดรูปสินค้าไม่ได้ (HTTP ${res.status}): ${imageUrl}`);
  const base64 = bytesToBase64(await res.arrayBuffer());
  const mimeType = mimeOf(res, imageUrl);
  const captcha = await deps.mintCaptcha(CAPTCHA.UPLOAD, projectId, signal);
  const payload = buildUpload({ projectId, captcha, base64, mimeType, fileName: `product.${mimeType.split("/")[1].replace("jpeg", "jpg")}` });
  return parseUpload(await rpc("maseQ", payload, { sourcePath: projectPath(projectId), signal, timeoutMs: 180_000 }));
}

// ------------------------------------------------------------------ generate reviewer photo (ogiZ0b)
export function buildGenerateImage({
  projectId,
  captcha,
  prompt,
  referenceMediaId,
  seed = Math.floor(Math.random() * 2_147_483_647),
  batchId = uuid(),
}) {
  const ctx = toolContext(projectId, captcha);
  return [
    null,
    [
      [
        null,
        null,
        [[referenceMediaId, null, null, null, 1]],
        seed,
        2,
        IMAGE_MODEL,
        null,
        ctx,
        [[[prompt]]],
        null,
        null,
        null,
        uuid(),
        uuid(),
        4,
      ],
    ],
    1,
    ctx,
    [batchId],
  ];
}

export function parseGenerateImage(result) {
  const mediaId = typeof result?.[0]?.[0]?.[0] === "string" ? result[0][0][0] : "";
  if (!mediaId) throw new Error(`Flow ไม่คืน mediaId ของรูปที่เจน — ${JSON.stringify(result).slice(0, 300)}`);
  return mediaId;
}

export async function generateReviewImage({ projectId, prompt, referenceMediaId, signal }) {
  const captcha = await deps.mintCaptcha(CAPTCHA.IMAGE, projectId, signal);
  const result = await rpc("ogiZ0b", buildGenerateImage({ projectId, captcha, prompt, referenceMediaId }), {
    sourcePath: projectPath(projectId), signal, timeoutMs: 180_000,
  });
  return parseGenerateImage(result);
}

// ------------------------------------------------------------------ clips
export function buildClip1({ projectId, captcha, prompt, imageMediaIds, model = CLIP1_MODEL, batchId = uuid() }) {
  return [
    [[[null, null, [[[prompt]]]], imageMediaIds.map((id) => [null, id]), model, 1, null,
      [null, null, null, null, uuid(), uuid()]]],
    toolContext(projectId, captcha),
    [batchId, 2],
  ];
}

export function buildTextToVideo({ projectId, captcha, prompt, model = "veo_3_1_t2v_lite_low_priority", batchId = uuid() }) {
  return [
    [[[null, null, [[[prompt]]]], model, 1, null, [null, null, null, null, uuid(), uuid()]]],
    toolContext(projectId, captcha),
    [batchId, 1],
  ];
}

export function buildClip2({ projectId, captcha, prompt, clip1MediaId, seconds = CLIP_SECONDS, batchId = uuid() }) {
  return [
    [[[null, clip1MediaId, ...clip2SourceRange(seconds)], [null, null, [[[prompt]]]], CLIP2_MODEL, 1,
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

export async function submitClip1({ projectId, prompt, imageMediaIds, model, signal }) {
  const captcha = await deps.mintCaptcha(CAPTCHA.VIDEO, projectId, signal);
  const result = await rpc("MZZa6b", buildClip1({ projectId, captcha, prompt, imageMediaIds, model }), {
    sourcePath: projectPath(projectId), signal, timeoutMs: 180_000,
  });
  return parseSubmit(result);
}

export async function submitTextToVideo({ projectId, prompt, model, signal }) {
  const captcha = await deps.mintCaptcha(CAPTCHA.VIDEO, projectId, signal);
  const result = await rpc("YhhmEf", buildTextToVideo({ projectId, captcha, prompt, model }), {
    sourcePath: projectPath(projectId), signal, timeoutMs: 180_000,
  });
  return parseSubmit(result);
}

export async function submitClip2({ projectId, prompt, clip1MediaId, seconds, signal }) {
  const captcha = await deps.mintCaptcha(CAPTCHA.VIDEO, projectId, signal);
  const result = await rpc("jIps6", buildClip2({ projectId, captcha, prompt, clip1MediaId, seconds }), {
    sourcePath: projectPath(projectId), signal, timeoutMs: 180_000,
  });
  return parseSubmit(result);
}

// Veo: clip 2 = Flow's "Extend" on clip 1 inside a scene. Same shape as the
// fZytfe request AI_Spite sends (portrait 169x192, position 1 = first hop).
export function buildExtend({ projectId, captcha, prompt, sourceMediaId, sceneId, model, position = 1 }) {
  return [
    [[
      [null, sourceMediaId, 169, 192],
      [null, null, [[[prompt]]]],
      model,
      1,
      null,
      [sceneId, null, null, null, uuid(), uuid()],
    ]],
    toolContext(projectId, captcha),
    [uuid(), 1, null, [sceneId, position]],
  ];
}

export function parseExtend(result) {
  const head = result?.[3]?.[0];
  const record = Array.isArray(head?.[0]) ? head[0] : head;
  const mediaId = Array.isArray(record) && typeof record[0] === "string" ? record[0] : "";
  if (!mediaId) throw new Error(`Flow ไม่คืน media ของงาน Extend — ${JSON.stringify(result).slice(0, 300)}`);
  return {
    mediaId,
    workflowId: typeof record[2] === "string" ? record[2] : "",
    creditsLeft: Number.isFinite(result?.[1]) ? result[1] : null,
  };
}

/** rqZuUc for one or more workflows -> { sceneId, mediaIds } (scene copies). */
export async function createScene(projectId, workflowIds, signal) {
  return parseCreateScene(await rpc("rqZuUc", buildCreateScene(projectId, workflowIds), {
    sourcePath: `/project/${projectId}/edit/${workflowIds[0]}`, signal,
  }));
}

export async function submitExtend({ projectId, prompt, sourceMediaId, sceneId, model, signal }) {
  const captcha = await deps.mintCaptcha(CAPTCHA.VIDEO, projectId, signal);
  const result = await rpc("fZytfe", buildExtend({ projectId, captcha, prompt, sourceMediaId, sceneId, model }), {
    sourcePath: `/project/${projectId}/scene/${sceneId}`, signal, timeoutMs: 180_000,
  });
  return parseExtend(result);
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
  const inline = findString(result, (s) => s.length > 1000 && /^[A-Za-z0-9+/=\s]+$/.test(s.slice(0, 200)));
  if (inline) return { done: true, base64: inline.replace(/\s+/g, "") };
  const url = findString(result, (s) => /^https:\/\/[^\s]+/i.test(s));
  if (url) return { done: true, url };
  const mediaId = findString(result, (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s));
  if (mediaId) return { done: true, mediaId };
  if (code === 0 || code === 1 || code === 2 || code === 4 || !Number.isFinite(code)) return { done: false, code };
  throw new Error(`Flow ต่อคลิปไม่สำเร็จ (code ${code}) — ${JSON.stringify(result).slice(0, 300)}`);
}

async function fetchUrlAsBase64(url, signal) {
  const resp = await deps.fetchImpl(url, { signal });
  if (!resp.ok) throw new Error(`ดาวน์โหลดวิดีโอที่ต่อเสร็จไม่สำเร็จ (${resp.status})`);
  const buf = new Uint8Array(await resp.arrayBuffer());
  let bin = "";
  for (let i = 0; i < buf.length; i += 0x8000) {
    bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

/** "Add clip" both clips and return the joined MP4 as base64.
 *  `scene` ({sceneId, mediaIds}) skips rqZuUc when the clips already sit in one
 *  scene (the Veo Extend path). `seconds` is the length of each clip. */
export async function joinClips({ projectId, workflowIds, fallbackMediaIds, scene = null, seconds = CLIP_SECONDS, signal }) {
  let mediaIds = fallbackMediaIds;
  let sourcePath = projectPath(projectId);
  if (scene?.sceneId) {
    mediaIds = scene.mediaIds;
    sourcePath = `/project/${projectId}/scene/${scene.sceneId}`;
  } else {
    try {
      const created = await createScene(projectId, workflowIds, signal);
      mediaIds = created.mediaIds;
      sourcePath = `/project/${projectId}/scene/${created.sceneId}`;
    } catch (error) {
      if (signal?.aborted) throw error;
      // The original media ids also concatenate (proven in AI_Spite); keep going.
    }
  }
  const start = await rpc("GjQLTd", buildConcat(mediaIds, seconds), { sourcePath, signal });
  const jobName = typeof start?.[1]?.[0]?.[0] === "string" ? start[1][0][0] : "";
  if (!jobName) throw new Error(`Flow ไม่คืนชื่องานต่อคลิป — ${JSON.stringify(start).slice(0, 300)}`);
  const deadline = Date.now() + 10 * 60_000;
  while (Date.now() < deadline) {
    await sleep(3000, signal);
    const state = parseConcatStatus(await rpc("IxdSwd", [[[jobName]]], { sourcePath, signal, timeoutMs: 300_000 }));
    if (state.base64) return state.base64;
    if (state.url) return fetchUrlAsBase64(state.url, signal);
    if (state.mediaId) {
      const detail = await rpc("as29s", [state.mediaId], { sourcePath, signal });
      const resolvedUrl = findString(detail, (s) => /^https:\/\/[^\s]+/i.test(s));
      if (!resolvedUrl) throw new Error(`ไม่พบลิงก์วิดีโอของคลิปที่ต่อเสร็จ (${state.mediaId})`);
      return fetchUrlAsBase64(resolvedUrl, signal);
    }
  }
  throw new Error("รอผลการต่อคลิปนานเกินกำหนด");
}

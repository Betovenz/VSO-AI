// Meta AI 2-scene video generator following www.meta.ai.har:
//   1. Plan (upload image + plan prompt) -> wait for conversation reply via GraphQL (doc_id 6a651bfc7091a5b2710bcf719a873b36)
//   2. Scene 1 prompt in same chat -> wait for GenAIVideoPrimitive video.url
//   3. Scene 2 prompt in same chat -> wait for GenAIVideoPrimitive video.url
//   4. Merge Scene 1 + Scene 2 into one video Blob

const META_AI_URL = "https://www.meta.ai/";
const CONV_DOC_ID = "6a651bfc7091a5b2710bcf719a873b36";
const DOWNLOAD_DOC_ID = "23ae6cab58163b62a1f7786da7c05bf8";

export const DEFAULT_META_AI_PLAN_PROMPT =
  "วางแผนสร้างคลิป AI โฆษณาความยาว 20 วิ 2 ฉากต่อกัน ขนาดวิดีโอ 9:16 เสียงภาษาไทย ฉากแรกอย่าพึ่งมีป้ายขึ้น ให้ไปขึ้นท้ายฉาก 2\n" +
  "สินค้า : {{ลิงก์สินค้า}}\n" +
  "{{ชื่อสินค้า}}\n\n" +
  "วางแผนเฉยๆ อย่าพึ่งทำคลิป";

export const DEFAULT_META_AI_SCENE1_PROMPT =
  "สร้างวิดีโอฉาก 1 ตามแผนข้างบนได้เลย ขนาดวิดีโอ 9:16 เสียงพูดภาษาไทย ขอแบบสมเหตุสมผลกับสินค้าในรูป";

export const DEFAULT_META_AI_SCENE2_PROMPT =
  "สร้างวิดีโอฉาก 2 ต่อจากฉาก 1 ตามแผนข้างบนได้เลย สินค้าตัวเดิม ฉากเดิม ตัวละครเดิม ขนาดวิดีโอ 9:16 เสียงพูดภาษาไทย วิดีโอสถานการณ์ควรต่อจากฉากที่ 1 ส่วนท้ายคลิปขึ้นป้ายข้อความตามแผน";

export async function findMetaAiTab() {
  const tabs = await chrome.tabs.query({ url: "https://www.meta.ai/*" });
  return tabs[0] || null;
}

export async function findAllMetaAiTabs() {
  return chrome.tabs.query({ url: "https://www.meta.ai/*" });
}

let allocLock = Promise.resolve();
const createdMetaAiTabIds = new Set();

export async function closeCreatedMetaAiTabs() {
  const ids = [...createdMetaAiTabIds];
  createdMetaAiTabIds.clear();
  for (const id of ids) {
    await chrome.tabs.remove(id).catch(() => {});
  }
}

async function waitForTabReady(tabId, signal) {
  const waitDeadline = Date.now() + 20_000;
  while (Date.now() < waitDeadline) {
    if (signal?.aborted) throw new Error("ถูกยกเลิก");
    await new Promise((r) => setTimeout(r, 500));
    const cur = await chrome.tabs.get(tabId).catch(() => null);
    if (cur?.status === "complete") break;
  }
  await new Promise((r) => setTimeout(r, 1500));
}

export async function allocateMetaAiTab(busyTabIds = new Set(), { signal } = {}) {
  const run = allocLock.then(async () => {
    const tabs = await findAllMetaAiTabs();
    let tab = tabs.find((t) => t?.id && !busyTabIds.has(t.id));
    if (!tab) {
      tab = await chrome.tabs.create({ url: META_AI_URL, active: false });
      createdMetaAiTabIds.add(tab.id);
      busyTabIds.add(tab.id);
      await waitForTabReady(tab.id, signal);
      return tab;
    }
    busyTabIds.add(tab.id);
    if (/\/prompt\//i.test(tab.url || "")) {
      await chrome.tabs.update(tab.id, { url: META_AI_URL });
      await waitForTabReady(tab.id, signal);
    }
    return tab;
  });
  allocLock = run.catch(() => {});
  return run;
}

export async function openMetaAiTab() {
  const existing = await findMetaAiTab();
  if (existing) {
    await chrome.tabs.update(existing.id, { active: true });
    await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
    return existing;
  }
  return chrome.tabs.create({ url: META_AI_URL, active: true });
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

/**
 * Injected into https://www.meta.ai/ (world: "MAIN").
 * Executes one turn and polls GraphQL (doc_id 6a651bfc7091a5b2710bcf719a873b36) + DOM.
 */
async function runMetaAiTurn({ mode, imageB64, imageMime, prompt, convDocId, excludeUrls }) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  if (/\/login|checkpoint/i.test(location.href) || document.querySelector('input[type="password"]')) {
    return { ok: false, error: "กรุณาล็อกอิน https://www.meta.ai ใน Chrome ให้เรียบร้อยก่อน" };
  }

  if (mode === "plan" && /\/prompt\/[0-9a-f-]+/i.test(location.pathname)) {
    const newChatBtn = [...document.querySelectorAll('a, button, [role="button"]')].find((el) => {
      const txt = (el.getAttribute("aria-label") || el.innerText || "").trim();
      return /^(new chat|แชทใหม่|เริ่มแชทใหม่)$/i.test(txt) || el.getAttribute("href") === "/";
    });
    if (newChatBtn) {
      newChatBtn.click();
      await sleep(1000);
    }
  }

  const isVisible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    return r.width > 20 && r.height > 10;
  };
  const findComposer = () => [
    document.querySelector('div[role="textbox"][data-testid="composer-input"][contenteditable="true"]'),
    document.querySelector('[data-lexical-editor="true"][role="textbox"]'),
    document.querySelector('[role="textbox"][contenteditable="true"]'),
    ...[...document.querySelectorAll('div[contenteditable="true"]')],
  ].find(isVisible) || null;

  let composer = null;
  for (let i = 0; i < 16; i += 1) {
    composer = findComposer();
    if (composer) break;
    await sleep(350);
  }
  if (!composer) {
    return { ok: false, needFocus: true, error: "ไม่พบช่องพิมพ์ข้อความบนหน้า Meta AI" };
  }

  const seenUrls = new Set([
    ...(Array.isArray(excludeUrls) ? excludeUrls : []),
    ...[...document.querySelectorAll("video, video source")]
      .map((v) => v.src || v.getAttribute("src") || "")
      .filter((u) => /^https?:\/\//.test(u)),
  ]);

  async function fetchConvRaw() {
    const convMatch = /\/prompt\/([0-9a-f-]{16,})/i.exec(location.pathname);
    if (!convMatch) return { edges: [], raw: "" };
    try {
      const resp = await fetch("https://www.meta.ai/api/graphql", {
        method: "POST",
        credentials: "include",
        headers: {
          "Accept": "multipart/mixed, application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          doc_id: convDocId,
          variables: { conversationId: convMatch[1], count: 20 },
        }),
      });
      if (!resp.ok) return { edges: [], raw: "" };
      const raw = await resp.text();
      try {
        const json = JSON.parse(raw);
        return { edges: json?.data?.conversation?.messages?.edges || [], raw };
      } catch {
        for (const line of raw.split(/\r?\n/)) {
          if (!line.startsWith("{")) continue;
          try {
            const obj = JSON.parse(line);
            const edges = obj?.data?.conversation?.messages?.edges;
            if (Array.isArray(edges)) return { edges, raw };
          } catch { /* ignore */ }
        }
        return { edges: [], raw };
      }
    } catch {
      return { edges: [], raw: "" };
    }
  }

  const beforeConv = mode === "plan" ? { edges: [], raw: "" } : await fetchConvRaw();
  const beforeEdges = beforeConv.edges.length;
  const beforeVideoCount = document.querySelectorAll("video").length;
  const beforePromptHrefs = new Set(
    [...document.querySelectorAll('a[href^="/prompt/"]')].map((a) => a.getAttribute("href") || ""),
  );

  // Snapshot ALL existing video URLs (both DOM and all GraphQL URLs from previous turns)
  if (beforeConv.raw) {
    for (const m of beforeConv.raw.matchAll(/https?:(?:\\\/|\/)[^"\\]+\.mp4[^"\\]*/g)) {
      seenUrls.add(m[0].replace(/\\\//g, "/").replace(/\\u0026/g, "&"));
    }
  }
  function collectAllUrls(node) {
    if (!node || typeof node !== "object") return;
    if (node.__typename === "GenAIVideoPrimitive" && node.video?.url) {
      seenUrls.add(String(node.video.url));
    }
    const vals = Array.isArray(node) ? node : Object.values(node);
    for (const v of vals) collectAllUrls(v);
  }
  collectAllUrls(beforeConv.edges);

  // Helper to reliably insert prompt into Meta AI's Lexical editor (updates EditorState so composer-send-button enables)
  async function fillComposerText(text) {
    const cleanText = String(text || "").trim();
    composer.focus();
    await sleep(100);

    const existing = (composer.innerText || "").trim();
    const sendEl = document.querySelector('button[data-testid="composer-send-button"]');
    if (existing === cleanText && sendEl && !sendEl.disabled) return;

    // Clear existing content inside Lexical
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(composer);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    document.execCommand("delete", false, null);
    await sleep(60);

    // 1. Try Lexical paste (works even when tab is not active/focused)
    try {
      const dtText = new DataTransfer();
      dtText.setData("text/plain", cleanText);
      composer.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dtText }));
      await sleep(150);
    } catch { /* ignore */ }

    const sendAfterPaste = document.querySelector('button[data-testid="composer-send-button"]');
    if ((composer.innerText || "").trim() && sendAfterPaste && !sendAfterPaste.disabled) return;

    // 2. Fallback: execCommand insertText
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(composer);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    document.execCommand("insertText", false, cleanText);
    await sleep(180);

    const sendAfterExec = document.querySelector('button[data-testid="composer-send-button"]');
    if ((composer.innerText || "").trim() && sendAfterExec && !sendAfterExec.disabled) return;

    // 3. Fallback: beforeinput insertText
    composer.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, data: cleanText, inputType: "insertText" }));
    await sleep(180);
  }

  // Wait if Meta AI is still streaming a previous reply (blue Stop button visible)
  for (let i = 0; i < 20; i += 1) {
    const isStopping = [...document.querySelectorAll('button, [role="button"]')].some((b) => {
      const r = b.getBoundingClientRect();
      const lbl = (b.getAttribute("aria-label") || b.getAttribute("title") || b.innerText || "").trim();
      return r.width > 12 && r.height > 12 && /^(stop|หยุด|cancel)/i.test(lbl);
    });
    if (!isStopping) break;
    await sleep(1000);
  }

  // 1. Type prompt FIRST so image upload never triggers an empty-text send ("บอกฉันเกี่ยวกับรูปภาพนี้หน่อย")
  await fillComposerText(prompt);

  // 2. Attach product image on plan step, then verify prompt is still in composer
  if (mode === "plan" && imageB64) {
    const binStr = atob(imageB64);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i += 1) bytes[i] = binStr.charCodeAt(i);
    const ext = (imageMime || "").includes("png") ? "png" : "jpg";
    const file = new File([bytes], `product.${ext}`, { type: imageMime || "image/jpeg" });
    const dt = new DataTransfer();
    dt.items.add(file);

    let fileInput =
      document.querySelector('[data-testid="composer-add-attachment-button"]')?.parentElement?.querySelector('input[type="file"]') ||
      document.querySelector('input[type="file"][accept*="image" i]') ||
      document.querySelector('input[type="file"]');
    if (!fileInput) {
      const attachBtn = [...document.querySelectorAll('button, [role="button"]')].find((b) =>
        /attach|upload|image|photo|media|add|plus|รูป|แนบ|สื่อ|เพิ่ม/i.test(b.getAttribute("aria-label") || b.innerText || ""),
      );
      if (attachBtn) {
        attachBtn.click();
        await sleep(500);
        fileInput = document.querySelector('input[type="file"]');
      }
    }

    if (fileInput) {
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event("input", { bubbles: true }));
      fileInput.dispatchEvent(new Event("change", { bubbles: true }));
    } else {
      composer.focus();
      await sleep(100);
      composer.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dt }));
    }

    // Wait up to 2.2s for thumbnail preview instead of always sleeping 2.6s
    const upDeadline = Date.now() + 2200;
    await sleep(500);
    while (Date.now() < upDeadline) {
      const hasPreview = Boolean(document.querySelector('form img[src^="blob:"], form img[src^="data:"], [data-testid*="attachment" i] img'));
      if (hasPreview) {
        await sleep(300);
        break;
      }
      await sleep(250);
    }

    // Re-ensure prompt is present after image upload
    await fillComposerText(prompt);
  }

  const finalTyped = (composer.innerText || "").trim();
  if (!finalTyped) {
    return { ok: false, needFocus: true, error: "ไม่สามารถพิมพ์ Prompt ลงช่อง Meta AI ได้" };
  }
  await sleep(300);

  // 3. Submit via verified [data-testid="composer-send-button"]
  const findSendBtn = () => {
    const exact = document.querySelector('button[data-testid="composer-send-button"]');
    if (exact && !exact.disabled && exact.getAttribute("aria-disabled") !== "true") return exact;
    return [...document.querySelectorAll('button[aria-label="Send"], button[aria-label="ส่ง"]')].find(
      (b) => !b.disabled && b.getAttribute("aria-disabled") !== "true",
    ) || null;
  };

  let sendBtn = null;
  for (let i = 0; i < 12; i += 1) {
    sendBtn = findSendBtn();
    if (sendBtn) break;
    await sleep(150);
  }
  if (sendBtn) {
    sendBtn.click();
  } else {
    composer.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
  }

  // Verify composer cleared; if not, retry Enter / click once
  let cleared = false;
  for (let i = 0; i < 10; i += 1) {
    await sleep(250);
    const cur = (composer.innerText || "").trim();
    if (!cur) { cleared = true; break; }
  }
  if (!cleared) {
    composer.focus();
    composer.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
    await sleep(400);
    const retryBtn = findSendBtn();
    if (retryBtn) retryBtn.click();
    await sleep(500);
    const stillThere = (composer.innerText || "").trim();
    if (stillThere) {
      return { ok: false, error: "ส่งข้อความเข้า Meta AI ไม่สำเร็จ (ปุ่มส่งไม่ทำงาน)" };
    }
  }

  // 4a. If planning turn: wait up to 60s for Meta AI to finish replying, and ensure we're inside /prompt/<uuid>
  if (mode === "plan") {
    const planDeadline = Date.now() + 60_000;
    const baseDomLen = (document.querySelector("main")?.innerText || document.body.innerText || "").length;
    let lastDomLen = baseDomLen;
    let stableCount = 0;
    await sleep(1000);
    while (Date.now() < planDeadline) {
      // If still on home "/" and a new /prompt/... link appeared in sidebar, click it to enter the chat room
      if (!/\/prompt\/[0-9a-f-]+/i.test(location.pathname)) {
        const newLink = [...document.querySelectorAll('a[href^="/prompt/"]')].find(
          (a) => !beforePromptHrefs.has(a.getAttribute("href") || ""),
        );
        if (newLink) {
          newLink.click();
          await sleep(1000);
        }
      }

      const isStopping = [...document.querySelectorAll('button, [role="button"]')].some((b) => {
        const r = b.getBoundingClientRect();
        const lbl = (b.getAttribute("aria-label") || b.getAttribute("title") || b.innerText || "").trim();
        return r.width > 12 && r.height > 12 && /^(stop|หยุด|cancel)/i.test(lbl);
      });

      const curDomLen = (document.querySelector("main")?.innerText || document.body.innerText || "").length;
      if (!isStopping && /\/prompt\/[0-9a-f-]+/i.test(location.pathname) && curDomLen > baseDomLen + 40) {
        if (curDomLen === lastDomLen) {
          stableCount += 1;
          if (stableCount >= 2) return { ok: true };
        } else {
          stableCount = 0;
        }
      }
      lastDomLen = curDomLen;

      const { edges, raw } = await fetchConvRaw();
      if (!isStopping && (edges.some((e) => e?.node?.__typename === "AssistantMessage") || raw.includes('"AssistantMessage"'))) {
        return { ok: true };
      }
      await sleep(500);
    }
    if (!/\/prompt\/[0-9a-f-]+/i.test(location.pathname)) {
      const newLink = [...document.querySelectorAll('a[href^="/prompt/"]')].find(
        (a) => !beforePromptHrefs.has(a.getAttribute("href") || ""),
      );
      if (newLink) {
        newLink.click();
        await sleep(1200);
      }
    }
    if (!/\/prompt\/[0-9a-f-]+/i.test(location.pathname)) {
      return { ok: false, error: "ส่งข้อความวางแผนเข้า Meta AI ไม่สำเร็จ (ไม่พบห้องแชท /prompt/)" };
    }
    return { ok: true };
  }

  // 4b. If video turn: poll DOM <video> + GraphQL GenAIVideoPrimitive + getImagineDownloadUrl (from Download vdo.har)
  async function resolveDownloadUrl(mediaId, fallbackUrl) {
    if (mediaId) {
      try {
        const resp = await fetch("https://www.meta.ai/api/graphql", {
          method: "POST",
          credentials: "include",
          headers: {
            "Accept": "multipart/mixed, application/json",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            doc_id: "23ae6cab58163b62a1f7786da7c05bf8",
            variables: { input: { mediaId: String(mediaId) } },
          }),
        });
        if (resp.ok) {
          const json = await resp.json();
          const dlUrl = json?.data?.getImagineDownloadUrl?.url;
          if (dlUrl) return String(dlUrl);
        }
      } catch { /* fallback to primitive/dom url */ }
    }
    return fallbackUrl;
  }

  function findVideoInfoInObject(node) {
    if (!node) return null;
    if (typeof node === "object") {
      if (node.__typename === "GenAIVideoPrimitive" && node.video?.url) {
        const u = String(node.video.url);
        if (!seenUrls.has(u)) {
          return { url: u, mediaId: node.video?.id || node.mediaId || node.id || "" };
        }
      }
      const vals = Array.isArray(node) ? node : Object.values(node);
      for (let i = vals.length - 1; i >= 0; i -= 1) {
        const hit = findVideoInfoInObject(vals[i]);
        if (hit) return hit;
      }
    }
    return null;
  }

  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    await sleep(1500);

    // Only accept a NEW <video> element mounted after this turn started (or new URL not in seenUrls)
    const videoEls = [...document.querySelectorAll("video")];
    if (videoEls.length > beforeVideoCount) {
      for (let vi = beforeVideoCount; vi < videoEls.length; vi += 1) {
        const v = videoEls[vi];
        const u = v.src || v.getAttribute("src") || v.querySelector("source")?.src || "";
        if (/^https?:\/\//.test(u) && !seenUrls.has(u)) {
          return { ok: true, videoUrl: u };
        }
      }
    }

    const { edges } = await fetchConvRaw();
    // Strictly scan only NEW AssistantMessage edges added after beforeEdges (never re-scan old scenes)
    if (edges.length > beforeEdges) {
      for (let i = edges.length - 1; i >= beforeEdges; i -= 1) {
        if (edges[i]?.node?.__typename !== "AssistantMessage") continue;
        const hit = findVideoInfoInObject(edges[i]);
        if (hit) {
          const finalUrl = await resolveDownloadUrl(hit.mediaId, hit.url);
          return { ok: true, videoUrl: finalUrl, rawUrl: hit.url };
        }
      }
    }
  }

  return { ok: false, error: "รอวิดีโอจาก Meta AI นานเกิน 3 นาที" };
}

/**
 * Merge 2 (or more) video Blobs sequentially using an offscreen <canvas> + <video> + MediaRecorder.
 */
export async function mergeVideoBlobs(blobs) {
  if (!blobs.length) throw new Error("ไม่มีไฟล์วิดีโอสำหรับรวม");
  if (blobs.length === 1) return blobs[0];

  const mimeCandidates = [
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4;codecs=avc1",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  const mimeType = mimeCandidates.find((m) => typeof MediaRecorder !== "undefined" && MediaRecorder.isTypeSupported(m)) || "";

  const canvas = document.createElement("canvas");
  canvas.width = 720;
  canvas.height = 1280;
  const ctx = canvas.getContext("2d");

  const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  if (audioCtx.state === "suspended") await audioCtx.resume().catch(() => {});
  const dest = audioCtx.createMediaStreamDestination();
  const canvasStream = canvas.captureStream(30);
  const combined = new MediaStream([
    ...canvasStream.getVideoTracks(),
    ...dest.stream.getAudioTracks(),
  ]);

  const chunks = [];
  const recorder = mimeType
    ? new MediaRecorder(combined, { mimeType, videoBitsPerSecond: 4_000_000 })
    : new MediaRecorder(combined, { videoBitsPerSecond: 4_000_000 });
  recorder.ondataavailable = (e) => { if (e.data && e.data.size > 0) chunks.push(e.data); };

  const stopped = new Promise((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType || "video/mp4" }));
  });

  recorder.start(250);
  try {
    for (const blob of blobs) {
      const url = URL.createObjectURL(blob);
      const vid = document.createElement("video");
      vid.src = url;
      vid.playsInline = true;
      await new Promise((res, rej) => {
        vid.onloadedmetadata = () => res();
        vid.onerror = () => rej(new Error("โหลดวิดีโอเพื่อรวมไม่สำเร็จ"));
      });
      if (vid.videoWidth && vid.videoHeight && canvas.width !== vid.videoWidth) {
        canvas.width = vid.videoWidth;
        canvas.height = vid.videoHeight;
      }

      let srcNode = null;
      try {
        srcNode = audioCtx.createMediaElementSource(vid);
        srcNode.connect(dest);
      } catch { /* ignore */ }

      let rafId = 0;
      const draw = () => {
        if (!vid.paused && !vid.ended) {
          ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
          rafId = requestAnimationFrame(draw);
        }
      };
      try {
        await vid.play();
      } catch {
        vid.muted = true;
        await vid.play();
      }
      draw();
      await new Promise((res) => { vid.onended = res; });
      cancelAnimationFrame(rafId);
      ctx.drawImage(vid, 0, 0, canvas.width, canvas.height);
      if (srcNode) srcNode.disconnect();
      URL.revokeObjectURL(url);
    }
  } finally {
    recorder.stop();
    canvasStream.getTracks().forEach((t) => t.stop());
    dest.stream.getTracks().forEach((t) => t.stop());
    await audioCtx.close().catch(() => {});
  }
  return stopped;
}

/**
 * Generate a 2-scene Meta AI video (Plan -> Scene 1 -> Scene 2 -> Merge) on https://www.meta.ai.
 * Supports dedicated per-slot tab allocation and early tab release before merging.
 */
export async function generateMetaAiVideo({
  tabId,
  busyTabIds,
  imageUrl,
  planPrompt,
  scene1Prompt,
  scene2Prompt,
  onStep,
  onTabAllocated,
  onTabRelease,
  signal,
}) {
  let tab = tabId ? await chrome.tabs.get(tabId).catch(() => null) : null;
  if (!tab) {
    onStep?.("กำลังเปิด/เตรียมแท็บ Meta AI…", 0);
    tab = await allocateMetaAiTab(busyTabIds, { signal });
  } else if (/\/prompt\//i.test(tab.url || "")) {
    await chrome.tabs.update(tab.id, { url: META_AI_URL });
    await waitForTabReady(tab.id, signal);
  }
  onTabAllocated?.(tab.id);
  let released = false;
  const releaseOnce = () => {
    if (released) return;
    released = true;
    onTabRelease?.(tab.id);
  };

  try {
    let imageB64 = "";
    let imageMime = "image/jpeg";
    if (imageUrl) {
      onStep?.("กำลังเตรียมรูปสินค้า…", 0);
      const imgResp = await fetch(imageUrl, { signal, credentials: "omit" });
      if (imgResp.ok) {
        imageMime = imgResp.headers.get("content-type") || "image/jpeg";
        imageB64 = arrayBufferToBase64(await imgResp.arrayBuffer());
      }
    }

    async function execTurn(args) {
      if (signal?.aborted) throw new Error("ถูกยกเลิก");
      let res = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: "MAIN",
        func: runMetaAiTurn,
        args: [args],
      });
      let out = res?.[0]?.result || { ok: false, error: "ไม่ได้รับผลลัพธ์จากหน้า Meta AI" };
      if (!out.ok && out.needFocus) {
        const [prevTab] = await chrome.tabs.query({ active: true, windowId: tab.windowId }).catch(() => []);
        try {
          await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
          await new Promise((r) => setTimeout(r, 1200));
          if (signal?.aborted) throw new Error("ถูกยกเลิก");
          res = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: "MAIN",
            func: runMetaAiTurn,
            args: [args],
          });
          out = res?.[0]?.result || { ok: false, error: "ไม่ได้รับผลลัพธ์จากหน้า Meta AI" };
        } finally {
          if (prevTab && prevTab.id !== tab.id) {
            await chrome.tabs.update(prevTab.id, { active: true }).catch(() => {});
          }
        }
      }
      if (!out.ok) throw new Error(out.error || "Meta AI ทำงานไม่สำเร็จ");
      return out;
    }

    // Step 1: Plan with product image
    onStep?.("กำลังส่งรูปและวางแผน 2 ฉากให้ Meta AI…", 1);
    await execTurn({
      mode: "plan",
      imageB64,
      imageMime,
      prompt: planPrompt || DEFAULT_META_AI_PLAN_PROMPT,
      convDocId: CONV_DOC_ID,
      excludeUrls: [],
    });

    // Step 2: Scene 1
    onStep?.("กำลังสร้างวิดีโอฉาก 1 บน Meta AI…", 2);
    const out1 = await execTurn({
      mode: "video",
      imageB64: "",
      imageMime,
      prompt: scene1Prompt || DEFAULT_META_AI_SCENE1_PROMPT,
      convDocId: CONV_DOC_ID,
      excludeUrls: [],
    });
    if (!out1.videoUrl) throw new Error("ไม่พบลิงก์วิดีโอฉาก 1 จาก Meta AI");

    // Start downloading Scene 1 immediately while Scene 2 generates in parallel
    const b1Promise = fetch(out1.videoUrl, { signal }).then(async (r1) => {
      if (!r1.ok) throw new Error(`ดาวน์โหลดฉาก 1 ไม่สำเร็จ (${r1.status})`);
      return r1.blob();
    });

    // Step 3: Scene 2
    onStep?.("กำลังสร้างวิดีโอฉาก 2 ต่อจากฉาก 1…", 3);
    const out2 = await execTurn({
      mode: "video",
      imageB64: "",
      imageMime,
      prompt: scene2Prompt || DEFAULT_META_AI_SCENE2_PROMPT,
      convDocId: CONV_DOC_ID,
      excludeUrls: [out1.videoUrl, out1.rawUrl].filter(Boolean),
    });
    if (!out2.videoUrl) throw new Error("ไม่พบลิงก์วิดีโอฉาก 2 จาก Meta AI");

    // Release the Meta AI tab immediately so the next queued product can start while we merge
    releaseOnce();

    if (signal?.aborted) throw new Error("ถูกยกเลิก");
    onStep?.("กำลังดาวน์โหลดและรวมฉาก 1 + ฉาก 2…", 4);
    const [b1, b2] = await Promise.all([
      b1Promise,
      fetch(out2.videoUrl, { signal }).then(async (r2) => {
        if (!r2.ok) throw new Error(`ดาวน์โหลดฉาก 2 ไม่สำเร็จ (${r2.status})`);
        return r2.blob();
      }),
    ]);
    const videoBlob = await mergeVideoBlobs([b1, b2]);
    return { videoBlob, videoUrls: [out1.videoUrl, out2.videoUrl] };
  } catch (err) {
    // Auto-close extra/opened Meta AI tab when an error or abort occurs
    if (tab?.id) {
      const allTabs = await findAllMetaAiTabs().catch(() => []);
      if (createdMetaAiTabIds.has(tab.id) || allTabs.length > 1) {
        createdMetaAiTabIds.delete(tab.id);
        await chrome.tabs.remove(tab.id).catch(() => {});
      }
    }
    throw err;
  } finally {
    releaseOnce();
  }
}

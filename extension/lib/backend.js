// The app's "server", now living inside the extension app page. It keeps the
// same request shapes the UI used against the Node server (path + body), so
// the UI only swapped fetch() for call().

import * as store from "./store.js";
import * as runner from "./runner.js";
import * as shopee from "./shopee.js";
import { flowStatus, openFlow } from "./flow-tab.js";
import * as reelsFolder from "./reels-folder.js";
import * as gemini from "./gemini.js";
import * as facebookReels from "./facebook-reels.js";
import { pageLoads, assignBalanced, isAutoAssignable, pickClipsForPages } from "./page-assign.js";
import * as pageSync from "./page-sync.js";
import { getLicense } from "./license.js";

const listeners = new Set();
let flowTimer = null;
let reelsPublishInFlight = false;
let pendingCaptionDecision = null;
let useFallbackCaptionForSession = false;

function shopeeLinks(text) {
  const out = [];
  for (const raw of String(text || "").match(/https?:\/\/[^\s"'<>]+/g) || []) {
    let host = "";
    try { host = new URL(raw).hostname.toLowerCase(); } catch { continue; }
    if (!/(^|\.)shopee\.co\.th$|(^|\.)shp\.ee$/.test(host)) continue;
    if (!out.includes(raw)) out.push(raw);
  }
  return out;
}

export function snapshot() {
  return {
    settings: store.publicSettings(),
    jobs: store.jobs().map(({ product, prompts, ...rest }) => ({
      ...rest,
      product: product ? {
        title: product.title,
        image: product.image,
        imageCount: product.images?.length || (product.image ? 1 : 0),
        method: product.extraction_method,
        description: String(product.description || "").replace(/\s+/g, " ").slice(0, 220),
        highlights: (product.description_highlights || []).slice(0, 4),
      } : null,
    })),
    history: store.history(),
    log: store.logs().slice(-200),
    runner: runner.state(),
    version: chrome.runtime.getManifest().version,
  };
}

function emit() {
  const state = snapshot();
  for (const fn of listeners) fn("state", state);
}

function emitReelsProgress(info) {
  for (const fn of listeners) fn("reels-progress", info);
}

async function autoBackupSettings() {
  try {
    await reelsFolder.saveSettingsBackup(store.exportSettings());
  } catch {
    // Ignore when folder is not configured or not yet granted in this session.
  }
}

async function resolveFbPageName() {
  const s = store.settings();
  if (!s.fbPageId || !s.fbPageToken || s.fbPageName) return;
  try {
    const out = await facebookReels.testPageConnection({ pageId: s.fbPageId, pageToken: s.fbPageToken });
    if (out?.name && store.settings().fbPageId === s.fbPageId) {
      store.updateSettings({ fbPageName: out.name });
      await store.flushNow();
      void autoBackupSettings();
      emit();
    }
  } catch {
    // Ignore transient network/token errors during background name lookup.
  }
}

/** Subscribe to "state" and "flow" events. */
export function subscribe(fn) {
  listeners.add(fn);
  fn("state", snapshot());
  return () => listeners.delete(fn);
}

async function emitFlow() {
  const status = await flowStatus().catch((error) => ({ flowReady: false, detail: error.message }));
  for (const fn of listeners) fn("flow", status);
  return status;
}

/** Load stored data and start the background status checks. */
export async function start() {
  await store.init();
  const orphans = store.reconcileOrphans();
  store.log(`เปิด Flow2Face (extension v${chrome.runtime.getManifest().version})${orphans ? ` — พบงานค้าง ${orphans} งาน ตั้งเป็นไม่สำเร็จแล้ว` : ""}`);
  runner.setOnChange(emit);
  runner.setOnReelSaved(() => autoAssignIfOn());
  runner.setOnCaptionApiError(async ({ jobId, orderNumber, error }) => {
    if (useFallbackCaptionForSession) return "fallback";
    if (!pendingCaptionDecision) {
      let resolveFn;
      const promise = new Promise((resolve) => { resolveFn = resolve; });
      pendingCaptionDecision = { promise, resolve: resolveFn };
      for (const fn of listeners) fn("caption-api-error", { jobId, orderNumber, error });
    }
    return pendingCaptionDecision.promise;
  });
  // Clips scheduled on Facebook leave the folder once their time has passed.
  void finishDueReels();
  setInterval(() => void finishDueReels(), 60_000);
  for (const job of store.jobs()) {
    if (job.status === store.JOB.PENDING && !job.product?.image && !job.productError) runner.prefetchProduct(job.id);
  }
  void emitFlow();
  void resolveFbPageName();
  store.setOnFbPagesChange(schedulePagesPush);
  void syncPages();
  setInterval(() => void syncPages(), 5 * 60_000);
  globalThis.document?.addEventListener?.("visibilitychange", () => {
    if (globalThis.document.visibilityState === "visible") void syncPages();
  });
  flowTimer = setInterval(emitFlow, 5000);
  emit();
}

// ------------------------------------------------------------------ pages on the server
// The Facebook pages follow the login serial (lib/page-sync.js): pulled when the
// app opens and every few minutes, pushed shortly after any change here.
let pagesPushTimer = null;
let pagesSyncing = false;
let lastSyncWarning = "";

function warnSyncOnce(message) {
  if (message === lastSyncWarning) return;
  lastSyncWarning = message;
  store.log(`ซิงก์เพจกับเซิร์ฟเวอร์ไม่สำเร็จ — ${message}`, "warn");
}

async function currentSerial() {
  const lic = await getLicense().catch(() => null);
  return lic?.serial || "";
}

function schedulePagesPush() {
  clearTimeout(pagesPushTimer);
  pagesPushTimer = setTimeout(() => void uploadPages(), 1500);
}

async function uploadPages() {
  const serial = await currentSerial();
  if (!serial) return false;
  const pages = store.settings().fbPages || [];
  try {
    await pageSync.pushPages(serial, pages);
    // Still the same list? Then it is fully uploaded.
    if (pageSync.samePages(store.settings().fbPages, pages)) store.updateSettings({ fbPagesOwner: serial, fbPagesDirty: false });
    await store.flushNow();
    lastSyncWarning = "";
    return true;
  } catch (error) {
    warnSyncOnce(error.message);
    return false;
  }
}

/** Bring the local page list in line with the server copy for this serial. */
export async function syncPages() {
  if (pagesSyncing) return;
  pagesSyncing = true;
  try {
    const serial = await currentSerial();
    if (!serial) return;
    const s = store.settings();
    const local = s.fbPages || [];
    const owner = s.fbPagesOwner || "";
    const mine = !owner || owner === serial;
    // Changes made here that never reached the server win.
    if (mine && s.fbPagesDirty && owner) { await uploadPages(); return; }
    // Switched serial with changes not uploaded yet: save them under the old serial first.
    if (!mine && s.fbPagesDirty) await pageSync.pushPages(owner, local).catch(() => {});

    let remote;
    try {
      remote = await pageSync.pullPages(serial);
    } catch (error) {
      warnSyncOnce(error.message);
      return;
    }
    lastSyncWarning = "";

    if (remote) {
      let pages = remote.pages;
      // First sync of an older install: keep local pages the server does not have.
      if (!owner) pages = [...pages, ...local.filter((p) => !pages.some((r) => r.id === p.id))];
      const changed = !pageSync.samePages(local, pages);
      if (changed) {
        store.updateSettings({ fbPages: pages, fbPagesOwner: serial, fbPagesDirty: false });
        store.log(`โหลดเพจ Facebook ของโค้ดนี้จากเซิร์ฟเวอร์แล้ว (${pages.length} เพจ)`);
      } else if (owner !== serial || s.fbPagesDirty) {
        store.updateSettings({ fbPagesOwner: serial, fbPagesDirty: false });
      }
      await store.flushNow();
      if (!pageSync.samePages(remote.pages, pages)) await uploadPages();
      if (changed) emit();
      return;
    }
    if (mine) {
      // Nothing on the server yet: this computer's pages become this serial's pages.
      if (local.length) await uploadPages();
      else { store.updateSettings({ fbPagesOwner: serial, fbPagesDirty: false }); await store.flushNow(); }
      return;
    }
    // Logged in with another serial that has no pages: the old serial's pages
    // stay on the server under that serial, not here.
    store.updateSettings({ fbPages: [], fbPagesOwner: serial, fbPagesDirty: false });
    await store.flushNow();
    store.log("โค้ดนี้ยังไม่มีเพจ Facebook — เพจของโค้ดเดิมยังเก็บไว้ที่เซิร์ฟเวอร์ภายใต้โค้ดเดิม");
    emit();
  } finally {
    pagesSyncing = false;
  }
}

/** The old HTTP API, answered locally. */
export async function call(path, body = {}) {
  switch (path) {
    case "/api/jobs": {
      const links = shopeeLinks(body.text);
      if (!links.length) throw new Error("ไม่พบลิงก์ Shopee (shopee.co.th / s.shopee.co.th / shp.ee)");
      const rawTarget = String(body.targetPageId || "").trim();
      const activePages = store.activeFbPages();
      let picks = [];
      if (rawTarget === "__balanced__" && activePages.length) {
        picks = assignBalanced(links.length, activePages, pageLoads(store.jobs().map((j) => ({ fbPageId: j.targetPageId })), activePages));
      }
      const created = links.map((link, idx) => {
        let page = null;
        if (rawTarget === "__balanced__" && picks.length) page = picks[idx];
        else if (rawTarget && rawTarget !== "__balanced__") page = store.findFbPage(rawTarget);
        return store.addJob({
          url: link,
          orderNumber: store.nextOrderNumber(),
          title: link,
          targetPageId: page?.id || "",
          targetPageName: page?.name || page?.id || "",
        });
      });
      store.log(`เพิ่ม ${created.length} ลิงก์เข้าคิว (รอกดเริ่ม) — กำลังดึงข้อมูลสินค้า`);
      for (const job of created) runner.prefetchProduct(job.id);
      emit();
      return { added: created.length, ids: created.map((job) => job.id) };
    }
    case "/api/jobs/delete":
      store.removeJobs(Array.isArray(body.ids) ? body.ids : []);
      emit();
      return { ok: true };
    case "/api/jobs/cancel":
      return { ok: runner.cancelJob(String(body.id || "")) };
    case "/api/jobs/start":
      return { ok: runner.startJob(String(body.id || "")) };
    case "/api/jobs/retry":
      return { ok: runner.retryJob(String(body.id || "")) };
    case "/api/jobs/retry-failed":
      return { count: runner.retryFailed() };
    case "/api/queue/start": {
      const count = runner.startAll();
      emit();
      return { count };
    }
    case "/api/queue/stop":
      runner.stopQueue();
      return { ok: true };
    case "/api/caption/api-decision": {
      const useFallback = Boolean(body?.useFallback);
      if (useFallback) useFallbackCaptionForSession = true;
      const cur = pendingCaptionDecision;
      pendingCaptionDecision = null;
      if (cur?.resolve) cur.resolve(useFallback ? "fallback" : "cancel");
      return { ok: true, useFallback };
    }
    case "/api/settings":
      store.updateSettings(body);
      await store.flushNow();
      if (body.captionProvider !== undefined || body.geminiApiKey !== undefined || body.openaiApiKey !== undefined || body.openrouterApiKey !== undefined) {
        useFallbackCaptionForSession = false;
      }
      if (body.concurrency !== undefined) runner.startQueue();
      if (body.fbPageId !== undefined || body.fbPageToken !== undefined) void resolveFbPageName();
      void autoBackupSettings();
      emit();
      return store.publicSettings();
    case "/api/history/clear": {
      const cleared = store.clearHistory();
      await store.flushNow();
      store.log(`ล้างประวัติ ${cleared} ออเดอร์`);
      emit();
      return { cleared };
    }
    case "/api/log/clear":
      store.clearLog();
      emit();
      return { ok: true };
    case "/api/flow/status":
      return emitFlow();
    case "/api/flow/open":
      await openFlow();
      return emitFlow();
    case "/api/import": {
      const out = store.importFile(body.text);
      await store.flushNow();
      store.log(out.settingsOnly ? "โหลดการตั้งค่าจากไฟล์ .json แล้ว" : `นำเข้าข้อมูลจากเวอร์ชันเดิม: ${out.added} งาน`);
      emit();
      return out;
    }
    case "/api/settings/export": {
      // Settings are already kept in chrome.storage; this writes the same
      // values to Downloads/ShopFlowV1/ShopFlowV1-settings.json to keep or move.
      const blob = new Blob([JSON.stringify(store.exportSettings(), null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      try {
        const id = await chrome.downloads.download({
          url, filename: "ShopFlowV1/ShopFlowV1-settings.json", conflictAction: "overwrite", saveAs: false,
        });
        return { downloadId: id, file: "Downloads/ShopFlowV1/ShopFlowV1-settings.json" };
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      }
    }
    case "/api/settings/restore-from-folder": {
      const text = await reelsFolder.readSettingsBackup({ requestPermission: true });
      const out = store.importFile(text);
      await store.flushNow();
      store.log("กู้คืนการตั้งค่าจาก ShopFlowV1-settings.json ในโฟลเดอร์แล้ว");
      emit();
      return out;
    }
    case "/api/files/open":
      chrome.downloads.open(Number(body.downloadId));
      return { ok: true };
    case "/api/files/show":
      chrome.downloads.show(Number(body.downloadId));
      return { ok: true };
    case "/api/reels/folder":
      return reelsFolder.getFolderStatus();
    case "/api/reels/pick-folder": {
      const status = await reelsFolder.pickFolder();
      if (status.cancelled) return status;
      await autoBackupSettings();
      store.log(`ตั้งค่าโฟลเดอร์รอโพสต์แล้ว: ${status.name}`);
      emit();
      return status;
    }
    case "/api/reels/list": {
      if (body.requestPermission) {
        await reelsFolder.ensurePermission({ request: true });
        await autoBackupSettings();
        await syncUnindexedMp4s();
      } else if (body.sync) {
        // automatic rescan (opening รอโพสต์): no folder / no permission yet is not an error here
        await syncUnindexedMp4s().catch(() => 0);
      }
      await finishDueReels();
      return reelsFolder.listReels({ requestPermission: false });
    }
    case "/api/reels/sync": {
      const added = await syncUnindexedMp4s();
      const out = await reelsFolder.listReels({ requestPermission: false });
      return { ...out, added };
    }
    case "/api/reels/update-caption":
      return reelsFolder.updateReelJson(String(body.jsonFile || ""), {
        caption: String(body.caption || ""),
      });
    case "/api/reels/regen-caption": {
      const s = store.settings();
      const { items } = await reelsFolder.listReels({ requestPermission: false });
      const target = items.find((it) => it.jsonFile === body.jsonFile);
      if (!target) throw new Error("ไม่พบไฟล์ข้อมูลวิดีโอ");
      const res = await gemini.generateCaption({
        ...gemini.captionAiOptions(s),
        promptTemplate: store.resolvedCaptionPrompt(),
        product: target.product || { title: target.productTitle },
        url: target.shopeeUrl || "",
      });
      return reelsFolder.updateReelJson(target.jsonFile, {
        caption: res.caption,
        captionSource: res.source,
      });
    }
    case "/api/caption/test": {
      // Try a provider/key/model from the settings form before saving it.
      const opts = gemini.captionAiOptions({ ...store.settings(), ...body });
      if (!opts.apiKey.trim()) throw new Error("ยังไม่ได้ใส่ API Key");
      const res = await gemini.generateCaption({
        ...opts,
        promptTemplate: String(body.captionPrompt || "").trim() || store.resolvedCaptionPrompt(),
        product: {
          title: "พัดลมพกพา USB ปรับได้ 3 ระดับ",
          price: 199,
          price_before_discount: 290,
          description_highlights: ["ชาร์จ USB", "ลมแรง 3 ระดับ", "พับเก็บได้"],
        },
        url: "https://shopee.co.th/",
      });
      return { caption: res.caption, source: res.source, model: opts.model };
    }
    case "/api/reels/delete":
      await reelsFolder.deleteReelFiles(String(body.jsonFile || ""), String(body.videoFile || ""), String(body.imageFile || ""));
      return { ok: true };
    case "/api/reels/delete-many": {
      const list = Array.isArray(body.items) ? body.items : [];
      for (const it of list) {
        await reelsFolder.deleteReelFiles(String(it?.jsonFile || ""), String(it?.videoFile || ""), String(it?.imageFile || ""));
      }
      return { deleted: list.length };
    }
    case "/api/reels/clear-trash": {
      const removed = await reelsFolder.clearTrash();
      store.log(`เคลียร์แคชถังขยะแล้ว (${removed} คลิป)`);
      return { removed };
    }
    case "/api/fb-pages/add": {
      const pageId = String(body.pageId || "").trim();
      const pageToken = String(body.pageToken || "").trim();
      if (!pageId || !pageToken) throw new Error("กรุณากรอก Facebook Page ID และ Page Access Token");
      const info = await facebookReels.testPageConnection({ pageId, pageToken });
      const current = [...(store.settings().fbPages || [])];
      const idx = current.findIndex((p) => p.id === info.id);
      const entry = { id: info.id, token: info.pageToken || pageToken, name: info.name || info.id, tokenUpdatedAt: Date.now() };
      if (info.exchanged) store.log(`${entry.name}: token ที่ใส่เป็น User token — แปลงเป็น Page Access Token ของเพจให้อัตโนมัติแล้ว`);
      if (idx >= 0) current[idx] = entry;
      else current.push(entry);
      store.updateSettings({ fbPages: current });
      await store.flushNow();
      void autoBackupSettings();
      store.log(`เพิ่ม/อัปเดตเพจ Facebook แล้ว: ${entry.name} (${entry.id})`);
      emit();
      return { page: entry, settings: store.publicSettings() };
    }
    case "/api/fb-pages/set-enabled": {
      const pageId = String(body.pageId || "").trim();
      const enabled = Boolean(body.enabled);
      const current = (store.settings().fbPages || []).map((p) => (p.id === pageId ? { ...p, disabled: !enabled } : p));
      if (!current.some((p) => p.id === pageId)) throw new Error("ไม่พบเพจนี้");
      store.updateSettings({ fbPages: current });
      await store.flushNow();
      void autoBackupSettings();
      const page = current.find((p) => p.id === pageId);
      store.log(`${enabled ? "เปิดใช้งาน" : "ปิดใช้งานชั่วคราว"}เพจ ${page.name || page.id}`);
      emit();
      return { settings: store.publicSettings() };
    }
    case "/api/reels/auto-assign": {
      const enabled = Boolean(body.enabled);
      store.updateSettings({ autoAssignPages: enabled });
      await store.flushNow();
      let assigned = 0;
      if (enabled) assigned = await autoAssignLibrary();
      store.log(enabled ? `เปิดส่งเข้าเพจอัตโนมัติ${assigned ? ` — ส่งคลิปในคลัง ${assigned} คลิปเข้าเพจแล้ว` : ""}` : "ปิดส่งเข้าเพจอัตโนมัติ");
      emit();
      return { enabled, assigned, settings: store.publicSettings() };
    }
    case "/api/fb-pages/delete": {
      const pageId = String(body.pageId || "").trim();
      const current = (store.settings().fbPages || []).filter((p) => p.id !== pageId);
      store.updateSettings({ fbPages: current });
      await store.flushNow();
      void autoBackupSettings();
      store.log(`ลบเพจ Facebook ออกจากรายการแล้ว (${pageId})`);
      emit();
      return { settings: store.publicSettings() };
    }
    case "/api/reels/upload": {
      const files = Array.isArray(body.files) ? body.files : [];
      if (!files.length) throw new Error("กรุณาเลือกไฟล์วิดีโออย่างน้อย 1 ไฟล์");
      const dir = await reelsFolder.ensurePermission({ request: true });
      if (!dir) throw new Error("กรุณาเลือกและอนุญาตเข้าถึงโฟลเดอร์เก็บคลิปก่อน");

      const created = [];
      for (let i = 0; i < files.length; i += 1) {
        const file = files[i];
        const baseName = String(file.name || `upload_${Date.now()}_${i + 1}`).replace(/\.[^.]+$/, "").trim() || `upload_${i + 1}`;
        const saved = await reelsFolder.saveVideoAndJson({
          baseName,
          videoBlob: file,
          meta: {
            id: `up_${Date.now()}_${i}`,
            orderNumber: "",
            source: "uploaded",
            fbPageId: "",
            fbPageName: "",
            shopeeUrl: "",
            productTitle: baseName,
            imageFile: "",
            productImageUrl: "",
            product: { title: baseName },
            caption: "",
            captionSource: "",
            status: "ready",
            scheduledAt: null,
            postedAt: null,
            fbVideoId: null,
            error: "",
            createdAt: Date.now(),
          },
        });
        if (saved) created.push(saved);
      }
      store.log(`อัปโหลดวิดีโอเข้าหน้ารอโพสต์แล้ว ${created.length} คลิป`);
      emit();
      return { added: created.length, items: created };
    }
    case "/api/reels/set-shopee-link": {
      const jsonFile = String(body.jsonFile || "");
      const url = String(body.shopeeUrl || "").trim();
      if (!jsonFile) throw new Error("ไม่พบไฟล์ข้อมูลวิดีโอ");
      if (!url) throw new Error("กรุณาวางลิงก์สินค้า Shopee");
      const { items } = await reelsFolder.listReels({ requestPermission: false });
      const target = items.find((it) => it.jsonFile === jsonFile);
      if (!target) throw new Error("ไม่พบไฟล์ข้อมูลวิดีโอ");

      const product = await shopee.fetchShopeeProductInfo(url);
      const baseName = String(target.videoFile || jsonFile).replace(/\.[^.]+$/, "");
      const imageFile = product.image ? await reelsFolder.saveTempPic(baseName, product.image) : (target.imageFile || "");
      const s = store.settings();
      let caption = "";
      let captionSource = "fallback";
      try {
        const res = await gemini.generateCaption({
          ...gemini.captionAiOptions(s),
          promptTemplate: store.resolvedCaptionPrompt(),
          product,
          url,
        });
        caption = res.caption;
        captionSource = res.source;
      } catch {
        caption = gemini.buildFallbackCaption(product, url);
      }
      return reelsFolder.updateReelJson(jsonFile, {
        shopeeUrl: url,
        productTitle: product.title || target.productTitle,
        imageFile,
        productImageUrl: product.image || target.productImageUrl || "",
        product,
        caption,
        captionSource,
      });
    }
    case "/api/reels/assign-pages": {
      const jsonFiles = Array.isArray(body.jsonFiles) ? body.jsonFiles.filter(Boolean) : [];
      if (!jsonFiles.length) throw new Error("กรุณาเลือกคลิปอย่างน้อย 1 คลิป");
      const mode = body.mode === "balanced" ? "balanced" : "single";
      const pages = store.activeFbPages();
      if (mode === "balanced" && !pages.length) throw new Error("ยังไม่มีเพจที่เปิดใช้งาน — เพิ่มหรือเปิดเพจที่หน้าตั้งค่าเพจ");
      let single = null;
      if (mode === "single" && body.pageId) {
        single = store.findFbPage(body.pageId);
        if (!single) throw new Error("ไม่พบเพจนี้");
        if (single.disabled) throw new Error(`เพจ ${single.name || single.id} ปิดใช้งานอยู่`);
      }
      let picks = [];
      if (mode === "balanced") {
        const { items } = await reelsFolder.listReels({ requestPermission: false });
        const chosen = new Set(jsonFiles);
        picks = assignBalanced(jsonFiles.length, pages, pageLoads(items.filter((it) => !chosen.has(it.jsonFile)), pages));
      }
      for (let i = 0; i < jsonFiles.length; i += 1) {
        const page = mode === "balanced" ? picks[i] : single;
        await reelsFolder.updateReelJson(jsonFiles[i], {
          fbPageId: page?.id || "",
          fbPageName: page?.name || page?.id || "",
        });
      }
      return { updated: jsonFiles.length };
    }
    case "/api/reels/regen-many": {
      const jsonFiles = Array.isArray(body.jsonFiles) ? body.jsonFiles.filter(Boolean) : [];
      if (!jsonFiles.length) throw new Error("กรุณาเลือกคลิปอย่างน้อย 1 คลิป");
      const s = store.settings();
      const { items } = await reelsFolder.listReels({ requestPermission: false });
      let ok = 0;
      let failed = 0;
      for (const jf of jsonFiles) {
        const target = items.find((it) => it.jsonFile === jf);
        if (!target) { failed += 1; continue; }
        try {
          const res = await gemini.generateCaption({
            ...gemini.captionAiOptions(s),
            promptTemplate: store.resolvedCaptionPrompt(),
            product: target.product || { title: target.productTitle },
            url: target.shopeeUrl || "",
          });
          await reelsFolder.updateReelJson(jf, { caption: res.caption, captionSource: res.source });
          ok += 1;
        } catch {
          failed += 1;
        }
      }
      return { ok, failed };
    }
    case "/api/reels/test-fb": {
      const s = store.settings();
      const pageId = body.fbPageId !== undefined ? body.fbPageId : s.fbPageId;
      const pageToken = body.fbPageToken !== undefined ? body.fbPageToken : s.fbPageToken;
      const out = await facebookReels.testPageConnection({ pageId, pageToken });
      if (out?.name && (!s.fbPageId || s.fbPageId === String(pageId || "").trim())) {
        store.updateSettings({ fbPageName: out.name });
        await store.flushNow();
        void autoBackupSettings();
        emit();
      }
      return { id: out.id, name: out.name };
    }
    case "/api/reels/publish": {
      const jsonFiles = Array.isArray(body.jsonFiles) ? body.jsonFiles.filter(Boolean) : [];
      if (!jsonFiles.length) throw new Error("กรุณาเลือกวิดีโออย่างน้อย 1 คลิป");
      return publishReels({ ...body, jsonFiles });
    }
    case "/api/reels/publish-pages": {
      // Pick pages → the oldest ready clips of each page, all pages start together.
      const pageIds = Array.isArray(body.pageIds) ? body.pageIds.filter(Boolean) : [];
      if (!pageIds.length) throw new Error("กรุณาเลือกเพจอย่างน้อย 1 เพจ");
      const { items } = await reelsFolder.listReels({ requestPermission: false });
      const clips = pickClipsForPages(items, pageIds, body.perPage);
      if (!clips.length) throw new Error("เพจที่เลือกยังไม่มีคลิปพร้อมโพสต์");
      return publishReels({ ...body, jsonFiles: clips.map((it) => it.jsonFile) });
    }
    default:
      throw new Error(`ไม่รู้จักคำสั่ง ${path}`);
  }
}

/** Send every captioned create-page clip in the library to the least-loaded enabled page. */
async function autoAssignLibrary() {
  const pages = store.activeFbPages();
  if (!pages.length) return 0;
  const { items } = await reelsFolder.listReels({ requestPermission: false });
  const todo = items.filter(isAutoAssignable);
  if (!todo.length) return 0;
  const picks = assignBalanced(todo.length, pages, pageLoads(items, pages));
  for (let i = 0; i < todo.length; i += 1) {
    await reelsFolder.updateReelJson(todo[i].jsonFile, { fbPageId: picks[i].id, fbPageName: picks[i].name || picks[i].id });
  }
  return todo.length;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Post clips. Each page gets its own queue and the queues run side by side, so
 * several pages post at the same time. Inside one page clips are at least
 * 1 minute apart (Facebook limits a page to fewer than 10 posts in 5 minutes).
 */
async function publishReels(body) {
  if (reelsPublishInFlight) throw new Error("กำลังมีคิวโพสต์ Reels ทำงานอยู่ กรุณารอให้เสร็จก่อน");
  const jsonFiles = body.jsonFiles;
  const s = store.settings();
  const mode = body.mode === "schedule" ? "schedule" : "now";
  const intervalMin = Math.max(1, Math.min(1440, Math.round(Number(body.intervalMinutes ?? s.fbIntervalMinutes)) || 1));
  const intervalMs = intervalMin * 60_000;
  const startAtMs = mode === "schedule" ? Number(body.startAtMs || 0) : Date.now();
  if (mode === "schedule" && startAtMs < Date.now() + 11 * 60_000) {
    throw new Error("การตั้งเวลาโพสต์ล่วงหน้าของ Facebook ต้องห่างจากเวลาปัจจุบันอย่างน้อย 11 นาที");
  }

  const { items } = await reelsFolder.listReels({ requestPermission: false });
  const fallbackPageId = String(body.fallbackPageId || "").trim();
  const results = [];
  const queues = new Map(); // pageId -> [{ jf, reel, page, idxInPage, offsetMs, targetTimeMs }]
  for (const jf of jsonFiles) {
    const reel = items.find((it) => it.jsonFile === jf);
    if (!reel) { results.push({ jsonFile: jf, ok: false, error: "ไม่พบไฟล์ข้อมูล" }); continue; }
    const page = store.findFbPage(reel.fbPageId || fallbackPageId);
    const error = !page ? "คลิปนี้ยังไม่ได้ส่งเข้าเพจ (อยู่ในคลังวิดีโอ)"
      : page.disabled ? `เพจ ${page.name || page.id} ปิดใช้งานอยู่` : "";
    if (error) {
      await reelsFolder.updateReelJson(jf, { status: "failed", error }).catch(() => {});
      results.push({ jsonFile: jf, ok: false, error });
      continue;
    }
    const q = queues.get(page.id) || [];
    const offsetMs = q.length * intervalMs;
    q.push({ jf, reel, page, idxInPage: q.length, offsetMs, targetTimeMs: startAtMs + offsetMs });
    queues.set(page.id, q);
  }
  for (const [, q] of queues) {
    if (q.length > 10) throw new Error(`โพสต์ได้สูงสุด 10 คลิปต่อเพจต่อครั้ง (${q[0].page.name || q[0].page.id} มี ${q.length} คลิป)`);
  }

  const total = [...queues.values()].reduce((n, q) => n + q.length, 0);
  let done = 0;
  const waits = new Map(); // pageId -> { at, title } of the clip that page waits for
  const progress = (title) => {
    const next = [...waits.values()].sort((a, b) => a.at - b.at)[0];
    emitReelsProgress({
      active: true,
      index: Math.min(total, done + 1),
      total,
      title: next && !title ? next.title : title,
      nextAt: next && !title ? next.at : null,
    });
  };

  const runPage = async (q) => {
    for (const entry of q) {
      const { jf, reel, page } = entry;
      const label = `${reel.productTitle || jf} (${page.name || page.id})`;
      try {
        let scheduledUnixSec = null;
        if (mode === "schedule") {
          scheduledUnixSec = Math.floor(entry.targetTimeMs / 1000);
        } else if (entry.idxInPage > 0) {
          if (entry.offsetMs >= 11 * 60_000) {
            scheduledUnixSec = Math.floor((Date.now() + entry.offsetMs) / 1000);
          } else {
            const waitMs = Math.max(0, entry.targetTimeMs - Date.now());
            if (waitMs > 0) {
              const nextAt = Date.now() + waitMs;
              await reelsFolder.updateReelJson(jf, { status: "waiting", scheduledAt: nextAt, error: "" });
              waits.set(page.id, { at: nextAt, title: label });
              progress(null);
              emit();
              await sleep(waitMs);
              waits.delete(page.id);
            }
          }
        }

        await reelsFolder.updateReelJson(jf, { status: "posting", scheduledAt: null, error: "" });
        progress(label);
        emit();

        const videoBlob = await reelsFolder.readVideoFile(reel.videoFile);
        const pub = await facebookReels.publishReel({
          pageId: page.id,
          pageToken: page.token,
          videoBlob,
          caption: reel.caption || "",
          scheduledUnixSec,
        });
        const where = { fbPageId: page.id, fbPageName: page.name || page.id, fbVideoId: pub.videoId, error: "" };
        if (pub.scheduledAt) {
          await reelsFolder.updateReelJson(jf, { status: "scheduled", scheduledAt: pub.scheduledAt, postedAt: null, ...where });
          store.log(`Facebook Reel [${page.name || page.id}] (${reel.productTitle || jf}): ตั้งเวลาสำเร็จ`);
        } else {
          // Posted. Clearing the file is a separate step: if it fails the clip is
          // still posted (not "failed"), and the next pass finishes the cleanup.
          await finishPostedReel({ ...reel, jsonFile: jf }, { postedAt: Date.now(), ...where });
        }
        results.push({ jsonFile: jf, ok: true, videoId: pub.videoId, scheduledAt: pub.scheduledAt });
      } catch (err) {
        await reelsFolder.updateReelJson(jf, { status: "failed", scheduledAt: null, error: err.message }).catch(() => {});
        store.log(`Facebook Reel [${page.name || page.id}] (${reel.productTitle || jf}): ล้มเหลว — ${err.message}`, "error");
        results.push({ jsonFile: jf, ok: false, error: err.message });
      } finally {
        done += 1;
        emit();
      }
    }
  };

  reelsPublishInFlight = true;
  try {
    await Promise.all([...queues.values()].map(runPage));
  } finally {
    reelsPublishInFlight = false;
    emitReelsProgress({ active: false });
    emit();
  }
  return { results };
}

/** After-post handling from the settings: move the clip to trash/ or delete it.
 *  Never throws: on failure the .json is marked posted, so a later pass retries. */
async function finishPostedReel(reel, extra = {}) {
  const jf = reel.jsonFile;
  const name = `${reel.fbPageName ? `[${reel.fbPageName}] ` : ""}${reel.productTitle || jf}`;
  const postedAt = extra.postedAt || reel.postedAt || reel.scheduledAt || Date.now();
  const patch = { ...extra, status: "posted", scheduledAt: null, postedAt, cleanupError: "" };
  try {
    if (store.settings().fbAfterPost === "delete") {
      await reelsFolder.deleteReelFiles(jf, reel.videoFile, reel.imageFile);
      store.log(`Facebook Reel ${name}: โพสต์แล้ว → ลบไฟล์แล้ว`);
    } else {
      await reelsFolder.moveToTrash(jf, reel.videoFile, reel.imageFile, patch);
      store.log(`Facebook Reel ${name}: โพสต์แล้ว → ย้ายไป trash แล้ว`);
    }
    return true;
  } catch (error) {
    await reelsFolder.updateReelJson(jf, { ...patch, cleanupError: error.message }).catch(() => {});
    store.log(`Facebook Reel ${name}: โพสต์แล้ว แต่จัดการไฟล์ไม่สำเร็จ (จะลองใหม่อัตโนมัติ) — ${error.message}`, "warn");
    return false;
  }
}

/** Clips that are done on Facebook but still in the folder: ones scheduled on
 *  Facebook whose time has passed, and posted ones whose cleanup failed before. */
let finishingDue = false;
async function finishDueReels() {
  if (finishingDue || reelsPublishInFlight) return 0;
  finishingDue = true;
  try {
    const { items } = await reelsFolder.listReels({ requestPermission: false });
    const now = Date.now();
    const due = items.filter((it) => it.status === "posted"
      || (it.status === "scheduled" && Number(it.scheduledAt) > 0 && Number(it.scheduledAt) <= now));
    let n = 0;
    for (const it of due) if (await finishPostedReel(it)) n += 1;
    if (due.length) emit();
    return n;
  } catch {
    return 0; // no folder / no permission yet
  } finally {
    finishingDue = false;
  }
}

/** Called by the runner when a new clip is saved: auto mode sends it to a page. */
export async function autoAssignIfOn() {
  if (!store.settings().autoAssignPages) return 0;
  const n = await autoAssignLibrary().catch(() => 0);
  if (n) emit();
  return n;
}

async function syncUnindexedMp4s() {
  const unindexed = await reelsFolder.listUnindexedMp4s();
  if (!unindexed.length) return 0;

  const s = store.settings();
  const allJobs = [...store.jobs(), ...store.history()];
  let added = 0;

  for (const mp4Name of unindexed) {
    const stem = mp4Name.replace(/\.mp4$/i, "").replace(/\s*\(\d+\)$/, "").trim().toLowerCase();
    const matchedJob = allJobs.find((j) => {
      const finalBase = String(j.finalFile || "").split(/[\\/]/).pop().replace(/\.mp4$/i, "").trim().toLowerCase();
      if (finalBase && finalBase === mp4Name.replace(/\.mp4$/i, "").trim().toLowerCase()) return true;
      const title = String(j.product?.title || j.title || "").trim().toLowerCase();
      return title && stem && (title.startsWith(stem.slice(0, 20)) || stem.startsWith(title.slice(0, 20)));
    });

    const product = matchedJob?.product || { title: mp4Name.replace(/\.mp4$/i, "") };
    const shopeeUrl = matchedJob?.product?.input_url || matchedJob?.url || "";
    let caption = "";
    let captionSource = "fallback";
    try {
      const res = await gemini.generateCaption({
        ...gemini.captionAiOptions(s),
        promptTemplate: store.resolvedCaptionPrompt(),
        product,
        url: shopeeUrl,
      });
      caption = res.caption;
      captionSource = res.source;
    } catch {
      caption = gemini.buildFallbackCaption(product, shopeeUrl);
    }

    const baseName = mp4Name.replace(/\.mp4$/i, "");
    const imageFile = await reelsFolder.saveTempPic(baseName, product.image);

    await reelsFolder.writeJsonForExistingVideo({
      videoFile: mp4Name,
      meta: {
        id: matchedJob?.id || `mp4_${Date.now()}_${added}`,
        orderNumber: matchedJob?.orderNumber || "",
        shopeeUrl,
        productTitle: product.title || baseName,
        imageFile,
        productImageUrl: product.image || "",
        product,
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
    added += 1;
  }
  if (added) store.log(`สแกนพบคลิป .mp4 ใหม่ ${added} คลิป และสร้างแคปชั่นเข้าหน้ารอโพสต์แล้ว`);
  return added;
}

export function stop() {
  clearInterval(flowTimer);
}

// Flow2Face Side Panel — post ready MP4 clips directly to web.facebook.com/reels/create
// using Chrome DOM automation (no Token API required, AI label always enabled).

import { checkLicense } from "./lib/license.js";
import * as store from "./lib/store.js";
import * as reelsFolder from "./lib/reels-folder.js";
import { postReelViaBrowser } from "./lib/fb-dom-poster.js";
import { convertAffiliateLinks } from "./lib/shopee-affiliate.js";
import { fetchShopeeProductInfo } from "./lib/shopee.js";

const $ = (id) => document.getElementById(id);

let clips = [];
let lastClipsSig = "";
let activeFile = "";
let queuedItems = []; // { clip, waitMsAfter }
let draining = false;
let abortCtrl = null;
let previewUrl = "";

function setStatus(text = "") {
  $("sp-status").textContent = text;
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === "class") node.className = v;
    else node[k] = v;
  }
  for (const ch of children) node.append(ch);
  return node;
}

function closePreview() {
  const vid = $("sp-preview-video");
  vid.pause();
  vid.removeAttribute("src");
  vid.load();
  if (previewUrl) {
    URL.revokeObjectURL(previewUrl);
    previewUrl = "";
  }
  const dlg = $("sp-video-dialog");
  if (dlg?.open) dlg.close();
}

async function openPreview(clip) {
  closePreview();
  const file = await reelsFolder.readVideoFile(clip.videoFile);
  previewUrl = URL.createObjectURL(file);
  $("sp-preview-title").textContent = clip.title || clip.videoFile;
  $("sp-preview-video").src = previewUrl;
  $("sp-video-dialog").showModal();
  $("sp-preview-video").play().catch(() => {});
}

async function refreshClips(forceRender = false) {
  try {
    const { items = [], status } = await reelsFolder.listReels();
    if (status && !status.bridge) {
      $("sp-folder-card").hidden = false;
      $("sp-folder-msg").textContent = "เปิด start-bridge.bat เพื่อซิงก์คลัง Downloads\\ShopFlowV1 ข้าม Chrome อัตโนมัติ";
    } else {
      $("sp-folder-card").hidden = true;
    }
    const nextClips = items.filter((item) => item.status !== "posted");
    const sig = nextClips.map((c) => `${c.jsonFile}|${c.caption || ""}|${c.status || ""}`).join("\n");
    if (forceRender || sig !== lastClipsSig || !clips.length) {
      lastClipsSig = sig;
      clips = nextClips;
      renderList();
    }
  } catch (err) {
    $("sp-folder-card").hidden = false;
    $("sp-folder-msg").textContent = err.message || "โหลดคลังคลิปไม่สำเร็จ";
    clips = [];
    renderList();
  }
}

async function finalizeAfterPost(clip) {
  const after = $("sp-after-post").value === "delete" ? "delete" : "trash";
  if (after === "delete") {
    await reelsFolder.deleteReelFiles(clip.jsonFile, clip.videoFile, clip.imageFile);
  } else {
    await reelsFolder.moveToTrash(clip.jsonFile, clip.videoFile, clip.imageFile, {
      status: "posted",
      postedAt: Date.now(),
    });
  }
}

async function postOneClip(clip, signal) {
  const file = await reelsFolder.readVideoFile(clip.videoFile);
  await postReelViaBrowser({
    videoBlob: file,
    fileName: clip.videoFile,
    caption: clip.caption || clip.title || "",
    aiLabel: true,
    onStep: (msg) => setStatus(`${clip.title || clip.videoFile}: ${msg}`),
    signal,
  });
  await finalizeAfterPost(clip);
}

function enqueueClip(clip, waitMsAfter = 0) {
  if (!clip?.videoFile) return;
  if (activeFile === clip.videoFile) return;
  if (queuedItems.some((q) => q.clip.videoFile === clip.videoFile)) return;
  queuedItems.push({ clip, waitMsAfter });
  renderList();
  if (!draining) void drainQueue();
}

function enqueueAll(intervalMin) {
  const waitMs = Math.max(0, Math.min(1440, Math.round(Number(intervalMin) || 0))) * 60 * 1000;
  const targets = clips.filter(
    (c) => c.videoFile !== activeFile && !queuedItems.some((q) => q.clip.videoFile === c.videoFile),
  );
  targets.forEach((clip, idx) => {
    queuedItems.push({ clip, waitMsAfter: idx + 1 < targets.length ? waitMs : 0 });
  });
  renderList();
  if (!draining) void drainQueue();
}

async function drainQueue() {
  if (draining) return;
  draining = true;
  abortCtrl = new AbortController();
  $("sp-stop").hidden = false;
  let done = 0;

  try {
    while (queuedItems.length > 0 && !abortCtrl.signal.aborted) {
      const next = queuedItems.shift();
      const { clip, waitMsAfter } = next;
      activeFile = clip.videoFile;
      renderList();

      try {
        await postOneClip(clip, abortCtrl.signal);
        done += 1;
        setStatus(`โพสต์สำเร็จ (${done}): ${clip.title || clip.videoFile}`);
        activeFile = "";
        await refreshClips(true);
      } catch (err) {
        activeFile = "";
        if (abortCtrl.signal.aborted) {
          setStatus("หยุดโพสต์แล้ว");
          break;
        }
        setStatus(`โพสต์ไม่สำเร็จ (${clip.title || clip.videoFile}): ${err.message}`);
        renderList();
        continue;
      }

      if (waitMsAfter > 0 && queuedItems.length > 0 && !abortCtrl.signal.aborted) {
        const until = Date.now() + waitMsAfter;
        while (Date.now() < until && !abortCtrl.signal.aborted) {
          const remSec = Math.max(1, Math.ceil((until - Date.now()) / 1000));
          const mm = Math.floor(remSec / 60);
          const ss = String(remSec % 60).padStart(2, "0");
          setStatus(`รอโพสต์คลิปถัดไปใน ${mm}:${ss} นาที…`);
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
    }
  } finally {
    activeFile = "";
    queuedItems = [];
    draining = false;
    abortCtrl = null;
    $("sp-stop").hidden = true;
    await refreshClips(true);
  }
}

function renderList() {
  const box = $("sp-list");
  $("sp-post-all").textContent = `🚀 โพสต์ทั้งหมด (${clips.length})`;
  $("sp-post-all").disabled = draining || !clips.length;

  if (!clips.length) {
    box.replaceChildren(el("div", {
      class: "empty",
      textContent: "ยังไม่มีคลิปพร้อมโพสต์ในคลัง — ไปสร้างคลิปจากหน้า เจนวิดีโอ ก่อนได้เลย",
    }));
    return;
  }

  box.replaceChildren(...clips.map((clip) => {
    const isCurrent = activeFile === clip.videoFile;
    const isQueued = queuedItems.some((q) => q.clip.videoFile === clip.videoFile);

    const capText = el("div", { class: "cap", textContent: clip.caption || "(ไม่มีแคปชั่น)" });
    const editBox = el("div", { hidden: true });
    const editArea = el("textarea", { rows: 4, value: clip.caption || "" });
    const saveCap = el("button", { class: "btn btn-green", type: "button", textContent: "บันทึกแคปชั่น" });
    const cancelCap = el("button", { class: "btn btn-dark", type: "button", textContent: "ยกเลิก" });
    saveCap.addEventListener("click", async () => {
      await reelsFolder.updateReelJson(clip.jsonFile, { caption: editArea.value });
      clip.caption = editArea.value;
      capText.textContent = clip.caption || "(ไม่มีแคปชั่น)";
      editBox.hidden = true;
      setStatus("บันทึกแคปชั่นแล้ว");
    });
    cancelCap.addEventListener("click", () => { editBox.hidden = true; });
    editBox.append(editArea, el("div", { class: "actions", style: "margin-top:6px;" }, [saveCap, cancelCap]));

    const thumbBtn = el("button", {
      class: "thumb-btn",
      type: "button",
      title: "กดเพื่อเล่นวิดีโอ",
      "aria-label": `เล่นวิดีโอ ${clip.title || clip.videoFile}`,
    });
    thumbBtn.addEventListener("click", () => void openPreview(clip));
    const playOverlay = el("span", { class: "play-badge", textContent: "▶", "aria-hidden": "true" });
    if (clip.imageFile) {
      reelsFolder.readTempPicFile(clip.imageFile).then((file) => {
        const imgUrl = URL.createObjectURL(file);
        const img = el("img", { src: imgUrl, alt: "" });
        img.addEventListener("load", () => URL.revokeObjectURL(imgUrl), { once: true });
        thumbBtn.prepend(img);
      }).catch(() => {
        if (clip.productImageUrl) thumbBtn.prepend(el("img", { src: clip.productImageUrl, alt: "" }));
      });
    } else if (clip.productImageUrl) {
      thumbBtn.prepend(el("img", { src: clip.productImageUrl, alt: "" }));
    }
    thumbBtn.append(playOverlay);

    const btnEdit = el("button", { class: "btn btn-dark", type: "button", textContent: "✏️ แคปชั่น" });
    btnEdit.addEventListener("click", () => {
      editArea.value = clip.caption || "";
      editBox.hidden = !editBox.hidden;
    });

    const btnPost = el("button", {
      class: isCurrent || isQueued ? "btn btn-dark" : "btn btn-green",
      type: "button",
      textContent: isCurrent ? "กำลังโพสต์…" : isQueued ? "⏳ รอคิว" : "🚀 โพสต์",
      disabled: isCurrent || isQueued,
    });
    btnPost.addEventListener("click", () => enqueueClip(clip, 0));

    const btnDel = el("button", {
      class: "btn btn-red",
      type: "button",
      textContent: "🗑",
      title: "ลบคลิป",
      disabled: isCurrent,
    });
    btnDel.addEventListener("click", async () => {
      if (!confirm(`ลบคลิป "${clip.title || clip.videoFile}" ?`)) return;
      queuedItems = queuedItems.filter((q) => q.clip.videoFile !== clip.videoFile);
      await reelsFolder.deleteReelFiles(clip.jsonFile, clip.videoFile, clip.imageFile);
      await refreshClips(true);
      setStatus("ลบคลิปแล้ว");
    });

    return el("div", { class: "item" }, [
      el("div", { class: "item-top" }, [
        thumbBtn,
        el("div", { class: "item-info" }, [
          el("div", { class: "title", textContent: clip.title || clip.videoFile }),
          capText,
        ]),
      ]),
      editBox,
      el("div", { class: "actions" }, [btnEdit, btnPost, btnDel]),
    ]);
  }));
}

async function boot() {
  const lic = await checkLicense();
  if (!lic.ok) {
    $("sp-lock").hidden = false;
    $("sp-main").hidden = true;
    return;
  }
  $("sp-lock").hidden = true;
  $("sp-main").hidden = false;

  await store.init();
  const s = store.settings();
  $("sp-interval").value = s.fbIntervalMinutes ?? 15;
  $("sp-after-post").value = s.fbAfterPost === "delete" ? "delete" : "trash";

  $("sp-interval").addEventListener("change", () => {
    store.updateSettings({ fbIntervalMinutes: Math.max(0, Number($("sp-interval").value) || 0) });
  });
  $("sp-after-post").addEventListener("change", () => {
    store.updateSettings({ fbAfterPost: $("sp-after-post").value });
  });
  $("sp-pick-folder").hidden = true;
  $("sp-refresh").addEventListener("click", () => void refreshClips(true));

  const batchDlg = $("sp-batch-dialog");
  $("sp-post-all").addEventListener("click", () => {
    if (!clips.length || draining) return;
    batchDlg.showModal();
  });
  $("sp-batch-cancel")?.addEventListener("click", () => batchDlg.close());
  $("sp-batch-close")?.addEventListener("click", () => batchDlg.close());
  $("sp-batch-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const min = Math.max(0, Math.min(1440, Math.round(Number($("sp-interval").value) || 0)));
    store.updateSettings({ fbIntervalMinutes: min });
    batchDlg.close();
    enqueueAll(min);
  });

  $("sp-stop").addEventListener("click", () => {
    queuedItems = [];
    abortCtrl?.abort();
    renderList();
    setStatus("หยุดโพสต์แล้ว");
  });
  $("sp-preview-close").addEventListener("click", closePreview);
  $("sp-video-dialog")?.addEventListener("close", () => {
    const vid = $("sp-preview-video");
    vid.pause();
    vid.removeAttribute("src");
    if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = ""; }
  });
  $("sp-video-dialog")?.addEventListener("click", (e) => {
    if (e.target === $("sp-video-dialog")) closePreview();
  });

  initTabsAndAffiliate();
  await refreshClips(true);

  try {
    const ch = new BroadcastChannel("shopflow-reels");
    ch.addEventListener("message", () => { if (!draining) void refreshClips(); });
  } catch { /* ignore */ }
  chrome.storage?.onChanged?.addListener((changes, area) => {
    if (area === "local" && changes.reelsUpdatedAt && !draining) void refreshClips();
    if (area === "local" && changes.vsoSpTabAt) {
      const t = changes.vsoSpTab?.newValue || localStorage.getItem("vso-sp-tab") || "reels";
      showSidePanelTab(t);
    }
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !draining) void refreshClips();
  });
  setInterval(() => {
    if (!document.hidden && !draining) void refreshClips();
  }, 3000);
}

// ------------------------------------------------------------------ tabs & affiliate converter
function showSidePanelTab(tab = "reels") {
  const isAff = tab === "affiliate";
  $("sp-panel-reels").hidden = isAff;
  $("sp-panel-affiliate").hidden = !isAff;
  $("tab-btn-reels").setAttribute("aria-selected", String(!isAff));
  $("tab-btn-affiliate").setAttribute("aria-selected", String(isAff));
  try { localStorage.setItem("vso-sp-tab", isAff ? "affiliate" : "reels"); } catch { /* ignore */ }
}

let affResults = [];

function loadSavedSubs() {
  try {
    const arr = JSON.parse(localStorage.getItem("vso-aff-subs") || "[]");
    if (Array.isArray(arr) && arr.length) return arr.slice(0, 5).map((s) => String(s || ""));
  } catch { /* ignore */ }
  return [""];
}

function saveSubs(arr) {
  try { localStorage.setItem("vso-aff-subs", JSON.stringify(arr.slice(0, 5))); } catch { /* ignore */ }
}

function renderSubInputs(subs) {
  const list = $("aff-sub-list");
  $("aff-sub-count").textContent = String(subs.length);
  $("aff-add-sub").disabled = subs.length >= 5;
  list.replaceChildren(...subs.map((val, idx) => {
    const inp = el("input", {
      type: "text",
      placeholder: `Sub_id ${idx + 1} (ไม่บังคับ)`,
      value: val,
    });
    inp.addEventListener("input", () => {
      subs[idx] = inp.value;
      saveSubs(subs);
    });
    const children = [inp];
    if (subs.length > 1) {
      const rm = el("button", { class: "btn btn-dark", type: "button", textContent: "✕", style: "padding:4px 8px;font-size:11px;" });
      rm.addEventListener("click", () => {
        subs.splice(idx, 1);
        saveSubs(subs);
        renderSubInputs(subs);
      });
      children.push(rm);
    }
    return el("div", { class: "sub-row" }, children);
  }));
}

function renderAffResults() {
  const card = $("aff-results-card");
  const body = $("aff-results-body");
  if (!affResults.length) {
    card.hidden = true;
    body.replaceChildren();
    return;
  }
  card.hidden = false;
  $("aff-results-title").textContent = `ผลลัพธ์ (${affResults.length} รายการ)`;
  body.replaceChildren(...affResults.map((row) => {
    const imgNode = row.image
      ? el("img", { class: "aff-img", src: row.image, alt: "" })
      : el("div", { class: "aff-img", style: "display:grid;place-items:center;font-size:14px;", textContent: "🛍" });
    const nameNode = el("div", { class: "aff-name", textContent: row.title || "กำลังดึงชื่อสินค้า..." });
    const linkNode = el("a", {
      class: "aff-link",
      href: row.shortLink,
      target: "_blank",
      rel: "noopener",
      textContent: row.shortLink,
    });
    const copyBtn = el("button", {
      class: "btn btn-dark",
      type: "button",
      textContent: "📋 คัดลอก",
      style: "padding:2px 8px;font-size:10.5px;margin-top:4px;",
    });
    copyBtn.addEventListener("click", async () => {
      await navigator.clipboard.writeText(row.shortLink).catch(() => {});
      copyBtn.textContent = "✓ คัดลอกแล้ว";
      setTimeout(() => { copyBtn.textContent = "📋 คัดลอก"; }, 1200);
    });
    return el("tr", {}, [
      el("td", {}, [imgNode]),
      el("td", {}, [nameNode]),
      el("td", {}, [el("div", { style: "display:grid;gap:2px;" }, [linkNode, copyBtn])]),
    ]);
  }));
}

function initTabsAndAffiliate() {
  $("tab-btn-reels")?.addEventListener("click", () => showSidePanelTab("reels"));
  $("tab-btn-affiliate")?.addEventListener("click", () => showSidePanelTab("affiliate"));
  let initialTab = "reels";
  try { initialTab = localStorage.getItem("vso-sp-tab") || "reels"; } catch { /* ignore */ }
  showSidePanelTab(initialTab);

  const subs = loadSavedSubs();
  renderSubInputs(subs);

  $("aff-add-sub")?.addEventListener("click", () => {
    if (subs.length >= 5) return;
    subs.push("");
    saveSubs(subs);
    renderSubInputs(subs);
  });

  $("aff-copy-all")?.addEventListener("click", async () => {
    const text = affResults.map((r) => r.shortLink).filter(Boolean).join("\n");
    if (!text) return;
    await navigator.clipboard.writeText(text).catch(() => {});
    $("aff-status").textContent = `คัดลอกลิงก์แล้ว ${affResults.length} ลิงก์`;
  });

  $("aff-export-csv")?.addEventListener("click", () => {
    if (!affResults.length) return;
    const escCsv = (val) => `"${String(val ?? "").replace(/"/g, '""')}"`;
    const headers = ["รูป", "ชื่อสินค้า", "ลิงค์ใหม่", "Sub-ID1", "2", "3", "4", "5"];
    const lines = [headers.map(escCsv).join(",")];
    for (const r of affResults) {
      const s = r.subIds || ["", "", "", "", ""];
      lines.push([
        r.image || "",
        r.title || "",
        r.shortLink || "",
        s[0] || "",
        s[1] || "",
        s[2] || "",
        s[3] || "",
        s[4] || "",
      ].map(escCsv).join(","));
    }
    const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
    a.href = url;
    a.download = `shopee-affiliate-${stamp}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    $("aff-status").textContent = `ส่งออกไฟล์ CSV แล้ว (${affResults.length} รายการ)`;
  });

  $("aff-send-video")?.addEventListener("click", async () => {
    const text = affResults.map((r) => r.shortLink).filter(Boolean).join("\n");
    if (!text) return;
    await chrome.runtime.sendMessage({ type: "open-app", add: text }).catch(() => {});
  });

  $("aff-convert-btn")?.addEventListener("click", async () => {
    const btn = $("aff-convert-btn");
    const raw = String($("aff-urls").value || "");
    const found = [...new Set((raw.match(/https?:\/\/[^\s"'<>]+/g) || []).filter((u) => /shopee\.co\.th|shp\.ee/.test(u)))];
    if (!found.length) {
      $("aff-status").textContent = "กรุณาวางลิงก์สินค้า Shopee ก่อน";
      return;
    }
    const subIds = {};
    for (let i = 0; i < 5; i += 1) subIds[`subId${i + 1}`] = String(subs[i] || "").trim();

    btn.disabled = true;
    btn.textContent = "กำลังแปลงลิงก์…";
    $("aff-status").textContent = "กำลังยิง API แปลงลิงก์…";
    try {
      const shortLinks = await convertAffiliateLinks(found, { subIds });
      const subArr = [0, 1, 2, 3, 4].map((i) => String(subs[i] || "").trim());
      affResults = found.map((orig, idx) => ({
        origUrl: orig,
        shortLink: shortLinks[idx] || orig,
        title: "กำลังดึงชื่อสินค้า...",
        image: "",
        subIds: subArr,
      }));
      renderAffResults();
      $("aff-status").textContent = `แปลงสำเร็จ ${shortLinks.length} ลิงก์ — กำลังดึงข้อมูลสินค้า…`;

      await Promise.allSettled(affResults.map(async (row) => {
        try {
          const p = await fetchShopeeProductInfo(row.shortLink || row.origUrl);
          row.title = p?.title || row.origUrl;
          row.image = p?.image || "";
        } catch {
          row.title = row.origUrl;
        }
        renderAffResults();
      }));
      $("aff-status").textContent = `แปลงและดึงข้อมูลครบแล้ว (${affResults.length} ลิงก์)`;
    } catch (err) {
      $("aff-status").textContent = err?.message || "แปลงลิงก์ไม่สำเร็จ";
    } finally {
      btn.disabled = false;
      btn.textContent = "🔗 แปลงลิงก์";
    }
  });
}

void boot();

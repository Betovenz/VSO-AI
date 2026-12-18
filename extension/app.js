// ShopFlowV1 app page (Material Design 3 layout), running inside the extension.
// The old server API is answered locally by lib/backend.js; every value is
// written with textContent / properties, never innerHTML.

import * as backend from "./lib/backend.js";
import * as reelsFolder from "./lib/reels-folder.js";
import { readVideoFile, readTempPicFile } from "./lib/reels-folder.js";
import { checkLicense, login as licenseLogin, onLicenseChange } from "./lib/license.js";
import { buildSpitePrompt } from "./lib/prompt.js";
import { convertAffiliateLinks } from "./lib/shopee-affiliate.js";
import {
  findMetaAiTab,
  openMetaAiTab,
  generateMetaAiVideo,
  closeCreatedMetaAiTabs,
  DEFAULT_META_AI_PLAN_PROMPT,
  DEFAULT_META_AI_SCENE1_PROMPT,
  DEFAULT_META_AI_SCENE2_PROMPT,
} from "./lib/meta-ai.js";
import { splitShopeeLinks, fetchShopeeProductInfo } from "./lib/shopee.js";
import * as gemini from "./lib/gemini.js";
import * as store from "./lib/store.js";
import {
  CUSTOM_PREFIX,
  DEFAULT_TEXT_MODE,
  DIRECTION_FIELDS,
  MAX_CUSTOM_DIRECTION_LEN,
  TEXT_MODES,
  customValueText,
  directionOptions,
  isCustomValue,
} from "./lib/catalog.js";

// ------------------------------------------------------------------ license gate
// Nothing below runs (no queue, no Flow, no posting) until a serial is logged in.
{
  const root = document.documentElement;
  const lic = await checkLicense();
  if (!lic.ok) {
    root.classList.remove("lic-wait");
    root.classList.add("lic-locked");
    const lock = document.getElementById("license-lock");
    const form = document.getElementById("license-form");
    const input = document.getElementById("license-serial");
    const btn = document.getElementById("license-btn");
    const err = document.getElementById("license-error");
    lock.hidden = false;
    err.textContent = lic.error || "";
    input.focus();
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      btn.disabled = true;
      btn.textContent = "กำลังตรวจสอบ…";
      err.textContent = "";
      try {
        await licenseLogin(input.value);
        location.reload();
      } catch (error) {
        err.textContent = error.message || "เข้าสู่ระบบไม่สำเร็จ";
        input.select();
        btn.disabled = false;
        btn.textContent = "เข้าสู่ระบบ";
      }
    });
    onLicenseChange((state) => { if (state) location.reload(); }); // logged in from the popup
    await new Promise(() => {}); // stop here: the app stays locked
  }
  root.classList.remove("lic-wait");
  // Logged out (popup) or the serial was revoked/expired: lock again.
  onLicenseChange((state) => { if (!state) location.reload(); });
  setInterval(() => { void checkLicense().then((res) => { if (!res.ok) location.reload(); }); }, 30 * 60_000);
}

const $ = (id) => document.getElementById(id);
let snapshot = null;
let filter = "all";
const promptsDirty = [false, false];
const selected = new Set(); // job ids ticked in the table

const STATUS_LABEL = {
  pending: "รอกดเริ่ม", queued: "รอคิว", running: "กำลังทำ", done: "เสร็จแล้ว", failed: "ไม่สำเร็จ", cancelled: "ยกเลิก",
};
// Table filters; running jobs are shown as cards above the table instead.
const FILTERS = [
  { key: "all", label: "ทั้งหมด", match: (s) => s !== "running" },
  { key: "pending", label: "รอเริ่ม", match: (s) => s === "pending" || s === "queued" },
  { key: "failed", label: "ไม่สำเร็จ", match: (s) => s === "failed" || s === "cancelled" },
  { key: "done", label: "เสร็จ", match: (s) => s === "done" },
];
const TOTAL_STEPS = 6;

function api(path, body) {
  return backend.call(path, body ?? {});
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("aria-") || key.startsWith("data-") || key === "role") node.setAttribute(key, value);
    else node[key] = value;
  }
  for (const child of [].concat(children)) if (child !== null && child !== undefined && child !== false) node.append(child);
  return node;
}

let snackTimer = null;
function snack(text) {
  const bar = $("snackbar");
  bar.textContent = text;
  bar.hidden = false;
  clearTimeout(snackTimer);
  snackTimer = setTimeout(() => { bar.hidden = true; }, 4000);
}

/** Run an action button: disable it while the request runs, report errors. */
async function act(button, path, body, done) {
  button.disabled = true;
  try {
    const out = await api(path, body);
    if (done) done(out);
  } catch (error) {
    snack(error.message);
  } finally {
    button.disabled = false;
  }
}

function timeAgo(ts) {
  const s = Math.max(0, Math.round((Date.now() - ts) / 1000));
  if (s < 60) return `${s} วิที่แล้ว`;
  if (s < 3600) return `${Math.round(s / 60)} นาทีที่แล้ว`;
  return new Date(ts).toLocaleString("th-TH");
}

// ------------------------------------------------------------------ navigation
function showView(name) {
  if (name === "log") { name = "settings"; try { localStorage.setItem("vso-settings-sec", "log"); } catch { /* storage unavailable */ } }
  document.querySelectorAll(".nav-item").forEach((item) => {
    if (item.dataset.view === name) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
  document.querySelectorAll(".view").forEach((view) => { view.hidden = view.id !== `view-${name}`; });
  const isMeta = name === "metaai";
  if ($("flow-status-bar")) $("flow-status-bar").hidden = isMeta;
  if ($("metaai-status-bar")) $("metaai-status-bar").hidden = !isMeta;
  try { localStorage.setItem("vso-view", name); } catch { /* storage unavailable */ }
  if (name === "reels") void loadReels(false, true);
  if (isMeta) void refreshMetaAiStatus();
}
document.querySelectorAll(".nav-item").forEach((item) => item.addEventListener("click", () => showView(item.dataset.view)));
try { showView(localStorage.getItem("vso-view") || "create"); } catch { showView("create"); }

// ------------------------------------------------------------------ add links
function countLinks() {
  const box = $("links");
  box.style.height = "auto";
  box.style.height = `${Math.min(box.scrollHeight, 160)}px`;
  const found = (box.value.match(/https?:\/\/[^\s"'<>]+/g) || []).filter((u) => /shopee\.co\.th|shp\.ee/.test(u));
  $("link-count").textContent = found.length ? `พบ ${new Set(found).size} ลิงก์` : "";
}
$("links").addEventListener("input", countLinks);
$("links").addEventListener("keydown", (event) => {
  // Enter adds, Shift+Enter makes a new line.
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); $("add-form").requestSubmit(); }
});
try { $("auto-start").checked = localStorage.getItem("vso-auto-start") === "1"; } catch { /* storage unavailable */ }
$("auto-start").addEventListener("change", () => {
  try { localStorage.setItem("vso-auto-start", $("auto-start").checked ? "1" : "0"); } catch { /* storage unavailable */ }
});
$("btn-convert-affiliate")?.addEventListener("click", async () => {
  const box = $("links");
  const btn = $("btn-convert-affiliate");
  const raw = String(box.value || "");
  const found = [...new Set((raw.match(/https?:\/\/[^\s"'<>]+/g) || []).filter((u) => /shopee\.co\.th|shp\.ee/.test(u)))];
  if (!found.length) {
    snack("กรุณาวางลิงก์ Shopee ก่อน");
    return;
  }
  const origLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = "กำลังแปลง…";
  try {
    const shortLinks = await convertAffiliateLinks(found);
    let updated = raw;
    found.forEach((orig, idx) => {
      if (shortLinks[idx]) updated = updated.split(orig).join(shortLinks[idx]);
    });
    box.value = updated;
    countLinks();
    snack(`แปลงเป็นลิงก์ Affiliate แล้ว ${shortLinks.length} ลิงก์`);
  } catch (err) {
    snack(err?.message || "แปลงลิงก์ไม่สำเร็จ");
  } finally {
    btn.disabled = false;
    btn.textContent = origLabel;
  }
});

$("add-form").addEventListener("submit", (event) => {
  event.preventDefault();
  act($("btn-add"), "/api/jobs", { text: $("links").value, targetPageId: "" }, async (out) => {
    $("links").value = "";
    countLinks();
    if ($("auto-start").checked && out.ids?.length) {
      for (const id of out.ids) await api("/api/jobs/start", { id });
      snack(`เพิ่มและเริ่ม ${out.added} งานแล้ว`);
    } else {
      snack(`เพิ่ม ${out.added} งานแล้ว — กำลังดึงรายละเอียดสินค้า`);
    }
  });
});

$("btn-open-sidepanel-reels")?.addEventListener("click", async () => {
  try {
    const win = await chrome.windows.getCurrent();
    if (chrome.sidePanel?.open && win?.id) {
      await chrome.sidePanel.open({ windowId: win.id });
    } else {
      await chrome.runtime.sendMessage({ type: "open-sidepanel", windowId: win?.id });
    }
  } catch (err) {
    snack(err?.message || "เปิด Slide-bar ไม่ได้");
  }
});

// ------------------------------------------------------------------ queue controls
$("btn-start").addEventListener("click", (e) => act(e.currentTarget, "/api/queue/start", {}, (out) => snack(out.count ? `เริ่ม ${out.count} งาน` : "ไม่มีงานที่รอเริ่ม")));
$("btn-retry-failed").addEventListener("click", (e) => act(e.currentTarget, "/api/jobs/retry-failed", {}, (out) => snack(`ลองใหม่ ${out.count} งาน`)));
$("btn-stop").addEventListener("click", (e) => act(e.currentTarget, "/api/queue/stop", {}, () => snack("จะหยุดหลังงานที่กำลังทำเสร็จ")));
$("job-search").addEventListener("input", () => renderJobs());

/** Stat cards double as filters; "กำลังทำ" scrolls to the running cards. */
function renderStats(counts) {
  const sum = (keys) => keys.reduce((a, k) => a + (counts[k] || 0), 0);
  const items = [
    { key: "pending", label: "รอเริ่ม", n: sum(["pending"]), color: "var(--on-surface-variant)" },
    { key: "running", label: "กำลังทำ", n: sum(["running", "queued"]), color: "var(--info)" },
    { key: "failed", label: "ไม่สำเร็จ", n: sum(["failed", "cancelled"]), color: "var(--err)" },
    { key: "done", label: "เสร็จแล้ว", n: sum(["done"]), color: "var(--ok)" },
  ];
  $("stats").replaceChildren(...items.map((it) => {
    const b = el("button", {
      type: "button", class: "stat", "aria-pressed": String(filter === it.key),
      "aria-label": `${it.label} ${it.n} งาน`,
    }, [el("span", { textContent: it.label }), el("b", { textContent: String(it.n) })]);
    b.style.setProperty("--c", it.color);
    b.addEventListener("click", () => {
      if (it.key === "running") { $("running").scrollIntoView({ behavior: "smooth", block: "center" }); return; }
      filter = filter === it.key ? "all" : it.key;
      renderJobs();
    });
    return b;
  }));
}

function renderFilters(counts) {
  $("filters").replaceChildren(...FILTERS.map((f) => {
    const n = Object.entries(counts).filter(([s]) => f.match(s)).reduce((a, [, v]) => a + v, 0);
    return el("button", {
      type: "button", textContent: `${f.label} ${n}`, "aria-pressed": String(filter === f.key),
      onclick: () => { filter = f.key; renderJobs(); },
    });
  }));
}

const STEP_NAMES = ["ข้อมูล", "โปรเจกต์", "รูป", "คลิป 1", "คลิป 2", "รวม"];

/** How many of the 6 steps (as in the guide) are finished, from the checkpoints. */
function stepsDone(job) {
  if (job.status === "done") return TOTAL_STEPS;
  const cp = job.checkpoints || {};
  if (cp.clip2?.url) return 5;
  if (cp.clip1?.url) return 4;
  if (cp.imageMediaIds?.length) return 3;
  if (cp.projectId) return 2;
  return job.product?.image ? 1 : 0;
}

/** The 6-step bar: finished = green, current = blue pulse, failed here = red. */
function stepper(job, withLabels = true) {
  const done = stepsDone(job);
  const failed = job.status === "failed" || job.status === "cancelled";
  const bars = STEP_NAMES.map((name, i) => {
    let state = "";
    if (i < done) state = "ok";
    else if (i === done && job.status === "running") state = "now";
    else if (i === done && failed) state = "bad";
    return el("i", { class: state, title: name });
  });
  return el("div", {
    class: "stepper-wrap", role: "img",
    "aria-label": `ความคืบหน้า ${done} จาก ${TOTAL_STEPS} ขั้น${done < TOTAL_STEPS ? ` — ขั้นถัดไป: ${STEP_NAMES[done]}` : ""}`,
  }, [
    el("div", { class: "stepper" }, bars),
    withLabels ? el("div", { class: "steplabels", "aria-hidden": "true" }, STEP_NAMES.map((name) => el("span", { textContent: name }))) : null,
  ]);
}

function thumb(job, size) {
  const product = job.product;
  return el("div", { class: `thumb ${size}` }, product?.image
    ? el("img", { src: product.image, alt: "", loading: "lazy" })
    : el("span", { textContent: job.productLoading ? "…" : "ไม่มีรูป" }));
}

function jobTitle(job) {
  return job.product?.title || (job.productLoading ? "กำลังดึงข้อมูลสินค้า…" : job.url);
}

/** ⋯ menu with the secondary actions of a job. */
function jobMenu(job) {
  const list = el("div", { class: "menu-list", role: "menu" }, [
    el("a", { href: job.url, target: "_blank", rel: "noreferrer", textContent: "ดูสินค้า ↗", role: "menuitem" }),
  ]);
  if (job.status === "done" && job.files?.final) {
    const show = el("button", { type: "button", textContent: "เปิดโฟลเดอร์", role: "menuitem" });
    show.addEventListener("click", () => act(show, "/api/files/show", { downloadId: job.files.final }));
    list.append(show);
  }
  if (job.status !== "running") {
    const del = el("button", { type: "button", class: "danger", textContent: "ลบงาน", role: "menuitem" });
    del.addEventListener("click", () => {
      if (!confirm(`ลบงาน ${job.orderNumber}?`)) return;
      act(del, "/api/jobs/delete", { ids: [job.id] });
    });
    list.append(del);
  }
  return el("details", { class: "menu" }, [
    el("summary", { textContent: "⋯", title: "เพิ่มเติม", "aria-label": `ตัวเลือกเพิ่มเติมของงาน ${job.orderNumber}` }),
    list,
  ]);
}
// Close an open ⋯ menu when clicking anywhere else.
document.addEventListener("click", (event) => {
  for (const menu of document.querySelectorAll("details.menu[open]")) if (!menu.contains(event.target)) menu.open = false;
});

/** The one main button for a job, depending on its status. */
function primaryButton(job) {
  const make = (cls, text, path, payload) => {
    const b = el("button", { type: "button", class: `btn ${cls} sm`, textContent: text });
    b.addEventListener("click", () => act(b, path, payload));
    return b;
  };
  if (job.status === "pending") return make("filled", "▶ เริ่ม", "/api/jobs/start", { id: job.id });
  if (job.status === "running" || job.status === "queued") return make("outlined", "ยกเลิก", "/api/jobs/cancel", { id: job.id });
  if (job.status === "failed" || job.status === "cancelled") return make("filled", "↻ ลองใหม่", "/api/jobs/retry", { id: job.id });
  if (job.status === "done" && job.files?.final) return make("tonal", "▶ เปิดวิดีโอ", "/api/files/open", { downloadId: job.files.final });
  return null;
}

function runningCard(job) {
  return el("article", { class: "run-card", "aria-label": `${job.orderNumber} กำลังทำ` }, [
    thumb(job, "lg"),
    el("div", { class: "body" }, [
      el("div", { class: "title one-line", textContent: jobTitle(job), title: jobTitle(job) }),
      stepper(job),
      el("div", { class: "foot" }, [
        el("span", { class: "step one-line", textContent: job.step || "กำลังเริ่ม…", title: job.step || "" }),
        jobMenu(job),
        primaryButton(job),
      ]),
    ]),
  ]);
}

function renderRunning(all) {
  const running = all.filter((j) => j.status === "running");
  const queued = all.filter((j) => j.status === "queued");
  const limit = snapshot?.settings?.concurrency || 1;
  $("running-count").textContent = `${running.length} / ${limit} ช่อง`;
  $("btn-stop").disabled = !snapshot?.runner?.draining;

  const sig = JSON.stringify([limit, running.map((j) => [j.id, j.updatedAt, j.step, j.product?.image]), queued.map((j) => j.id)]);
  const box = $("running");
  if (box.dataset.sig === sig) return;
  box.dataset.sig = sig;
  const cards = running.map(runningCard);
  const free = limit - running.length;
  if (queued.length) {
    const next = queued[queued.length - 1]; // list is newest first; the oldest queued runs next
    cards.push(el("div", { class: "next-card" }, [
      el("div", { class: "meta", textContent: free > 0 ? `ว่าง ${free} ช่อง` : "ช่องเต็ม" }),
      el("div", {}, ["ถัดไป: ", el("b", { textContent: jobTitle(next) })]),
      el("div", { class: "meta", textContent: queued.length > 1 ? `รอคิวอีก ${queued.length} งาน · เริ่มเองเมื่อมีช่องว่าง` : "จะเริ่มเองเมื่อมีช่องว่าง" }),
    ]));
  }
  if (!cards.length) cards.push(el("div", { class: "idle-note", textContent: "ยังไม่มีงานที่กำลังทำ — กด ▶ เริ่ม ที่งาน หรือ เริ่มทั้งหมด" }));
  box.replaceChildren(...cards);
}

/** Tick box in the first table column; a running job is never in the table. */
function pickBox(job) {
  const box = el("input", { type: "checkbox", checked: selected.has(job.id), "aria-label": `เลือกงาน ${job.orderNumber}` });
  box.addEventListener("change", () => {
    if (box.checked) selected.add(job.id); else selected.delete(job.id);
    box.closest("tr")?.classList.toggle("selected", box.checked);
    renderSelection();
  });
  return box;
}

function jobRow(job) {
  const product = job.product;
  const metaBits = [job.orderNumber, product?.imageCount ? `${product.imageCount} รูป` : "", job.targetPageName ? `📌 ${job.targetPageName}` : ""].filter(Boolean);
  const done = stepsDone(job);
  let note;
  if (job.error || job.productError) note = el("div", { class: "err one-line", textContent: job.error || job.productError, title: job.error || job.productError });
  else if (job.status === "queued") note = el("div", { class: "meta", textContent: "รอช่องว่าง" });
  else if (job.status === "done") note = el("div", { class: "meta one-line", textContent: job.finalFile ? `📁 ${job.finalFile.split(/[\\/]/).pop()}` : "ครบ 6 ขั้น", title: job.finalFile || "" });
  else if (job.productLoading) note = el("div", { class: "meta", textContent: "กำลังดึงข้อมูลสินค้า…" });
  else note = el("div", { class: "meta", textContent: `${done}/${TOTAL_STEPS}` });

  return el("tr", { "data-id": job.id, class: selected.has(job.id) ? "selected" : "" }, [
    el("td", { class: "col-pick" }, pickBox(job)),
    el("td", {}, el("div", { class: "prod" }, [
      thumb(job, "sm"),
      el("div", {}, [
        el("div", { class: "title one-line", textContent: jobTitle(job), title: product?.title || job.url }),
        el("div", { class: "meta", textContent: metaBits.join(" · ") }),
      ]),
    ])),
    el("td", { class: "col-status" }, el("span", { class: `badge ${job.status}`, textContent: STATUS_LABEL[job.status] || job.status })),
    el("td", { class: "col-steps" }, [stepper(job, false), note]),
    el("td", { class: "col-time meta", textContent: timeAgo(job.updatedAt) }),
    el("td", { class: "col-act" }, [jobMenu(job), primaryButton(job)]),
  ]);
}

const ROW_ORDER = { failed: 0, cancelled: 0, queued: 1, pending: 2, done: 3 };

/** Jobs that pass the current filter and search (never running ones). */
function tableJobs() {
  const current = FILTERS.find((f) => f.key === filter) || FILTERS[0];
  const q = $("job-search").value.trim().toLowerCase();
  return [...(snapshot?.jobs || [])].reverse()
    .filter((j) => j.status !== "running" && current.match(j.status))
    .filter((j) => !q || `${j.orderNumber} ${j.product?.title || ""} ${j.url}`.toLowerCase().includes(q))
    .sort((a, b) => (ROW_ORDER[a.status] ?? 9) - (ROW_ORDER[b.status] ?? 9));
}

function renderSelection() {
  const ids = new Set((snapshot?.jobs || []).filter((j) => j.status !== "running").map((j) => j.id));
  for (const id of [...selected]) if (!ids.has(id)) selected.delete(id); // deleted or now running
  const shown = tableJobs();
  const ticked = shown.filter((j) => selected.has(j.id)).length;
  const all = $("select-all");
  all.disabled = !shown.length;
  all.checked = shown.length > 0 && ticked === shown.length;
  all.indeterminate = ticked > 0 && ticked < shown.length;
  $("selectbar").hidden = !selected.size;
  $("select-count").textContent = `เลือก ${selected.size} งาน`;
  const startable = (snapshot?.jobs || []).filter((j) => selected.has(j.id) && j.status === "pending").length;
  $("btn-start-selected").hidden = !startable;
  $("btn-start-selected").textContent = `▶ เริ่ม ${startable} งาน`;
}

$("select-all").addEventListener("change", (event) => {
  for (const j of tableJobs()) if (event.target.checked) selected.add(j.id); else selected.delete(j.id);
  for (const row of document.querySelectorAll("#jobs tr")) {
    const on = selected.has(row.dataset.id);
    row.classList.toggle("selected", on);
    const box = row.querySelector(".col-pick input");
    if (box) box.checked = on;
  }
  renderSelection();
});

$("btn-clear-selection").addEventListener("click", () => {
  selected.clear();
  $("jobs").dataset.sig = "";
  renderJobs();
});

$("btn-start-selected").addEventListener("click", (event) => {
  const ids = (snapshot?.jobs || []).filter((j) => selected.has(j.id) && j.status === "pending").map((j) => j.id);
  if (!ids.length) return;
  act(event.currentTarget, "/api/jobs/start", { id: ids[0] }, async () => {
    for (const id of ids.slice(1)) await api("/api/jobs/start", { id });
    for (const id of ids) selected.delete(id);
    snack(`เริ่ม ${ids.length} งาน`);
    renderSelection();
  });
});

$("btn-delete-selected").addEventListener("click", (event) => {
  const ids = [...selected];
  if (!ids.length || !confirm(`ลบ ${ids.length} งานที่เลือกออกจากคิว?
(ประวัติยังอยู่ ไฟล์วิดีโอที่ดาวน์โหลดแล้วไม่ถูกลบ)`)) return;
  act(event.currentTarget, "/api/jobs/delete", { ids }, () => {
    for (const id of ids) selected.delete(id);
    snack(`ลบ ${ids.length} งานแล้ว`);
  }).then(renderSelection); // act() re-enables its button when done
});

function renderJobs() {
  const all = [...(snapshot?.jobs || [])].reverse();
  const counts = all.reduce((acc, j) => ({ ...acc, [j.status]: (acc[j.status] || 0) + 1 }), {});
  renderStats(counts);
  renderFilters(counts);
  renderRunning(all);
  const waiting = counts.pending || 0;
  const failed = (counts.failed || 0) + (counts.cancelled || 0);
  const draining = Boolean(snapshot?.runner?.draining);
  $("btn-start").textContent = waiting ? `▶ เริ่มทั้งหมด (${waiting})` : "▶ เริ่มทั้งหมด";
  $("btn-start").disabled = !waiting && !(counts.queued && !draining);
  $("btn-retry-failed").textContent = failed ? `↻ ลองใหม่ที่ไม่สำเร็จ (${failed})` : "↻ ลองใหม่ที่ไม่สำเร็จ";
  $("btn-retry-failed").hidden = !failed;

  const shown = tableJobs();
  // Only rebuild when something changed, so an open ⋯ menu is not closed under the cursor.
  const signature = JSON.stringify([filter, $("job-search").value, shown.map((j) => [j.id, j.status, j.updatedAt, j.step, j.productLoading, j.productError])]);
  const body = $("jobs");
  if (body.dataset.sig !== signature) {
    body.replaceChildren(...shown.map(jobRow));
    body.dataset.sig = signature;
  }
  const empty = $("jobs-empty");
  empty.hidden = shown.length > 0;
  empty.querySelector(".empty-title").textContent = all.length ? "ไม่มีงานในหมวดนี้" : "ยังไม่มีงาน";
  empty.querySelector("p:last-child").textContent = all.length
    ? "ลองเปลี่ยนตัวกรองหรือคำค้นหา"
    : "วางลิงก์สินค้า Shopee ด้านบน แล้วกด \"เพิ่มเข้าคิว\"";
  renderSelection();
}

// ------------------------------------------------------------------ settings
let settingsLoaded = false;
function renderDirectionFields(direction = {}) {
  const box = $("direction-fields");
  if (!box) return;
  box.replaceChildren(...DIRECTION_FIELDS.map(([field, label]) => {
    const saved = String(direction?.[field] || "");
    const custom = isCustomValue(saved);
    const select = el("select", { id: `dir-${field}`, "data-dir-field": field });
    select.replaceChildren(...directionOptions(field).map(([val, text]) => el("option", { value: val, textContent: text })));
    select.value = custom ? "__custom__" : (directionOptions(field).some(([v]) => v === saved) ? saved : "");
    const input = el("input", {
      type: "text",
      id: `dir-custom-${field}`,
      "data-dir-custom": field,
      maxlength: String(MAX_CUSTOM_DIRECTION_LEN),
      placeholder: `กำหนด ${label} เอง...`,
      value: custom ? customValueText(saved) : "",
      hidden: !custom,
    });
    select.addEventListener("change", () => {
      const isCust = select.value === "__custom__";
      input.hidden = !isCust;
      if (isCust) input.focus();
      refreshSpitePromptPreview();
    });
    input.addEventListener("input", refreshSpitePromptPreview);
    return el("div", { class: "text-field", style: "margin:0;max-width:none;" }, [
      el("label", { for: `dir-${field}`, textContent: label }),
      select,
      input,
    ]);
  }));
}

function refreshSpitePromptPreview() {
  if (!snapshot?.settings) return;
  if (!imagePromptDirty) $("image-prompt-box")?.replaceChildren();
  if (!promptsDirty.some(Boolean)) $("prompts")?.replaceChildren();
  renderPrompts(snapshot.settings);
}

$("text-mode")?.addEventListener("change", refreshSpitePromptPreview);
$("extra-prompt")?.addEventListener("input", refreshSpitePromptPreview);

function collectDirection() {
  const out = {};
  for (const [field] of DIRECTION_FIELDS) {
    const select = $(`dir-${field}`);
    const input = $(`dir-custom-${field}`);
    if (!select) continue;
    if (select.value === "__custom__") {
      const text = String(input?.value || "").trim().slice(0, MAX_CUSTOM_DIRECTION_LEN);
      out[field] = text ? `${CUSTOM_PREFIX}${text}` : "";
    } else {
      out[field] = select.value || "";
    }
  }
  return out;
}

function syncSpiteBox() {
  const box = $("spite-direction-box");
  if (box) box.hidden = false;
}

function renderSettings() {
  const s = snapshot?.settings;
  if (!s) return;
  if (!settingsLoaded) {
    $("concurrency").value = s.concurrency;
    $("concurrency").max = s.maxConcurrency;
    if ($("metaai-concurrency")) {
      $("metaai-concurrency").value = Math.min(10, Math.max(1, Number(s.metaAiConcurrency) || 2));
    }
    if ($("metaai-plan-prompt") && document.activeElement !== $("metaai-plan-prompt")) {
      $("metaai-plan-prompt").value = s.metaAiPlanPrompt || DEFAULT_META_AI_PLAN_PROMPT;
    }
    if ($("metaai-scene1-prompt") && document.activeElement !== $("metaai-scene1-prompt")) {
      $("metaai-scene1-prompt").value = s.metaAiScene1Prompt || DEFAULT_META_AI_SCENE1_PROMPT;
    }
    if ($("metaai-scene2-prompt") && document.activeElement !== $("metaai-scene2-prompt")) {
      $("metaai-scene2-prompt").value = s.metaAiScene2Prompt || DEFAULT_META_AI_SCENE2_PROMPT;
    }
    $("append-info").checked = s.appendProductInfo;
    $("generate-review-image").checked = s.generateReviewImage !== false;
    if ($("use-spite-prompt")) $("use-spite-prompt").checked = true;
    syncSpiteBox();
    $("text-mode").replaceChildren(...TEXT_MODES.map((m) => el("option", { value: m.id, textContent: m.label })));
    $("text-mode").value = s.textMode === "noText" ? "noText" : DEFAULT_TEXT_MODE;
    renderDirectionFields(s.direction || {});
    $("extra-prompt").value = s.extraPrompt || "";
    $("video-model").replaceChildren(...s.videoModels.map((m) => el("option", { value: m.id, textContent: m.label })));
    $("video-model").value = s.videoModel;
    showModelNote();
    $("gemini-api-key").value = s.geminiApiKey || "";
    $("gemini-model").value = s.geminiModel || "gemini-2.5-flash";
    $("openai-api-key").value = s.openaiApiKey || "";
    $("openai-model").value = s.openaiModel || "gpt-4o-mini";
    $("openrouter-api-key").value = s.openrouterApiKey || "";
    $("openrouter-model").value = s.openrouterModel || "google/gemini-2.5-flash";
    showCaptionProvider(s.captionProvider || "gemini");
    $("caption-prompt").value = s.captionPrompt || "";
    $("caption-prompt-tag").textContent = s.captionPromptIsDefault ? "ค่าเริ่มต้น" : "แก้ไขแล้ว";
    $("caption-prompt-tag").className = "tag";
    $("fb-interval-min").value = s.fbIntervalMinutes ?? 15;
    $("fb-after-post").value = s.fbAfterPost || "trash";
    if (!$("reels-interval-min").value) $("reels-interval-min").value = s.fbIntervalMinutes ?? 15;
    void refreshFolderStatus();
    settingsLoaded = true;
  }
  renderFbPagesList(s);
  renderCreatePageSelect(s);
  if ($("view-reels") && !$("view-reels").hidden) renderReelsTabs();
  renderPrompts(s);
  renderSettingsStatus();
}

function renderCreatePageSelect(s) {
  const sel = $("job-target-page");
  if (!sel) return;
  const active = (s?.fbPages || []).filter((p) => !p.disabled);
  const saved = (() => { try { return localStorage.getItem("vso-create-target") || ""; } catch { return ""; } })();
  const prev = sel.options.length ? sel.value : saved;
  const opts = [
    { value: "", label: "📦 ส่งเข้าคลัง (ยังไม่เลือกเพจ)" },
    ...(active.length ? [{ value: "__balanced__", label: "🎲 สุ่มแบ่งเท่าๆ กันทุกเพจ" }] : []),
    ...active.map((p) => ({ value: p.id, label: `📌 เพจ: ${p.name || p.id}` })),
  ];
  sel.replaceChildren(...opts.map((o) => el("option", { value: o.value, textContent: o.label })));
  sel.value = opts.some((o) => o.value === prev) ? prev : "";
}
$("job-target-page").addEventListener("change", () => {
  try { localStorage.setItem("vso-create-target", $("job-target-page").value); } catch { /* ignore */ }
});

function renderFbPagesList(s) {
  const box = $("fb-pages-list");
  if (!box) return;
  const pages = s?.fbPages || [];
  const on = pages.filter((p) => !p.disabled).length;
  $("pages-count").textContent = pages.length ? `เปิดใช้งาน ${on} / ${pages.length} เพจ` : "";
  $("fb-pages-title").textContent = `เพจที่เชื่อมอยู่ (${pages.length})`;
  if (!pages.length) {
    box.replaceChildren(el("p", { class: "supporting", textContent: "ยังไม่ได้เพิ่มเพจ Facebook — ใส่ Page ID และ Page Access Token ด้านบนแล้วกด “＋ เพิ่มเพจ”" }));
    return;
  }
  const failures = currentTokenFailures();
  const bad = new Set(failures.map((it) => it.fbPageId || ""));
  box.replaceChildren(...pages.map((p, idx) => {
    const name = p.name || p.id;
    const copyBtn = el("button", { type: "button", class: "ibtn", textContent: "📋", title: "คัดลอก Token", "aria-label": `คัดลอก Token ของ ${name}` });
    copyBtn.addEventListener("click", () => {
      if (!p.token) { snack("ไม่พบ Token ของเพจนี้"); return; }
      navigator.clipboard.writeText(p.token).then(
        () => snack(`คัดลอก Token ของ "${name}" แล้ว`),
        () => snack("คัดลอกไม่สำเร็จ"),
      );
    });
    const editBtn = el("button", { type: "button", class: "ibtn", textContent: "✏️", title: "แก้ไข Token", "aria-label": `แก้ไข Token ของ ${name}` });
    editBtn.addEventListener("click", () => {
      $("fb-page-id").value = p.id;
      $("fb-page-token").value = p.token || "";
      $("fb-page-token").focus();
      $("fb-page-token").select();
      $("fb-page-id").scrollIntoView({ behavior: "smooth", block: "center" });
      snack(`ใส่ Token ใหม่ของ "${name}" แล้วกด “＋ เพิ่มเพจ” เพื่ออัปเดต`);
    });
    const del = el("button", { type: "button", class: "ibtn del", textContent: "🗑", title: "ลบเพจ", "aria-label": `ลบเพจ ${name}` });
    del.addEventListener("click", () => {
      if (!confirm(`ลบเพจ "${name}" ออกจากรายการ?`)) return;
      act(del, "/api/fb-pages/delete", { pageId: p.id }, () => snack(`ลบเพจ "${name}" แล้ว`));
    });
    const cb = el("input", { type: "checkbox", checked: !p.disabled, "aria-label": `เปิดใช้งานเพจ ${name}` });
    cb.addEventListener("change", () => {
      const enabled = cb.checked;
      cb.disabled = true;
      api("/api/fb-pages/set-enabled", { pageId: p.id, enabled })
        .then(() => snack(enabled ? `เปิดใช้งาน ${name} แล้ว` : `ปิดใช้งาน ${name} ชั่วคราวแล้ว`))
        .catch((error) => { cb.checked = !enabled; snack(error.message); })
        .finally(() => { cb.disabled = false; });
    });
    const count = reelsItems.filter((it) => (it.fbPageId || "") === p.id).length;
    const status = p.disabled ? el("span", { class: "tag", textContent: "⏸ ปิดใช้งานชั่วคราว" })
      : bad.has(p.id) ? badTokenTag(p, failures.find((it) => it.fbPageId === p.id))
        : el("span", { class: "tag ok", textContent: "● เชื่อมอยู่" });
    // Layout 1: name over one line of status · clips · ID; small icon buttons; switch last.
    return el("div", { class: `pg-card${p.disabled ? " off" : ""}` }, [
      el("span", { class: "ic", textContent: [...name][0] || "?", style: `background:${PAGE_COLORS[idx % PAGE_COLORS.length]}` }),
      el("div", { class: "info" }, [
        el("strong", { textContent: name }),
        el("div", { class: "sub" }, [
          status,
          el("span", { textContent: `${count} คลิป` }),
          el("span", { class: "dot", "aria-hidden": "true" }),
          el("span", { textContent: `ID: ${p.id}` }),
        ]),
      ]),
      el("div", { class: "acts" }, [copyBtn, editBtn, del]),
      el("label", { class: "switch", title: "เปิด/ปิดใช้งานเพจนี้" }, [cb, el("span", { class: "track" }, el("span", { class: "thumb" })), el("span", { textContent: p.disabled ? "ปิดอยู่" : "เปิดอยู่" })]),
    ]);
  }));
}

/** "⚠ Token ใช้ไม่ได้" — click to put this page's ID in the add form and paste a new token. */
function badTokenTag(page, failure) {
  const info = fbErrorInfo(failure?.error) || {};
  const label = info.kind === "permission" ? "⚠ Token ไม่มีสิทธิ์โพสต์" : "⚠ Token ใช้ไม่ได้";
  const tag = el("button", {
    type: "button",
    class: "tag bad",
    textContent: `${label} — ใส่ใหม่`,
    title: `${info.short || ""}\n${String(failure?.error || "").slice(0, 300)}\n\n${info.hint || ""}`.trim(),
  });
  tag.style.cursor = "pointer";
  tag.addEventListener("click", () => {
    $("fb-page-id").value = page.id;
    $("fb-page-token").value = "";
    $("fb-page-token").focus();
    $("fb-page-token").scrollIntoView({ block: "center", behavior: "smooth" });
    snack(`วาง Page Access Token ใหม่ของ "${page.name || page.id}" แล้วกด “＋ เพิ่มเพจ” (ระบบจะอัปเดตเพจเดิม)`);
  });
  return tag;
}

function updateTrashButton(trashCount = 0) {
  const n = Number(trashCount || 0);
  const btn = $("btn-settings-clear-trash");
  btn.textContent = `🗑️ เคลียร์แคช (${n})`;
  btn.disabled = n === 0;
}

async function refreshFolderStatus() {
  const st = await api("/api/reels/folder").catch(() => ({ configured: false, permission: "none" }));
  const text = !st.configured
    ? "ยังไม่ได้เลือกโฟลเดอร์"
    : st.permission === "granted"
      ? `โฟลเดอร์: ${st.name} (พร้อมใช้งาน)`
      : `โฟลเดอร์: ${st.name} (ต้องกดอนุญาตเข้าถึงอีกครั้ง)`;
  $("settings-folder-status").textContent = text;
  // When the folder is usable, loadReels() writes the reels chip (name · clip count).
  if (st.permission !== "granted") $("reels-folder-status").textContent = !st.configured ? text : `${st.name} (ต้องกดอนุญาตเข้าถึงอีกครั้ง)`;
  $("btn-reels-grant").hidden = !(st.configured && st.permission !== "granted");
  if (st.permission === "granted") {
    const out = await api("/api/reels/list", { requestPermission: false }).catch(() => null);
    if (out) updateTrashButton(out.trashCount);
  } else {
    updateTrashButton(0);
  }
}

function selectedModel() {
  return snapshot?.settings?.videoModels?.find((m) => m.id === $("video-model").value) || null;
}

function showModelNote() {
  $("video-model-note").textContent = selectedModel()?.note || "";
}
$("video-model").addEventListener("change", showModelNote);

function spitePreviewForSettings(s) {
  const useLive = settingsLoaded && $("text-mode") && $("extra-prompt");
  const videoModelId = useLive && $("video-model")?.value ? $("video-model").value : s.videoModel;
  const sec = s.videoModels?.find((m) => m.id === videoModelId)?.seconds || 8;
  return buildSpitePrompt({
    product: { name: "{{ชื่อสินค้า}}" },
    direction: useLive ? collectDirection() : (s.direction || {}),
    videoModel: videoModelId,
    videoSeconds: sec,
    extraPrompt: useLive ? $("extra-prompt").value : (s.extraPrompt || ""),
    textMode: useLive ? ($("text-mode").value || DEFAULT_TEXT_MODE) : (s.textMode || DEFAULT_TEXT_MODE),
  });
}

let imagePromptDirty = false;
function renderImagePrompt(s) {
  const box = $("image-prompt-box");
  if (!box) return;
  if (box.childElementCount && (imagePromptDirty || document.activeElement?.closest?.("#image-prompt-box"))) return;
  const preview = spitePreviewForSettings(s);
  const displayValue = s.imagePromptIsDefault ? preview.imagePrompt : (s.imagePrompt || "");
  const tag = el("span", { class: "tag", textContent: s.imagePromptIsDefault ? "AI_Spite (อัตโนมัติ)" : "แก้ไขแล้ว" });
  const area = el("textarea", { id: "prompt-image", rows: 8, value: displayValue, spellcheck: false });
  area.addEventListener("input", () => { imagePromptDirty = true; tag.textContent = "ยังไม่ได้บันทึก"; tag.className = "tag dirty"; });
  const save = el("button", { type: "button", class: "btn filled sm", textContent: "บันทึกรูปคนรีวิว" });
  save.addEventListener("click", () => act(save, "/api/settings", { imagePrompt: area.value }, () => {
    imagePromptDirty = false;
    snack("บันทึก prompt เจนรูปคนรีวิวแล้ว");
  }));
  const reset = el("button", { type: "button", class: "btn outlined sm", textContent: "คืนค่าเริ่มต้น" });
  reset.addEventListener("click", () => {
    if (!confirm("คืนค่า prompt เจนรูปคนรีวิวเป็นค่าเริ่มต้น (AI_Spite)?")) return;
    imagePromptDirty = false;
    act(reset, "/api/settings", { imagePrompt: null }, () => {
      box.replaceChildren();
      snack("คืนค่า prompt เจนรูปคนรีวิวแล้ว");
    });
  });
  box.replaceChildren(el("div", { class: "prompt-block" }, [
    el("div", { class: "row space" }, [el("label", { htmlFor: "prompt-image" }, el("h3", { textContent: "ขั้นเตรียมภาพ · เจนรูปคนรีวิวสินค้า (BELUGA)" })), tag]),
    area,
    el("div", { class: "row" }, [save, reset]),
  ]));
}

function renderPrompts(s) {
  renderImagePrompt(s);
  const box = $("prompts");
  if (box.childElementCount && (promptsDirty.some(Boolean) || document.activeElement?.closest?.("#prompts"))) return;
  const preview = spitePreviewForSettings(s);
  const spiteScenes = [preview.videoPrompt, preview.videoPromptPart2];
  box.replaceChildren(...s.scenePrompts.map((text, index) => {
    const id = `prompt-${index}`;
    const isDef = s.scenePromptIsDefault[index];
    const displayValue = isDef ? spiteScenes[index] : text;
    const tag = el("span", { class: "tag", textContent: isDef ? "AI_Spite (อัตโนมัติ)" : "แก้ไขแล้ว" });
    const area = el("textarea", { id, rows: 14, value: displayValue, spellcheck: false });
    area.addEventListener("input", () => { promptsDirty[index] = true; tag.textContent = "ยังไม่ได้บันทึก"; tag.className = "tag dirty"; });
    const save = el("button", { type: "button", class: "btn filled sm", textContent: "บันทึกฉากนี้" });
    save.addEventListener("click", () => act(save, "/api/settings", { scenePrompts: { [index]: area.value } }, () => {
      promptsDirty[index] = false;
      snack(`บันทึก prompt ฉาก ${index + 1} แล้ว`);
    }));
    const reset = el("button", { type: "button", class: "btn outlined sm", textContent: "คืนค่าเริ่มต้น" });
    reset.addEventListener("click", () => {
      if (!confirm(`คืนค่า prompt ฉาก ${index + 1} เป็นค่าเริ่มต้น (AI_Spite)?`)) return;
      promptsDirty[index] = false;
      act(reset, "/api/settings", { scenePrompts: { [index]: null } }, () => {
        box.replaceChildren();
        snack(`คืนค่า prompt ฉาก ${index + 1} แล้ว`);
      });
    });
    return el("div", { class: "prompt-block" }, [
      el("div", { class: "row space" }, [el("label", { htmlFor: id }, el("h3", { textContent: `ฉาก ${index + 1} · คลิป ${index + 1} (${s.videoModels.find((m) => m.id === s.videoModel)?.seconds || 8} วิ)` })), tag]),
      area,
      el("div", { class: "row" }, [save, reset]),
    ]);
  }));
}

$("run-form").addEventListener("submit", (event) => {
  event.preventDefault();
  act($("btn-save-run"), "/api/settings", {
    concurrency: Number($("concurrency").value),
    appendProductInfo: $("append-info").checked,
    generateReviewImage: $("generate-review-image").checked,
    useSpitePrompt: true,
    textMode: $("text-mode").value,
    direction: collectDirection(),
    extraPrompt: $("extra-prompt").value,
    videoModel: $("video-model").value,
  }, () => {
    settingsLoaded = false;
    $("image-prompt-box")?.replaceChildren();
    $("prompts").replaceChildren(); // prompt headings show the model's clip length
    renderSettings();
    snack("บันทึกการตั้งค่าแล้ว");
  });
});

$("btn-export-settings").addEventListener("click", () => act($("btn-export-settings"), "/api/settings/export", {}, (out) => {
  $("import-result").textContent = `บันทึกแล้ว → ${out.file}`;
  snack("บันทึกค่าเป็น .json แล้ว");
}));

$("btn-restore-folder-settings").addEventListener("click", () => act($("btn-restore-folder-settings"), "/api/settings/restore-from-folder", {}, () => {
  settingsLoaded = false;
  $("prompts").replaceChildren();
  renderSettings();
  $("import-result").textContent = "ดึงค่าจาก ShopFlowV1-settings.json ในโฟลเดอร์เดิมแล้ว";
  snack("กู้คืนการตั้งค่าจากโฟลเดอร์เดิมแล้ว");
}));

const PICK_HINT = "หน้าต่างจะเปิดที่ Downloads — เลือกโฟลเดอร์ ShopFlowV1 (ถ้ายังไม่มี กด “โฟลเดอร์ใหม่” แล้วตั้งชื่อ ShopFlowV1)";
$("btn-pick-folder").addEventListener("click", () => {
  snack(PICK_HINT);
  act($("btn-pick-folder"), "/api/reels/pick-folder", {}, (st) => {
    if (st.cancelled) return;
    void refreshFolderStatus();
    snack(`เลือกโฟลเดอร์ "${st.name}" แล้ว`);
  });
});

$("btn-settings-clear-trash").addEventListener("click", () => {
  if (!confirm("ลบวิดีโอที่โพสต์แล้วทั้งหมดในโฟลเดอร์ trash ทันที?")) return;
  act($("btn-settings-clear-trash"), "/api/reels/clear-trash", {}, (out) => {
    updateTrashButton(0);
    snack(`เคลียร์แคชแล้ว (${out.removed} คลิป)`);
  });
});

$("caption-prompt").addEventListener("input", () => {
  $("caption-prompt-tag").textContent = "ยังไม่ได้บันทึก";
  $("caption-prompt-tag").className = "tag dirty";
});

const PROVIDER_LABEL = { gemini: "Google Gemini", openai: "OpenAI", openrouter: "OpenRouter" };

function selectedCaptionProvider() {
  return document.querySelector('input[name="caption-provider"]:checked')?.value || "gemini";
}

/** Tick the provider and show only its key/model fields. */
function showCaptionProvider(provider) {
  for (const radio of document.querySelectorAll('input[name="caption-provider"]')) radio.checked = radio.value === provider;
  for (const box of document.querySelectorAll(".provider-fields")) box.hidden = box.dataset.provider !== provider;
}
for (const radio of document.querySelectorAll('input[name="caption-provider"]')) {
  radio.addEventListener("change", () => { showCaptionProvider(radio.value); $("caption-test-result").hidden = true; });
}

/** Every AI caption field in the form, as saved settings. */
function captionFormValues() {
  return {
    captionProvider: selectedCaptionProvider(),
    geminiApiKey: $("gemini-api-key").value,
    geminiModel: $("gemini-model").value,
    openaiApiKey: $("openai-api-key").value,
    openaiModel: $("openai-model").value,
    openrouterApiKey: $("openrouter-api-key").value,
    openrouterModel: $("openrouter-model").value,
  };
}

$("gemini-form").addEventListener("submit", (event) => {
  event.preventDefault();
  act($("btn-save-gemini"), "/api/settings", {
    ...captionFormValues(),
    captionPrompt: $("caption-prompt").value,
  }, (s) => {
    settingsLoaded = false;
    if (snapshot) snapshot.settings = s;
    renderSettings();
    snack(`บันทึกแล้ว — คิดแคปชั่นด้วย ${PROVIDER_LABEL[s.captionProvider] || "AI"}`);
  });
});

$("btn-test-caption").addEventListener("click", (event) => {
  const box = $("caption-test-result");
  box.hidden = false;
  box.className = "caption-test";
  box.textContent = `กำลังลองสร้างแคปชั่นด้วย ${PROVIDER_LABEL[selectedCaptionProvider()]}…`;
  const button = event.currentTarget;
  button.disabled = true;
  api("/api/caption/test", { ...captionFormValues(), captionPrompt: $("caption-prompt").value })
    .then((out) => { box.textContent = `✓ ${PROVIDER_LABEL[out.source] || out.source} · ${out.model}\n\n${out.caption}`; })
    .catch((error) => {
      box.className = "caption-test bad";
      box.textContent = `⚠️ API ไม่ตอบสนองหรือเงินหมด — ${error.message}\nตรวจ API Key, ยอดเงิน/โควตา และชื่อโมเดลอีกครั้ง`;
    })
    .finally(() => { button.disabled = false; });
});

$("btn-reset-caption-prompt").addEventListener("click", () => {
  if (!confirm("คืนค่าตัวอย่างแคปชั่นเป็นค่าเริ่มต้น?")) return;
  act($("btn-reset-caption-prompt"), "/api/settings", { captionPrompt: null }, (s) => {
    $("caption-prompt").value = s.captionPrompt || "";
    $("caption-prompt-tag").textContent = "ค่าเริ่มต้น";
    $("caption-prompt-tag").className = "tag";
    snack("คืนค่าตัวอย่างแคปชั่นแล้ว");
  });
});

$("btn-add-fb-page").addEventListener("click", () => {
  const pageId = $("fb-page-id").value.trim();
  const pageToken = $("fb-page-token").value.trim();
  if (!pageId || !pageToken) { snack("กรุณากรอก Facebook Page ID และ Page Access Token"); return; }
  act($("btn-add-fb-page"), "/api/fb-pages/add", { pageId, pageToken }, (out) => {
    $("fb-page-id").value = "";
    $("fb-page-token").value = "";
    $("fb-test-result").className = "ok-text";
    $("fb-test-result").textContent = `✓ เพิ่มเพจ ${out.page?.name || pageId} แล้ว — ตอนนี้กด “โพสต์ใหม่” ที่คลิปที่ไม่สำเร็จได้เลย`;
    snack(`เพิ่มเพจ "${out.page?.name || pageId}" แล้ว`);
  });
});

$("fb-form").addEventListener("submit", (event) => {
  event.preventDefault();
  act($("btn-save-fb"), "/api/settings", {
    fbIntervalMinutes: Number($("fb-interval-min").value),
    fbAfterPost: $("fb-after-post").value,
  }, () => {
    $("reels-interval-min").value = $("fb-interval-min").value;
    snack("บันทึกการตั้งค่าโพสต์แล้ว");
  });
});

$("btn-test-fb").addEventListener("click", () => {
  const button = $("btn-test-fb");
  const result = $("fb-test-result");
  button.disabled = true;
  result.className = "supporting";
  result.textContent = "กำลังทดสอบ…";
  api("/api/reels/test-fb", { fbPageId: $("fb-page-id").value, fbPageToken: $("fb-page-token").value })
    .then((out) => {
      result.className = "ok-text";
      result.textContent = `✓ เชื่อมต่อสำเร็จ: ${out.name} (${out.id})`;
      snack(`เชื่อมต่อเพจ "${out.name}" สำเร็จ`);
    })
    .catch((error) => {
      const info = fbErrorInfo(error.message);
      result.className = "err";
      result.textContent = info ? `✕ ${info.short} — ${info.hint}` : `✕ ${error.message}`;
      result.title = error.message;
    })
    .finally(() => { button.disabled = false; });
});

// ------------------------------------------------------------------ settings sidebar
const SETTINGS_SECTIONS = ["run", "ai", "folder", "prompts", "metaai-prompt", "backup", "log"];

function showSettingsSection(key) {
  const sec = SETTINGS_SECTIONS.includes(key) ? key : "run";
  for (const item of document.querySelectorAll(".set-nav-item")) {
    if (item.dataset.sec === sec) item.setAttribute("aria-current", "true"); else item.removeAttribute("aria-current");
  }
  for (const panel of document.querySelectorAll(".set-sec")) panel.hidden = panel.dataset.sec !== sec;
  try { localStorage.setItem("vso-settings-sec", sec); } catch { /* storage unavailable */ }
}
for (const item of document.querySelectorAll(".set-nav-item")) {
  item.addEventListener("click", () => { showSettingsSection(item.dataset.sec); $("main").scrollIntoView({ block: "start" }); });
}
try { showSettingsSection(localStorage.getItem("vso-settings-sec") || "run"); } catch { showSettingsSection("run"); }

/** Status pill in a section header + the dot in the sidebar. kind: ok | warn | "" */
function setSettingsStatus(key, kind, text) {
  const tag = $(`tag-${key}`);
  if (tag) { tag.hidden = !text; tag.textContent = text || ""; tag.className = `tag${kind ? ` ${kind}` : ""}`; }
  const dot = $(`st-${key}`);
  if (dot) dot.className = `st${kind ? ` ${kind}` : ""}`;
}

const AI_LABEL = { gemini: "Gemini", openai: "OpenAI", openrouter: "OpenRouter" };
function renderSettingsStatus() {
  const s = snapshot?.settings;
  if (!s) return;
  const model = (s.videoModels || []).find((m) => m.id === s.videoModel);
  setSettingsStatus("run", "ok", `${model?.label || s.videoModel} · ${s.concurrency} งาน`);
  const provider = s.captionProvider || "gemini";
  const key = { gemini: s.geminiApiKey, openai: s.openaiApiKey, openrouter: s.openrouterApiKey }[provider];
  setSettingsStatus("ai", key ? "ok" : "warn", key ? `เชื่อม ${AI_LABEL[provider]} แล้ว` : `${AI_LABEL[provider]} · ยังไม่ใส่ key`);
  const pages = s.fbPages || [];
  const fbLabel = pages.length > 1
    ? `เชื่อมแล้ว ${pages.length} เพจ`
    : pages.length === 1
      ? `เชื่อมเพจ ${pages[0].name || pages[0].id} แล้ว`
      : (s.fbPageId && s.fbPageToken ? (s.fbPageName ? `เชื่อมเพจ ${s.fbPageName} แล้ว` : "เชื่อมเพจแล้ว") : "ยังไม่ตั้งค่า");
  void fbLabel;
  const edited = (s.scenePromptIsDefault || []).filter((d) => !d).length;
  setSettingsStatus("prompts", "", edited ? `แก้ไขแล้ว ${edited} ฉาก` : "ค่าเริ่มต้น");
  const metaCustom = Boolean(s.metaAiPlanPrompt || s.metaAiScene1Prompt || s.metaAiScene2Prompt);
  const metaSlots = Math.min(10, Math.max(1, Number(s.metaAiConcurrency) || 2));
  setSettingsStatus("metaai-prompt", metaCustom ? "ok" : "", `${metaSlots} ช่อง · ${metaCustom ? "แก้ไข Prompt แล้ว" : "ค่าเริ่มต้น"}`);
}

// The folder pill follows the folder text, which several places update.
function renderFolderStatusPill() {
  const text = $("settings-folder-status").textContent || "";
  if (/ยังไม่ได้เลือก/.test(text)) setSettingsStatus("folder", "warn", "ยังไม่ได้เลือก");
  else if (/อนุญาต/.test(text)) setSettingsStatus("folder", "warn", "ต้องอนุญาตใหม่");
  else {
    const folderName = text.replace(/^โฟลเดอร์:\s*/, "").replace(/\s*\(.*\)$/, "").trim();
    setSettingsStatus("folder", "ok", folderName ? `เชื่อมโฟลเดอร์ ${folderName} แล้ว` : "พร้อมใช้งาน");
  }
}
new MutationObserver(renderFolderStatusPill).observe($("settings-folder-status"), { childList: true, characterData: true, subtree: true });
renderFolderStatusPill();

// ------------------------------------------------------------------ history
const dateFmt = new Intl.DateTimeFormat("th-TH", { dateStyle: "medium", timeStyle: "short" });
function renderHistory() {
  const rows = [...(snapshot?.history || [])].sort((a, b) => (b.startedAt || 0) - (a.startedAt || 0));
  const q = $("history-search").value.trim().toLowerCase();
  const shown = q ? rows.filter((r) => `${r.orderNumber} ${r.title} ${r.url}`.toLowerCase().includes(q)) : rows;
  const signature = JSON.stringify([q, shown.length, shown[0]?.jobId, shown.map((r) => r.title.length).join()]);
  const body = $("history-rows");
  if (body.dataset.sig === signature) return;
  body.dataset.sig = signature;
  $("history-count").textContent = rows.length ? `(${q ? `${shown.length} จาก ` : ""}${rows.length} ออเดอร์)` : "";
  body.replaceChildren(...shown.map((r) => el("tr", {}, [
    el("td", { class: "mono", textContent: r.orderNumber }),
    el("td", { textContent: r.title || "—" }),
    el("td", { class: "url" }, r.url ? el("a", { href: r.url, target: "_blank", rel: "noreferrer", textContent: r.url, title: r.url }) : "—"),
    el("td", { class: "nowrap", textContent: r.startedAt ? dateFmt.format(new Date(r.startedAt)) : "—" }),
  ])));
  $("btn-clear-history").disabled = !rows.length;
  $("history-empty").hidden = rows.length > 0;
  $("history-empty").textContent = "ยังไม่มีประวัติ — งานจะขึ้นที่นี่เมื่อกดเริ่ม";
  if (rows.length && !shown.length) { $("history-empty").hidden = false; $("history-empty").textContent = "ไม่พบรายการที่ค้นหา"; }
}
$("history-search").addEventListener("input", renderHistory);
$("btn-clear-history").addEventListener("click", (event) => {
  const count = snapshot?.history?.length || 0;
  if (!count || !confirm(`ล้างประวัติทั้งหมด ${count} ออเดอร์?
ลบแล้วกู้คืนไม่ได้ (งานในคิวและไฟล์วิดีโอไม่ถูกลบ)`)) return;
  // act() re-enables its button when done; reset the state after it.
  act(event.currentTarget, "/api/history/clear", {}, (out) => snack(`ล้างประวัติ ${out.cleared} ออเดอร์แล้ว`))
    .then(() => { $("btn-clear-history").disabled = !snapshot?.history?.length; });
});

// ------------------------------------------------------------------ log
function renderLog() {
  const box = $("log");
  const atBottom = box.scrollTop + box.clientHeight >= box.scrollHeight - 20;
  box.replaceChildren(...(snapshot?.log || []).map((entry) => el("div", { class: `log-line ${entry.level}` }, [
    el("time", { textContent: new Date(entry.ts).toLocaleTimeString("th-TH") }),
    el("span", { textContent: entry.message }),
  ])));
  if (atBottom) box.scrollTop = box.scrollHeight;
}
$("btn-clear-log").addEventListener("click", (e) => act(e.currentTarget, "/api/log/clear", {}));

// ------------------------------------------------------------------ flow (extension)
function renderFlow(status) {
  $("flow-dot").className = `dot ${status.flowReady ? "ok" : "warn"}`;
  $("flow-text").textContent = status.detail;
  $("btn-open-flow").hidden = Boolean(status.flowReady);
}
$("btn-open-flow").addEventListener("click", (e) => act(e.currentTarget, "/api/flow/open", {}, renderFlow));


// ------------------------------------------------------------------ import
$("import-file").addEventListener("change", async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const out = await api("/api/import", { text: await file.text() });
    $("import-result").textContent = out.settingsOnly ? "โหลดค่าจากไฟล์แล้ว" : `นำเข้าแล้ว ${out.added} งาน และค่าตั้งจากไฟล์`;
    settingsLoaded = false;
    $("prompts").replaceChildren();
    renderSettings();
    settingsLoaded = false;
  } catch (error) {
    $("import-result").textContent = error.message;
  }
  event.target.value = "";
});

// ------------------------------------------------------------------ reels waiting queue
const selectedReels = new Set();
let reelsItems = [];
let reelsPosted = []; // posted clips still in trash/ (last 24 h), for the timeline
let reelsTab = "all";
let previewUrl = "";
const reelThumbUrls = [];
let reelsRenderPending = false;

const REEL_STATUS = {
  ready: "พร้อมโพสต์",
  not_ready: "ยังไม่พร้อมโพสต์",
  waiting: "รอคิวโพสต์",
  posting: "กำลังโพสต์…",
  scheduled: "ตั้งเวลาแล้ว",
  posted: "โพสต์แล้ว",
  failed: "ไม่สำเร็จ",
};
const REEL_BADGE = { ready: "done", not_ready: "pending", waiting: "queued", posting: "running", scheduled: "running", posted: "pending", failed: "failed" };
const REEL_TABS = [
  { key: "all", label: "ทั้งหมด", match: () => true },
  { key: "ready", label: "พร้อมโพสต์", match: (s) => s === "ready" },
  { key: "not_ready", label: "ยังไม่พร้อมโพสต์", match: (s) => s === "not_ready" },
  { key: "scheduled", label: "ตั้งเวลา / กำลังโพสต์", match: (s) => s === "waiting" || s === "scheduled" || s === "posting" },
  { key: "failed", label: "ไม่สำเร็จ", match: (s) => s === "failed" },
];
const REEL_ORDER = { failed: 0, ready: 1, not_ready: 2, posting: 3, waiting: 4, scheduled: 5 };
const reelStatus = (item) => {
  const raw = item.status || "ready";
  if (raw === "ready" && !String(item.caption || "").trim()) return "not_ready";
  return raw;
};
const canSelectReel = (item) => ["ready", "not_ready", "failed"].includes(reelStatus(item));

let reelsProgress = { active: false };
let reelsProgressTimer = null;

function formatClock(ms) {
  return new Date(ms).toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" });
}

function dayLabel(ms) {
  const d = new Date(ms); d.setHours(0, 0, 0, 0);
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const diff = Math.round((d - today) / 86_400_000);
  if (diff === 0) return "วันนี้";
  if (diff === -1) return "เมื่อวาน";
  if (diff === 1) return "พรุ่งนี้";
  return d.toLocaleDateString("th-TH", { weekday: "short", day: "numeric", month: "short" });
}

/** Gap between clips of one page, in minutes: 1–1440 (no 0, so a page never hits Facebook's 10-posts-in-5-minutes limit). */
function intervalMinutesFrom(input) {
  return Math.max(1, Math.min(1440, Math.round(Number(input.value)) || 1));
}

/** Plan line under the selection bar: pages start together, clips of one page are `interval` apart. */
function renderReelsSchedulePreview() {
  const box = $("reels-schedule-preview");
  const picked = selectedItems();
  const paged = picked.filter((it) => !inLibrary(it));
  if (!paged.length) { box.hidden = picked.length === 0; box.textContent = picked.length ? "ℹ คลิปที่เลือกยังอยู่ในคลัง — ส่งเข้าเพจก่อนจึงจะโพสต์ได้" : ""; return; }
  const perPage = new Map();
  for (const it of paged) perPage.set(it.fbPageId, (perPage.get(it.fbPageId) || 0) + 1);
  const most = Math.max(...perPage.values());
  const over = [...perPage.entries()].filter(([, n]) => n > 10);
  const libN = picked.length - paged.length;
  const lib = libN ? `ℹ ${libN} คลิปยังอยู่ในคลัง จะไม่ถูกโพสต์ · ` : "";
  if (over.length) {
    box.textContent = `${lib}โพสต์ได้เพจละไม่เกิน 10 คลิปต่อครั้ง (${over.map(([id, n]) => `${findPage(id)?.name || id} ${n}`).join(", ")})`;
    $("btn-reels-publish").disabled = true;
    box.hidden = false;
    return;
  }
  const mode = $("reels-post-mode").value;
  const intervalMin = intervalMinutesFrom($("reels-interval-min"));
  let baseMs = Date.now();
  if (mode === "schedule" && $("reels-schedule-at").value) baseMs = new Date($("reels-schedule-at").value).getTime();
  const start = mode === "now" ? "ทันที" : formatClock(baseMs);
  const end = formatClock(baseMs + (most - 1) * intervalMin * 60_000);
  box.textContent = `${lib}⏰ ${perPage.size > 1 ? `${perPage.size} เพจเริ่มพร้อมกัน` : "เริ่ม"} ${start} · คลิปในเพจเดียวกันห่าง ${intervalMin} นาที${most > 1 ? ` · เสร็จประมาณ ${end}` : ""}`;
  box.hidden = false;
}

function renderReelsLiveStatus() {
  const box = $("reels-live-status");
  if (!reelsProgress?.active) {
    box.hidden = true;
    box.replaceChildren();
    if (reelsProgressTimer) { clearInterval(reelsProgressTimer); reelsProgressTimer = null; }
    return;
  }
  const { index, total, title, nextAt } = reelsProgress;
  let text;
  if (nextAt) {
    const remainSec = Math.max(0, Math.ceil((nextAt - Date.now()) / 1000));
    const min = Math.floor(remainSec / 60);
    const sec = remainSec % 60;
    text = `คลิปถัดไป "${title}" โพสต์ ${formatClock(nextAt)} (อีก ${min > 0 ? `${min} นาที ` : ""}${sec} วิ)`;
    if (!reelsProgressTimer) reelsProgressTimer = setInterval(renderReelsLiveStatus, 1000);
  } else {
    text = `กำลังอัปโหลด "${title}"…`;
    if (reelsProgressTimer) { clearInterval(reelsProgressTimer); reelsProgressTimer = null; }
  }
  const bar = el("span", { class: "prog" }, el("i"));
  bar.firstChild.style.width = `${Math.round(((index - (nextAt ? 1 : 0.5)) / total) * 100)}%`;
  box.replaceChildren(
    el("b", { textContent: `กำลังโพสต์ ${index}/${total}` }), bar,
    el("span", { class: "supporting small", textContent: text }),
    el("span", { class: "supporting small", textContent: "· ต้องเปิดแท็บนี้ไว้จนครบ" }),
  );
  box.hidden = false;
}

function clearReelThumbUrls() {
  while (reelThumbUrls.length) URL.revokeObjectURL(reelThumbUrls.pop());
}

function closeReelPreview() {
  const video = $("reels-preview-video");
  if (video) {
    video.pause();
    video.removeAttribute("src");
    video.load();
  }
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = ""; }
  const dlg = $("reels-video-dialog");
  if (dlg?.open) dlg.close();
}

async function openReelPreview(item) {
  try {
    closeReelPreview();
    const file = await readVideoFile(item.videoFile);
    previewUrl = URL.createObjectURL(file);
    $("reels-preview-title").textContent = `${item.productTitle || item.videoFile}`;
    $("reels-preview-video").src = previewUrl;
    $("reels-video-dialog").showModal();
    void $("reels-preview-video").play().catch(() => {});
  } catch (error) {
    snack(`เปิดวิดีโอไม่สำเร็จ: ${error.message}`);
  }
}

$("reels-video-dialog")?.addEventListener("close", () => {
  const video = $("reels-preview-video");
  if (video) { video.pause(); video.removeAttribute("src"); }
  if (previewUrl) { URL.revokeObjectURL(previewUrl); previewUrl = ""; }
});
$("reels-video-dialog")?.addEventListener("click", (e) => {
  if (e.target === $("reels-video-dialog")) closeReelPreview();
});

// Where the user is looking: "lib" (library = clips with no page), "all" (clips of
// every enabled page) or a page id.
let reelsView = "lib";
try { reelsView = localStorage.getItem("vso-reels-view") || "lib"; } catch { /* storage unavailable */ }
const reelsTabByView = {}; // remembered filter per view

/** Connected pages: settings.fbPages, or the older single-page setting. */
function connectedPages() {
  const st = snapshot?.settings || {};
  const pages = st.fbPages || [];
  if (pages.length) return pages;
  return st.fbPageId ? [{ id: st.fbPageId, name: st.fbPageName || st.fbPageId }] : [];
}
const activePages = () => connectedPages().filter((p) => !p.disabled);
const findPage = (id) => connectedPages().find((p) => p.id === id);
const PAGE_COLORS = ["#e8743b", "#3b6fe8", "#2e9e6a", "#c2417a", "#8a5cd6", "#d64f6b", "#c98a1c", "#1f9bb3", "#5e7d2b", "#4a5568"];
const pageColor = (id) => {
  const idx = connectedPages().findIndex((p) => p.id === id);
  return PAGE_COLORS[(idx < 0 ? 0 : idx) % PAGE_COLORS.length];
};
/** A clip is in the library while it has no page, or its page was removed. */
const inLibrary = (it) => !it.fbPageId || !findPage(it.fbPageId);
/** Clips of paused pages are hidden everywhere until the page is switched on again. */
const onActivePage = (it) => !inLibrary(it) && !findPage(it.fbPageId).disabled;
const libraryItems = () => reelsItems.filter(inLibrary);
const pageItems = (id) => reelsItems.filter((it) => (it.fbPageId || "") === id && onActivePage(it));
const allPageItems = () => reelsItems.filter(onActivePage);

const LIB_TABS = [
  { key: "all", label: "ทั้งหมด", match: () => true },
  { key: "ready", label: "พร้อมส่ง", match: (it) => Boolean(String(it.caption || "").trim()) },
  { key: "nocap", label: "ยังไม่มีแคปชั่น", match: (it) => !String(it.caption || "").trim() },
  { key: "uploaded", label: "อัปโหลดเอง", match: (it) => it.source === "uploaded" },
];
const PAGE_TABS = [
  { key: "all", label: "ทั้งหมด", match: () => true },
  { key: "ready", label: "พร้อมโพสต์", match: (it) => reelStatus(it) === "ready" },
  { key: "scheduled", label: "ตั้งเวลา / กำลังโพสต์", match: (it) => ["waiting", "scheduled", "posting"].includes(reelStatus(it)) },
  { key: "failed", label: "ไม่สำเร็จ", match: (it) => reelStatus(it) === "failed" },
];

function viewItems() {
  if (reelsView === "lib") return libraryItems();
  if (reelsView === "all") return allPageItems();
  return pageItems(reelsView);
}
const viewTabs = () => (reelsView === "lib" ? LIB_TABS : PAGE_TABS);
function currentTab() {
  const tabs = viewTabs();
  return tabs.find((t) => t.key === reelsTabByView[reelsView]) || tabs[0];
}

function shownReels() {
  const tab = currentTab();
  return viewItems().filter(tab.match)
    .sort((a, b) => (REEL_ORDER[reelStatus(a)] ?? 9) - (REEL_ORDER[reelStatus(b)] ?? 9) || (b.createdAt || 0) - (a.createdAt || 0));
}

function setReelsView(view) {
  reelsView = view;
  try { localStorage.setItem("vso-reels-view", view); } catch { /* storage unavailable */ }
  selectedReels.clear();
  renderReels(true);
}

function renderReelsRail() {
  const pages = activePages();
  if (reelsView !== "lib" && reelsView !== "all" && !pages.some((p) => p.id === reelsView)) reelsView = "lib";
  const bad = new Set(currentTokenFailures().map((it) => it.fbPageId || ""));
  const item = (key, icon, iconBg, name, count, extra = "", title = "") => {
    const b = el("button", { type: "button", class: `rail-item ${extra}`, "aria-current": String(reelsView === key), title }, [
      el("span", { class: "ic", textContent: icon, style: `background:${iconBg}` }),
      el("span", { class: "nm", textContent: name }),
      el("span", { class: "n", textContent: String(count) }),
    ]);
    b.addEventListener("click", () => setReelsView(key));
    return b;
  };
  const multi = el("button", { type: "button", class: "btn filled sm rail-multi", textContent: "🚀 โพสต์หลายเพจพร้อมกัน", disabled: !pages.length });
  multi.addEventListener("click", openMultiPost);
  const manage = el("button", { type: "button", class: "btn text sm", textContent: "⚙ จัดการเพจ" });
  manage.addEventListener("click", () => showView("pages"));
  const paused = connectedPages().filter((p) => p.disabled);
  // replaceChildren() would print a null as the text "null", so drop the empty slots.
  $("reels-rail").replaceChildren(...[
    item("lib", "📦", "var(--primary)", "คลังวิดีโอ", libraryItems().length, "rail-lib"),
    el("hr"),
    el("h3", { textContent: `เพจ (${pages.length})` }),
    pages.length ? multi : el("p", { class: "rail-note", textContent: "ยังไม่มีเพจ — เพิ่มที่ ตั้งค่าเพจ" }),
    pages.length ? item("all", "🎞", "var(--on-surface)", "วิดีโอทั้งหมด", allPageItems().length) : null,
    ...pages.map((p) => {
      const b = item(p.id, [...(p.name || p.id)][0] || "?", pageColor(p.id), p.name || p.id, pageItems(p.id).length,
        bad.has(p.id) ? "warn" : "", bad.has(p.id) ? "Token ของเพจนี้ใช้ไม่ได้" : "");
      b.append(el("span", { class: "st", "aria-hidden": "true" }));
      return b;
    }),
    paused.length ? el("p", { class: "rail-note", textContent: `ปิดใช้งานอยู่ ${paused.length} เพจ (ซ่อน): ${paused.map((p) => p.name || p.id).join(", ")}` }) : null,
    el("hr"),
    manage,
  ].filter(Boolean));
}

function renderReelsHead() {
  const lib = reelsView === "lib";
  const L = viewItems();
  const page = findPage(reelsView);
  $("reels-view-title").textContent = lib ? "📦 คลังวิดีโอ" : reelsView === "all" ? "🎞 วิดีโอทั้งหมด" : page?.name || "";
  $("reels-view-sub").textContent = lib ? `${L.length} คลิปที่ยังไม่ได้ส่งเข้าเพจ`
    : reelsView === "all" ? `${L.length} คลิปจาก ${new Set(L.map((it) => it.fbPageId)).size} เพจ` : `${L.length} คลิป`;
  $("btn-reels-multi").hidden = lib || !activePages().length;
  const step = lib ? 2 : 3;
  $("reels-steps").replaceChildren(...["1 คลังวิดีโอ", "2 ส่งเข้าเพจ", "3 โพสต์"].flatMap((t, i) => [
    el("span", { class: `stp${i + 1 === step ? " on" : ""}`, textContent: t }), i < 2 ? "→" : null,
  ]).filter(Boolean));

  // auto mode card (hidden: posting is handled via Slide-bar)
  const card = $("reels-auto-card");
  if (card) card.hidden = true;
}

function renderReelsTabs() {
  renderReelsRail();
  renderReelsHead();
  const L = viewItems();
  const cur = currentTab();
  $("reels-tabs").replaceChildren(...viewTabs().map((t) => {
    const b = el("button", { type: "button", "aria-pressed": String(cur.key === t.key) }, [t.label, el("span", { class: "n", textContent: String(L.filter(t.match).length) })]);
    b.addEventListener("click", () => { reelsTabByView[reelsView] = t.key; renderReels(true); });
    return b;
  }));
}

const selectedItems = () => reelsItems.filter((it) => selectedReels.has(it.jsonFile));

function fillPageSelect(sel, firstLabel, extra = []) {
  const prev = sel.value;
  sel.replaceChildren(
    el("option", { value: "", textContent: firstLabel }),
    ...extra.map((o) => el("option", { value: o.value, textContent: o.label })),
    ...activePages().map((p) => el("option", { value: p.id, textContent: p.name || p.id })),
  );
  if ([...sel.options].some((o) => o.value === prev)) sel.value = prev;
}

function updateReelsSelectionBar() {
  const selectable = shownReels().filter(canSelectReel);
  const count = selectedReels.size;
  const ticked = selectable.filter((it) => selectedReels.has(it.jsonFile)).length;
  const allCb = $("reels-select-all");
  allCb.disabled = selectable.length === 0;
  allCb.checked = selectable.length > 0 && ticked === selectable.length;
  allCb.indeterminate = ticked > 0 && ticked < selectable.length;

  $("reels-publish-bar").hidden = count === 0;
  $("reels-selected-count").textContent = `เลือก ${count} คลิป`;
  const picked = selectedItems();
  const libOnly = picked.length > 0 && picked.every(inLibrary);
  $("bar-send").hidden = !libOnly;
  $("bar-post").hidden = libOnly;
  const note = $("reels-schedule-preview");
  if (libOnly) {
    const ok = picked.filter((it) => String(it.caption || "").trim()).length;
    fillPageSelect($("reels-assign-target"), "เลือกเพจ…");
    $("btn-reels-random").textContent = `🎲 สุ่มเข้าทุกเพจ (${ok})`;
    $("btn-reels-random").disabled = !ok || !activePages().length;
    $("btn-reels-assign").disabled = !ok;
    note.hidden = ok === count;
    note.textContent = ok === count ? "" : `ℹ ${count - ok} คลิปยังไม่มีแคปชั่น จะยังไม่ถูกส่ง`;
    return;
  }
  fillPageSelect($("reels-move-target"), "ย้าย/ส่งเข้าเพจ…", [{ value: "__balanced__", label: "🎲 สุ่มเพจ" }]);
  const paged = picked.filter((it) => !inLibrary(it));
  const mode = $("reels-post-mode").value;
  $("btn-reels-publish").disabled = paged.length === 0;
  $("btn-reels-publish").textContent = mode === "schedule" ? `⏰ ตั้งเวลา ${paged.length} คลิป` : `🚀 โพสต์ ${paged.length} คลิป`;
  $("btn-reels-back").disabled = paged.length === 0;
  renderReelsSchedulePreview();
}


// ------------------------------------------------------------------ multi-page post
// Pick pages, take the oldest ready clips of each (N per page), every page starts together.
const MP = { pages: new Set(), per: 3, mode: "now", gap: 0, at: "" };
const readyOfPage = (id) => pageItems(id).filter((it) => reelStatus(it) === "ready");
const localInput = (ms) => new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

function openMultiPost() {
  const pages = activePages();
  if (!pages.length) { snack("ยังไม่มีเพจที่เปิดใช้งาน"); return; }
  const bad = new Set(currentTokenFailures().map((it) => it.fbPageId || ""));
  for (const id of [...MP.pages]) if (!pages.some((p) => p.id === id)) MP.pages.delete(id);
  if (!MP.pages.size) for (const p of pages) if (readyOfPage(p.id).length && !bad.has(p.id)) MP.pages.add(p.id);
  MP.gap = intervalMinutesFrom({ value: snapshot?.settings?.fbIntervalMinutes ?? 15 });
  closeReelPreview();
  renderMultiPost();
  $("multi-dialog").showModal();
}

function renderMultiPost() {
  const dlg = $("multi-dialog");
  const pages = activePages();
  const bad = new Set(currentTokenFailures().map((it) => it.fbPageId || ""));
  const per = Math.max(1, Math.min(10, Math.round(Number(MP.per)) || 1));
  const gap = Math.max(1, Math.round(Number(MP.gap)) || 1);
  const picked = pages.filter((p) => MP.pages.has(p.id));
  const plan = picked.map((p) => ({ p, n: Math.min(per, readyOfPage(p.id).length) })).filter((x) => x.n);
  const total = plan.reduce((a, x) => a + x.n, 0);
  const longest = Math.max(0, ...plan.map((x) => x.n));
  if (MP.mode === "schedule" && !MP.at) MP.at = localInput(Date.now() + 15 * 60_000);
  const startMs = MP.mode === "schedule" ? new Date(MP.at).getTime() : Date.now();
  const tooSoon = MP.mode === "schedule" && !(startMs >= Date.now() + 11 * 60_000);
  const endMs = startMs + Math.max(0, longest - 1) * gap * 60_000;

  const on = (node, type, fn) => { node.addEventListener(type, fn); return node; };
  const mode = on(el("select", { "aria-label": "รูปแบบการโพสต์" }, [
    el("option", { value: "now", textContent: "โพสต์เลย", selected: MP.mode === "now" }),
    el("option", { value: "schedule", textContent: "ตั้งเวลาเริ่ม", selected: MP.mode === "schedule" }),
  ]), "change", (e) => { MP.mode = e.target.value; renderMultiPost(); });
  const at = MP.mode === "schedule"
    ? on(el("input", { type: "datetime-local", value: MP.at, "aria-label": "เวลาเริ่ม" }), "change", (e) => { MP.at = e.target.value; renderMultiPost(); })
    : null;
  const perIn = on(el("input", { type: "number", min: "1", max: "10", value: String(per), "aria-label": "จำนวนคลิปต่อเพจ" }), "change", (e) => { MP.per = e.target.value; renderMultiPost(); });
  const gapIn = on(el("input", { type: "number", min: "1", max: "1440", value: String(gap), "aria-label": "ระยะห่างระหว่างคลิป (นาที)" }), "change", (e) => { MP.gap = intervalMinutesFrom(e.target); renderMultiPost(); });
  const all = on(el("input", { type: "checkbox" }), "change", (e) => {
    for (const p of pages) { if (e.target.checked && readyOfPage(p.id).length) MP.pages.add(p.id); else MP.pages.delete(p.id); }
    renderMultiPost();
  });
  const choosable = pages.filter((p) => readyOfPage(p.id).length);
  all.checked = choosable.length > 0 && choosable.every((p) => MP.pages.has(p.id));
  const close = on(el("button", { type: "button", class: "icon-btn", textContent: "✕", title: "ปิด" }), "click", () => dlg.close());
  const cancel = on(el("button", { type: "button", class: "btn outlined sm", textContent: "ยกเลิก" }), "click", () => dlg.close());
  const go = el("button", { type: "button", class: "btn filled", disabled: !total || tooSoon, textContent: `${MP.mode === "schedule" ? "⏰ ตั้งเวลา" : "🚀 โพสต์"} ${total} คลิป` });
  go.addEventListener("click", () => {
    const pageIds = plan.map((x) => x.p.id);
    dlg.close();
    snack(`${MP.mode === "schedule" ? "ตั้งเวลา" : "เริ่มโพสต์"} ${total} คลิป ใน ${pageIds.length} เพจพร้อมกันแล้ว`);
    api("/api/reels/publish-pages", { pageIds, perPage: per, mode: MP.mode, startAtMs: startMs, intervalMinutes: gap })
      .then((out) => {
        const ok = (out.results || []).filter((r) => r.ok).length;
        const fail = (out.results || []).length - ok;
        snack(fail ? `สำเร็จ ${ok} คลิป, ล้มเหลว ${fail} คลิป` : `ดำเนินการสำเร็จ ${ok} คลิป`);
      })
      .catch((error) => snack(error.message))
      .finally(() => void loadReels(false));
    setTimeout(() => void loadReels(false), 800);
  });

  const sum = total
    ? [el("b", { textContent: `${total} คลิป · ${plan.length} เพจ` }), el("br"),
      el("span", { textContent: tooSoon ? "⚠ ตั้งเวลาต้องห่างจากตอนนี้อย่างน้อย 11 นาที"
        : `เริ่มพร้อมกัน${MP.mode === "now" ? "ทันที" : ` ${dayLabel(startMs)} ${formatClock(startMs)}`} · เสร็จประมาณ ${formatClock(endMs)}` })]
    : el("span", { textContent: "เลือกอย่างน้อย 1 เพจที่มีคลิปพร้อมโพสต์" });

  $("multi-body").replaceChildren(
    el("div", { class: "cap-dialog-head" }, [el("h2", { id: "multi-title", textContent: "🚀 โพสต์หลายเพจพร้อมกัน" }), close]),
    el("div", { class: "mp-set" }, [
      mode, at,
      el("span", { class: "dot" }),
      el("label", { title: "หยิบคลิปพร้อมโพสต์ที่เก่าสุดก่อน · สูงสุด 10" }, ["เพจละ", perIn, "คลิป"]),
      el("span", { class: "dot" }),
      el("label", { title: "คลิปถัดไปในเพจเดียวกัน · ต่ำสุด 1 นาที" }, ["ห่าง", gapIn, "นาที"]),
    ]),
    el("div", { class: "mp-head" }, [
      el("b", { textContent: `เลือกเพจ (${picked.length}/${pages.length})` }),
      el("label", { class: "selall" }, [all, el("span", { textContent: "เลือกทุกเพจ" })]),
    ]),
    el("div", { class: "mp-list" }, pages.map((p) => {
      const r = readyOfPage(p.id).length;
      const will = MP.pages.has(p.id) ? Math.min(per, r) : 0;
      const cb = on(el("input", { type: "checkbox", checked: MP.pages.has(p.id) && r > 0, disabled: !r }), "change", (e) => {
        if (e.target.checked) MP.pages.add(p.id); else MP.pages.delete(p.id);
        renderMultiPost();
      });
      return el("label", { class: `mp-row${r ? "" : " dim"}`, title: bad.has(p.id) ? "Token ของเพจนี้ใช้ไม่ได้" : "" }, [
        cb,
        el("span", { class: "ic", textContent: [...(p.name || p.id)][0] || "?", style: `background:${pageColor(p.id)}` }),
        el("span", { class: "nm" }, [p.name || p.id, bad.has(p.id) ? el("span", { class: "warn-mark", textContent: " ⚠" }) : null]),
        el("span", { class: "will" }, r ? [will ? el("b", { textContent: String(will) }) : "0", ` / ${r} พร้อม`] : "ไม่มีคลิปพร้อม"),
      ]);
    })),
    el("div", { class: "mp-foot" }, [el("div", { class: "sum" }, sum), cancel, go]),
  );
}

/** Facebook errors people can act on, in Thai. Returns null for anything else. */
function fbErrorInfo(message) {
  const text = String(message || "");
  if (/session has expired|access token|OAuthException|code\W*190|token.*(expired|invalid)|หมดอายุ/i.test(text)) {
    return { kind: "token", short: "Token Facebook หมดอายุหรือใช้ไม่ได้", hint: "ใส่ Page Access Token ใหม่ที่หน้าตั้งค่า แล้วกด “โพสต์ใหม่”" };
  }
  if (/\(#(10|200)\)|permission|pages_manage_posts|publish_video/i.test(text)) {
    return { kind: "permission", short: "Token ไม่มีสิทธิ์โพสต์ลงเพจ", hint: "ต้องใช้ Page Access Token ของเพจนั้น (ไม่ใช่ User token) ที่มีสิทธิ์ pages_show_list, pages_read_engagement และ pages_manage_posts — วาง token ใหม่แล้วกด “＋ เพิ่มเพจ” ระบบจะแปลง User token เป็น Page token ให้เอง" };
  }
  return null;
}

function openFacebookSettings() {
  showView("pages");
  $("fb-page-token").focus();
}

/** Failed clips whose Facebook token error happened after the token was last changed. */
function currentTokenFailures() {
  // Each page has its own token: a clip's error only counts if it happened after
  // that page's token was last replaced.
  const s = snapshot?.settings;
  const pageSince = new Map((s?.fbPages || []).map((p) => [p.id, p.tokenUpdatedAt || 0]));
  return reelsItems.filter((it) => {
    if (reelStatus(it) !== "failed" || !fbErrorInfo(it.error)) return false;
    const since = pageSince.get(it.fbPageId || "") ?? (s?.fbTokenUpdatedAt || 0);
    return (it.updatedAt || it.postedAt || 0) > since;
  });
}

function renderFbStatus() {
  const s = snapshot?.settings;
  const chip = $("reels-fb-status");
  if (!s) { chip.textContent = ""; return; }
  const failures = currentTokenFailures();
  const pages = s.fbPages || [];
  const ready = (pages.length > 0 || Boolean(s.fbPageId && s.fbPageToken)) && !failures.length;
  chip.className = `fb-chip ${ready ? "ok" : "warn"}`;
  chip.textContent = ready
    ? (pages.length > 1 ? `f เปิดใช้งาน ${pages.filter((p) => !p.disabled).length}/${pages.length} เพจ` : `f เชื่อมเพจ ${pages[0]?.name || s.fbPageName || s.fbPageId} แล้ว`)
    : failures.length ? `f ${fbErrorInfo(failures[0].error).short} — แก้ไข` : "ยังไม่ได้ตั้งค่า Facebook — ไปที่ตั้งค่า";
  chip.style.cursor = "pointer";
  chip.onclick = ready ? () => showView("pages") : openFacebookSettings;
}

function renderTimeline() {
  const entries = [];
  for (const it of reelsItems) {
    const s = reelStatus(it);
    if (s === "posting") entries.push({ at: Date.now(), kind: "posting", it, note: "กำลังอัปโหลดไป Facebook" });
    else if ((s === "waiting" || s === "scheduled") && it.scheduledAt) {
      entries.push({ at: it.scheduledAt, kind: s, it, note: s === "scheduled" ? "ตั้งเวลาไว้ใน Facebook แล้ว" : "รอคิวในแอป — เปิดแท็บนี้ไว้" });
    }
  }
  for (const it of reelsPosted) entries.push({ at: it.postedAt, kind: "posted", it, note: "โพสต์แล้ว" });
  entries.sort((a, b) => a.at - b.at);

  const upcoming = entries.filter((e) => e.kind !== "posted").length;
  $("timeline-count").textContent = entries.length ? `รอโพสต์ ${upcoming} · โพสต์แล้ว ${entries.length - upcoming}` : "";
  const box = $("reels-timeline");
  if (!entries.length) {
    box.replaceChildren(el("p", { class: "tl-empty", textContent: "ยังไม่มีคลิปที่ตั้งเวลาไว้ หรือโพสต์ใน 24 ชม. ที่ผ่านมา" }));
    return;
  }
  const nodes = [];
  let lastDay = "";
  for (const e of entries) {
    const day = e.kind === "posting" ? "วันนี้" : dayLabel(e.at);
    if (day !== lastDay) { nodes.push(el("div", { class: "tl-day", textContent: day })); lastDay = day; }
    nodes.push(el("div", { class: `tl-item ${e.kind}` }, [
      el("div", { class: "time", textContent: e.kind === "posting" ? "ตอนนี้" : formatClock(e.at) }),
      el("div", { class: "name one-line", textContent: e.it.productTitle || e.it.videoFile, title: e.it.productTitle || e.it.videoFile }),
      el("div", { class: "meta", textContent: e.note }),
    ]));
  }
  box.replaceChildren(...nodes);
}

function reelThumb(item) {
  const fallbackJobImg = (snapshot?.jobs || []).find((j) =>
    j.product?.image && item.productTitle && j.product.title === item.productTitle,
  )?.product?.image || "";
  const fallbackUrl = item.productImageUrl || item.product?.image || fallbackJobImg;
  const btn = el("button", { type: "button", class: "vthumb", title: "ดูคลิป", "aria-label": `ดูคลิป ${item.productTitle || item.videoFile}` },
    el("span", { class: "play", textContent: "▶" }));
  btn.addEventListener("click", () => openReelPreview(item));
  const setImg = (src) => { btn.prepend(el("img", { src, alt: "", loading: "lazy" })); };
  if (item.imageFile) {
    readTempPicFile(item.imageFile).then((file) => {
      if (file) { const url = URL.createObjectURL(file); reelThumbUrls.push(url); setImg(url); } else if (fallbackUrl) setImg(fallbackUrl);
    }).catch(() => { if (fallbackUrl) setImg(fallbackUrl); });
  } else if (fallbackUrl) setImg(fallbackUrl);
  return btn;
}

function assignReels(jsonFiles, pageId, button) {
  const payload = pageId === "__balanced__" ? { jsonFiles, mode: "balanced" } : { jsonFiles, mode: "single", pageId: pageId || "" };
  act(button, "/api/reels/assign-pages", payload, (out) => {
    for (const jf of jsonFiles) selectedReels.delete(jf);
    void loadReels(false);
    const name = pageId && pageId !== "__balanced__" ? findPage(pageId)?.name || pageId : "";
    snack(!pageId ? `ส่งกลับคลัง ${out.updated} คลิปแล้ว` : name ? `ส่ง ${out.updated} คลิปเข้าเพจ ${name} แล้ว` : `สุ่มส่ง ${out.updated} คลิปเข้าเพจแล้ว`);
  });
}

function reelMenu(item) {
  const list = el("div", { class: "menu-list", role: "menu" });
  const add = (text, onClick, cls) => {
    const b = el("button", { type: "button", textContent: text, role: "menuitem", class: cls });
    b.addEventListener("click", () => { b.closest("details").open = false; onClick(b); });
    list.append(b);
  };
  const s = reelStatus(item);
  add("▶ ดูคลิป", () => openReelPreview(item));
  add("🔗 ใส่/เปลี่ยนลิงก์ Shopee", (b) => {
    const url = prompt("วางลิงก์สินค้า Shopee สำหรับคลิปนี้:", item.shopeeUrl || "");
    if (!url || !url.trim()) return;
    act(b, "/api/reels/set-shopee-link", { jsonFile: item.jsonFile, shopeeUrl: url.trim() }, () => {
      void loadReels(false);
      snack("ดึงข้อมูลสินค้าและสร้างแคปชั่นแล้ว");
    });
  });
  if (item.shopeeUrl) list.append(el("a", { href: item.shopeeUrl, target: "_blank", rel: "noopener", textContent: "ดูสินค้า ↗", role: "menuitem" }));
  add("✨ คิดแคปชั่นใหม่", (b) => regenCaption(item, b));
  if (!inLibrary(item) && !["posting", "waiting", "scheduled"].includes(s)) {
    const others = activePages().filter((p) => p.id !== item.fbPageId);
    if (others.length) {
      list.append(el("div", { class: "menu-hd", textContent: "ย้ายไปเพจอื่น" }));
      for (const p of others) add(`→ ${p.name || p.id}`, (b) => assignReels([item.jsonFile], p.id, b));
    }
    add("↩ ส่งกลับคลัง", (b) => assignReels([item.jsonFile], "", b));
  }
  if (s !== "posting" && s !== "waiting") {
    add("ลบคลิป", (b) => {
      if (!confirm(`ลบคลิป "${item.productTitle || item.videoFile}" และไฟล์ .json ออกจากโฟลเดอร์?`)) return;
      act(b, "/api/reels/delete", { jsonFile: item.jsonFile, videoFile: item.videoFile, imageFile: item.imageFile || "" }, () => {
        selectedReels.delete(item.jsonFile);
        void loadReels(false);
        snack("ลบไฟล์แล้ว");
      });
    }, "danger");
  }
  return el("details", { class: "menu" }, [
    el("summary", { textContent: "⋯", title: "เพิ่มเติม", "aria-label": `ตัวเลือกเพิ่มเติมของ ${item.productTitle || item.videoFile}` }),
    list,
  ]);
}

/** Main button of a library card: send to a random or chosen page. */
function reelSendMenu(item) {
  if (!String(item.caption || "").trim()) {
    return el("button", { type: "button", class: "btn outlined sm k-btn", disabled: true, textContent: "ยังไม่มีแคปชั่น", title: "ใส่ลิงก์ Shopee หรือเขียนแคปชั่นก่อนส่งเข้าเพจ" });
  }
  const pages = activePages();
  if (!pages.length) {
    const b = el("button", { type: "button", class: "btn outlined sm k-btn", textContent: "เพิ่มเพจก่อน" });
    b.addEventListener("click", () => showView("pages"));
    return b;
  }
  const list = el("div", { class: "menu-list", role: "menu" });
  const add = (text, pageId) => {
    const b = el("button", { type: "button", role: "menuitem", textContent: text });
    b.addEventListener("click", () => { b.closest("details").open = false; assignReels([item.jsonFile], pageId, b); });
    list.append(b);
  };
  add("🎲 สุ่มเพจ (เพจที่คลิปน้อยสุด)", "__balanced__");
  list.append(el("div", { class: "menu-hd", textContent: "หรือเลือกเพจ" }));
  for (const p of pages) add(p.name || p.id, p.id);
  return el("details", { class: "menu send" }, [el("summary", { class: "btn filled sm k-btn", textContent: "ส่งเข้าเพจ ▾" }), list]);
}

function regenCaption(item, button) {
  act(button, "/api/reels/regen-caption", { jsonFile: item.jsonFile }, (updated) => {
    item.caption = updated.caption;
    if (captionItem?.jsonFile === item.jsonFile) { $("caption-dialog-text").value = item.caption || ""; updateCaptionCount(); }
    renderReels(true);
    snack("สร้างแคปชั่นใหม่และบันทึกแล้ว");
  });
}

// ------------------------------------------------------------------ caption pop-up
let captionItem = null; // the clip shown in the caption pop-up
let captionEditing = false;
const canEditCaption = (item) => ["ready", "failed"].includes(reelStatus(item));

function updateCaptionCount() {
  $("caption-dialog-count").textContent = `${$("caption-dialog-text").value.length} ตัวอักษร`;
}

function setCaptionEditing(on) {
  captionEditing = on;
  const box = $("caption-dialog-text");
  box.readOnly = !on;
  box.classList.toggle("editing", on);
  const editable = canEditCaption(captionItem);
  $("caption-edit").hidden = on || !editable;
  $("caption-regen").hidden = on || !editable;
  $("caption-copy").hidden = on;
  $("caption-close").hidden = on;
  $("caption-cancel").hidden = !on;
  $("caption-save").hidden = !on;
  if (on) { box.focus(); box.setSelectionRange(box.value.length, box.value.length); }
}

function openCaptionDialog(item) {
  captionItem = item;
  const s = reelStatus(item);
  $("caption-dialog-title").textContent = item.productTitle || item.videoFile;
  $("caption-dialog-note").textContent = canEditCaption(item)
    ? ""
    : s === "posted" ? "คลิปนี้โพสต์แล้ว — ดูได้อย่างเดียว"
      : "คลิปนี้ตั้งเวลา/กำลังโพสต์แล้ว แก้แคปชั่นตอนนี้จะไม่เปลี่ยนโพสต์ จึงดูได้อย่างเดียว";
  $("caption-dialog-note").hidden = canEditCaption(item);
  $("caption-dialog-text").value = item.caption || "";
  $("caption-dialog-state").textContent = "";
  updateCaptionCount();
  setCaptionEditing(false);
  $("caption-dialog").showModal();
}

/** Close the pop-up; asks first when there are unsaved edits. */
function closeCaptionDialog() {
  if (captionEditing && $("caption-dialog-text").value !== (captionItem?.caption || "")
    && !confirm("ยังไม่ได้บันทึกแคปชั่นที่แก้ ปิดโดยไม่บันทึก?")) return false;
  setCaptionEditing(false);
  $("caption-dialog").close();
  captionItem = null;
  return true;
}

$("caption-dialog-text").addEventListener("input", () => { updateCaptionCount(); $("caption-dialog-state").textContent = ""; });
$("caption-edit").addEventListener("click", () => setCaptionEditing(true));
$("caption-cancel").addEventListener("click", () => {
  $("caption-dialog-text").value = captionItem?.caption || "";
  updateCaptionCount();
  setCaptionEditing(false);
});
$("caption-save").addEventListener("click", (event) => {
  const item = captionItem;
  if (!item) return;
  const caption = $("caption-dialog-text").value;
  act(event.currentTarget, "/api/reels/update-caption", { jsonFile: item.jsonFile, caption }, (updated) => {
    item.caption = updated?.caption ?? caption;
    setCaptionEditing(false);
    $("caption-dialog-state").textContent = "✓ บันทึกแล้ว";
    renderReels(true);
    snack("บันทึกแคปชั่นแล้ว");
  });
});
$("caption-regen").addEventListener("click", (event) => { if (captionItem) regenCaption(captionItem, event.currentTarget); });
$("caption-copy").addEventListener("click", () => {
  navigator.clipboard.writeText($("caption-dialog-text").value).then(() => snack("คัดลอกแคปชั่นแล้ว"), () => snack("คัดลอกไม่สำเร็จ"));
});
$("caption-close").addEventListener("click", closeCaptionDialog);
$("caption-x").addEventListener("click", closeCaptionDialog);
// Esc: keep the pop-up open if the user chooses not to drop unsaved edits.
$("caption-dialog").addEventListener("cancel", (event) => { event.preventDefault(); closeCaptionDialog(); });
// Click on the dark backdrop closes too.
$("caption-dialog").addEventListener("click", (event) => {
  if (event.target !== $("caption-dialog")) return;
  const r = $("caption-dialog").getBoundingClientRect();
  const inside = event.clientX >= r.left && event.clientX <= r.right && event.clientY >= r.top && event.clientY <= r.bottom;
  if (!inside) closeCaptionDialog();
});

function reelCaptionButton(item) {
  const b = el("button", { type: "button", class: "btn outlined sm", textContent: "📝 แคปชั่น", title: "ดู / แก้ไขแคปชั่น" });
  b.addEventListener("click", () => openCaptionDialog(item));
  return b;
}

/** Every card gets a same-width main button so footers line up; disabled when the clip cannot be posted now. */
function reelPrimary(item) {
  const s = reelStatus(item);
  if (s === "ready" || s === "failed") {
    const b = el("button", { type: "button", class: "btn filled sm k-btn", textContent: s === "failed" ? "↻ โพสต์ใหม่" : "🚀 โพสต์" });
    b.addEventListener("click", () => {
      closeReelPreview();
      act(b, "/api/reels/publish", { jsonFiles: [item.jsonFile], mode: "now", intervalMinutes: 0 }, (out) => {
        const res = out?.results?.[0];
        selectedReels.delete(item.jsonFile);
        void loadReels(false);
        snack(res?.ok ? "โพสต์ Reel สำเร็จ" : `โพสต์ไม่สำเร็จ: ${res?.error || "เกิดข้อผิดพลาด"}`);
      });
    });
    return b;
  }
  const label = { not_ready: "ยังไม่พร้อม", posting: "กำลังโพสต์…", waiting: "รอคิว", scheduled: "ตั้งเวลาแล้ว", posted: "โพสต์แล้ว" }[s] || REEL_STATUS[s] || s;
  return el("button", { type: "button", class: "btn outlined sm k-btn", textContent: label, disabled: true, title: s === "not_ready" ? "ต้องมีแคปชั่นก่อนโพสต์" : "" });
}

function reelAgo(ms) {
  if (!ms) return "";
  const min = Math.max(0, Math.round((Date.now() - ms) / 60_000));
  if (min < 1) return "เมื่อสักครู่";
  if (min < 60) return `${min} นาทีที่แล้ว`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} ชม.ที่แล้ว`;
  return `${dayLabel(ms)} ${formatClock(ms)}`;
}

/** The one status line every card has, so cards keep the same rows. */
function reelStatusLine(item) {
  const s = reelStatus(item);
  if (s === "failed") {
    const fbErr = fbErrorInfo(item.error);
    if (fbErr) {
      const fix = el("button", { type: "button", class: "link-btn", textContent: "แก้ไข →" });
      fix.addEventListener("click", openFacebookSettings);
      return el("div", { class: "k-line err", title: item.error }, [`⚠ ${fbErr.short} `, fix]);
    }
    return el("div", { class: "k-line err", textContent: `⚠ ${item.error || "โพสต์ไม่สำเร็จ"}`, title: item.error || "" });
  }
  if (s === "posting") return el("div", { class: "k-line info", textContent: "⏳ กำลังอัปโหลดไป Facebook" });
  if ((s === "waiting" || s === "scheduled") && item.scheduledAt) {
    return el("div", { class: "k-line", textContent: `⏰ จะโพสต์ ${dayLabel(item.scheduledAt)} ${formatClock(item.scheduledAt)} · ${s === "scheduled" ? "ตั้งเวลาใน Facebook แล้ว" : "รอคิวในแอป"}` });
  }
  const lib = inLibrary(item);
  if (s === "not_ready") return el("div", { class: "k-line", textContent: lib && item.source === "uploaded" ? "อัปโหลดเอง · ใส่ลิงก์ Shopee เพื่อสร้างแคปชั่น" : "ใส่ลิงก์ Shopee หรือเขียนแคปชั่นก่อน" });
  if (lib && item.source === "uploaded") return el("div", { class: "k-line", textContent: "อัปโหลดเอง · ต้องส่งเข้าเพจเอง" });
  const ago = reelAgo(item.createdAt);
  return el("div", { class: "k-line", textContent: ago ? `${lib ? "เข้าคลังเมื่อ" : "สร้างเมื่อ"} ${ago}` : item.videoFile, title: item.videoFile });
}

function reelCard(item) {
  const s = reelStatus(item);
  const isSelected = selectedReels.has(item.jsonFile);

  const media = el("div", { class: "vthumb-wrap" }, reelThumb(item));
  if (canSelectReel(item)) {
    const cb = el("input", { type: "checkbox", class: "reel-select", checked: isSelected, "aria-label": `เลือกคลิป ${item.productTitle || item.videoFile}` });
    cb.addEventListener("change", () => {
      if (cb.checked) selectedReels.add(item.jsonFile); else selectedReels.delete(item.jsonFile);
      cb.closest(".reel-card")?.classList.toggle("selected", cb.checked);
      updateReelsSelectionBar();
    });
    media.append(el("label", { class: "pick", title: "เลือกคลิปนี้" }, cb));
  }

  let bodyMain;
  if (!item.shopeeUrl && !item.caption) {
    const linkInput = el("input", { type: "url", placeholder: "วางลิงก์ Shopee เพื่อดึงข้อมูล + สร้างแคปชั่น…", "aria-label": "ลิงก์ Shopee" });
    const linkBtn = el("button", { type: "button", class: "btn tonal sm", textContent: "ดึงข้อมูล" });
    const submitLink = () => {
      const url = linkInput.value.trim();
      if (!url) { snack("กรุณาวางลิงก์สินค้า Shopee"); return; }
      act(linkBtn, "/api/reels/set-shopee-link", { jsonFile: item.jsonFile, shopeeUrl: url }, () => {
        void loadReels(false);
        snack("ดึงข้อมูลสินค้าและสร้างแคปชั่นแล้ว");
      });
    };
    linkBtn.addEventListener("click", submitLink);
    linkInput.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); submitLink(); } });
    bodyMain = el("div", { class: "k-link" }, [linkInput, linkBtn]);
  } else {
    const capPreview = el("button", { type: "button", class: "cap-preview", textContent: item.caption || "(ยังไม่มีแคปชั่น)", title: "ดูแคปชั่นเต็ม" });
    capPreview.addEventListener("click", () => openCaptionDialog(item));
    bodyMain = el("div", { class: "k-cap" }, capPreview);
  }

  const lib = inLibrary(item);
  const page = lib ? null : findPage(item.fbPageId);
  // In "all videos" every card names its page (with the page's colour).
  const where = reelsView === "all" && page
    ? el("span", { class: "tag loc", title: `เพจ: ${page.name || page.id}` }, [el("i", { style: `background:${pageColor(page.id)}` }), page.name || page.id])
    : null;
  const meta = el("div", { class: "k-meta" }, [
    el("span", { class: `badge ${REEL_BADGE[s] || "pending"}`, textContent: lib && s === "ready" ? "พร้อมส่งเข้าเพจ" : lib && s === "not_ready" ? "ยังไม่มีแคปชั่น" : REEL_STATUS[s] || s }),
    where,
    item.source === "uploaded" ? el("span", { class: "tag", textContent: "อัปโหลดเอง" }) : null,
  ]);

  return el("article", { class: `reel-card${isSelected ? " selected" : ""}`, role: "listitem", "data-json": item.jsonFile }, [
    media,
    el("div", { class: "body" }, [
      el("div", { class: "k-title", textContent: item.productTitle || item.videoFile, title: `${item.productTitle || ""}
${item.videoFile}`.trim() }),
      meta,
      reelStatusLine(item),
      bodyMain,
      el("span"),
      el("div", { class: "k-foot" }, [reelCaptionButton(item), el("span", { class: "grow" }), reelMenu(item), lib ? reelSendMenu(item) : reelPrimary(item)]),
    ]),
  ]);
}

/** Rebuild the page; postponed while a caption is being typed so focus is not lost. */
function renderReels(force = false) {
  renderFbStatus();
  renderReelsTabs();
  renderTimeline();
  const valid = new Set(reelsItems.filter(canSelectReel).map((it) => it.jsonFile));
  for (const jf of [...selectedReels]) if (!valid.has(jf)) selectedReels.delete(jf);
  if (!force && document.activeElement?.closest?.("#reels-list textarea")) { reelsRenderPending = true; updateReelsSelectionBar(); return; }
  if (!force && document.querySelector("#reels-list details.menu[open]")) { reelsRenderPending = true; updateReelsSelectionBar(); return; }
  reelsRenderPending = false;

  clearReelThumbUrls();
  const shown = shownReels();
  $("reels-list").replaceChildren(...shown.map(reelCard));
  $("reels-empty").hidden = shown.length > 0;
  $("reels-empty-text").textContent = !reelsItems.length
    ? "เลือกโฟลเดอร์ด้านบน เมื่อสร้างวิดีโอเสร็จ ระบบจะเซฟ .mp4 + .json พร้อมแคปชั่นมาที่นี่อัตโนมัติ"
    : viewItems().length ? "ไม่มีคลิปในหมวดนี้ ลองเลือกตัวกรองอื่น"
      : reelsView === "lib" ? (snapshot?.settings?.autoAssignPages ? "คลังว่าง — คลิปใหม่ถูกส่งเข้าเพจอัตโนมัติแล้ว" : "คลังว่าง — คลิปที่สร้างเสร็จจะมาอยู่ที่นี่")
        : "เพจนี้ยังไม่มีคลิป — ไปที่ 📦 คลังวิดีโอ แล้วกด “ส่งเข้าเพจ”";
  updateReelsSelectionBar();
}

let reelsSyncing = false;
/** Read the reels folder. `sync` also picks up .mp4 files dropped in by hand (like the ↻ button). */
async function loadReels(requestPermission = false, sync = false) {
  if (sync && reelsSyncing) return;
  if (sync) reelsSyncing = true;
  try {
    const before = reelsItems.length;
    const out = await api("/api/reels/list", { requestPermission, sync });
    reelsItems = out.items || [];
    if (sync && before && reelsItems.length > before) snack(`พบคลิปใหม่ ${reelsItems.length - before} คลิปในโฟลเดอร์`);
    reelsPosted = out.posted || [];
    updateTrashButton(out.trashCount);
    const st = out.status || { configured: false, permission: "none" };
    const text = !st.configured
      ? "ยังไม่ได้เลือกโฟลเดอร์"
      : st.permission === "granted"
        ? `${st.name} · ${reelsItems.length} คลิป${st.bridge ? " (ซิงก์เรียลไทม์)" : " (ยังไม่เปิด start-bridge.bat)"}`
        : `${st.name} (ต้องกดอนุญาตเข้าถึงอีกครั้ง)`;
    $("reels-folder-status").textContent = text;
    $("settings-folder-status").textContent = !st.configured ? text : `โฟลเดอร์: ${st.name}${st.permission === "granted" ? " (พร้อมใช้งาน)" : " (ต้องกดอนุญาตเข้าถึงอีกครั้ง)"}`;
    $("btn-reels-grant").hidden = !(st.configured && st.permission !== "granted");
    const sig = reelsItems.map((c) => `${c.jsonFile}|${c.caption || ""}|${c.status || ""}`).join("\n");
    if (sync || sig !== loadReels.lastSig || !reelsItems.length) {
      loadReels.lastSig = sig;
      renderReels();
    }
  } catch (error) {
    snack(error.message);
  } finally {
    if (sync) reelsSyncing = false;
  }
}
// Coming back to this tab while on รอโพสต์: rescan the folder.
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && !$("view-reels").hidden) void loadReels(false, true);
});

$("btn-reels-pick").addEventListener("click", () => {
  snack(PICK_HINT);
  act($("btn-reels-pick"), "/api/reels/pick-folder", {}, (st) => {
    if (st.cancelled) return;
    void loadReels(true);
    snack(`ใช้โฟลเดอร์ "${st.name}" แล้ว`);
  });
});
$("btn-reels-grant").addEventListener("click", () => loadReels(true));
$("btn-reels-sync").addEventListener("click", () => act($("btn-reels-sync"), "/api/reels/sync", {}, (out) => {
  reelsItems = out.items || [];
  reelsPosted = out.posted || reelsPosted;
  updateTrashButton(out.trashCount);
  renderReels(true);
  snack(out.added ? `นำเข้าคลิปใหม่ ${out.added} คลิปแล้ว` : "รีเฟรชแล้ว — ไม่พบ .mp4 ใหม่");
}));
$("btn-reels-close-preview").addEventListener("click", closeReelPreview);

$("btn-reels-toggle-upload").addEventListener("click", () => {
  $("reels-upload-files").click();
});

$("reels-upload-files").addEventListener("change", () => {
  const files = [...($("reels-upload-files").files || [])];
  if (!files.length) return;
  act($("btn-reels-toggle-upload"), "/api/reels/upload", { files }, (out) => {
    $("reels-upload-files").value = "";
    reelsView = "lib";
    reelsTabByView.lib = "uploaded";
    void loadReels(false);
    snack(`เพิ่มวิดีโอเข้าหน้ารอโพสต์แล้ว ${out.added} คลิป`);
  });
});

const captionedSelected = () => selectedItems().filter((it) => String(it.caption || "").trim()).map((it) => it.jsonFile);
$("btn-reels-random").addEventListener("click", () => {
  const jsonFiles = captionedSelected();
  if (jsonFiles.length) assignReels(jsonFiles, "__balanced__", $("btn-reels-random"));
});
$("btn-reels-assign").addEventListener("click", () => {
  const jsonFiles = captionedSelected();
  const pageId = $("reels-assign-target").value;
  if (!pageId) { snack("เลือกเพจก่อน"); return; }
  if (jsonFiles.length) assignReels(jsonFiles, pageId, $("btn-reels-assign"));
});
$("reels-move-target").addEventListener("change", (e) => {
  const pageId = e.target.value;
  const jsonFiles = selectedItems().map((it) => it.jsonFile);
  e.target.value = "";
  if (pageId && jsonFiles.length) assignReels(jsonFiles, pageId, $("btn-reels-back"));
});
$("btn-reels-back").addEventListener("click", () => {
  const jsonFiles = selectedItems().filter((it) => !inLibrary(it)).map((it) => it.jsonFile);
  if (jsonFiles.length) assignReels(jsonFiles, "", $("btn-reels-back"));
});
$("reels-auto-assign").addEventListener("change", (e) => {
  const enabled = e.target.checked;
  if (enabled && !activePages().length) { e.target.checked = false; snack("ยังไม่มีเพจที่เปิดใช้งาน — เพิ่มเพจที่ ตั้งค่าเพจ ก่อน"); return; }
  e.target.disabled = true;
  api("/api/reels/auto-assign", { enabled })
    .then((out) => { snack(enabled ? (out.assigned ? `เปิดส่งอัตโนมัติแล้ว — ส่ง ${out.assigned} คลิปเข้าเพจ` : "เปิดส่งเข้าเพจอัตโนมัติแล้ว") : "ปิดส่งเข้าเพจอัตโนมัติแล้ว"); void loadReels(false); })
    .catch((error) => { e.target.checked = !enabled; snack(error.message); })
    .finally(() => { e.target.disabled = false; });
});
$("btn-reels-multi").addEventListener("click", () => openMultiPost());

$("btn-reels-regen-selected").addEventListener("click", () => {
  const jsonFiles = [...selectedReels];
  if (!jsonFiles.length) return;
  act($("btn-reels-regen-selected"), "/api/reels/regen-many", { jsonFiles }, (out) => {
    void loadReels(false);
    snack(out.failed ? `คิดแคปชั่นใหม่สำเร็จ ${out.ok} คลิป, ไม่สำเร็จ ${out.failed} คลิป` : `คิดแคปชั่นใหม่ให้ ${out.ok} คลิปแล้ว`);
  });
});

$("reels-select-all").addEventListener("change", (event) => {
  for (const it of shownReels().filter(canSelectReel)) {
    if (event.target.checked) selectedReels.add(it.jsonFile); else selectedReels.delete(it.jsonFile);
  }
  for (const card of document.querySelectorAll("#reels-list .reel-card")) {
    const on = selectedReels.has(card.dataset.json);
    card.classList.toggle("selected", on);
    const box = card.querySelector(".reel-select");
    if (box) box.checked = on;
  }
  updateReelsSelectionBar();
});

$("btn-reels-clear-selection").addEventListener("click", () => {
  selectedReels.clear();
  renderReels(true);
});

$("btn-reels-delete-selected").addEventListener("click", () => {
  const targets = reelsItems.filter((it) => selectedReels.has(it.jsonFile));
  if (!targets.length) return;
  if (!confirm(`ลบ ${targets.length} คลิปที่เลือก (รวม .mp4, .json และรูปใน temp_pic) ออกจากโฟลเดอร์?`)) return;
  act($("btn-reels-delete-selected"), "/api/reels/delete-many", {
    items: targets.map((it) => ({ jsonFile: it.jsonFile, videoFile: it.videoFile, imageFile: it.imageFile || "" })),
  }, (out) => {
    selectedReels.clear();
    void loadReels(false);
    snack(`ลบแล้ว ${out.deleted} คลิป`);
  });
});

$("reels-post-mode").addEventListener("change", () => {
  const isSchedule = $("reels-post-mode").value === "schedule";
  $("reels-schedule-at").hidden = !isSchedule;
  if (isSchedule && !$("reels-schedule-at").value) {
    const d = new Date(Date.now() + 15 * 60_000);
    const local = new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    $("reels-schedule-at").value = local;
  }
  updateReelsSelectionBar();
});
$("reels-schedule-at").addEventListener("input", renderReelsSchedulePreview);
$("reels-interval-min").addEventListener("input", renderReelsSchedulePreview);
$("reels-interval-min").addEventListener("change", (e) => { e.target.value = intervalMinutesFrom(e.target); renderReelsSchedulePreview(); });
$("fb-interval-min").addEventListener("change", (e) => { e.target.value = intervalMinutesFrom(e.target); });

$("btn-reels-publish").addEventListener("click", () => {
  closeReelPreview();
  const mode = $("reels-post-mode").value;
  let startAtMs = Date.now();
  if (mode === "schedule") {
    const val = $("reels-schedule-at").value;
    if (!val) { snack("กรุณาเลือกวันและเวลาที่ต้องการโพสต์"); return; }
    startAtMs = new Date(val).getTime();
  }
  const intervalMinutes = intervalMinutesFrom($("reels-interval-min"));
  const jsonFiles = selectedItems().filter((it) => !inLibrary(it)).map((it) => it.jsonFile);
  if (!jsonFiles.length) return;
  act($("btn-reels-publish"), "/api/reels/publish", { jsonFiles, mode, startAtMs, intervalMinutes }, (out) => {
    const okCount = (out.results || []).filter((r) => r.ok).length;
    const failCount = (out.results || []).length - okCount;
    selectedReels.clear();
    void loadReels(false);
    snack(failCount ? `สำเร็จ ${okCount} คลิป, ล้มเหลว ${failCount} คลิป` : `ดำเนินการสำเร็จ ${okCount} คลิป`);
  });
});

// ------------------------------------------------------------------ live state
backend.subscribe((type, data) => {
  if (type === "flow") return renderFlow(data);
  if (type === "reels-progress") {
    reelsProgress = data || { active: false };
    renderReelsLiveStatus();
    return;
  }
  if (event === "caption-api-error") {
    const dlg = $("caption-api-dialog");
    $("caption-api-error-detail").textContent = `${data?.orderNumber ? `[${data.orderNumber}] ` : ""}${data?.error || ""}`;
    if (dlg && !dlg.open) dlg.showModal();
    snack("⚠️ API ไม่ตอบสนองหรือเงินหมด");
    return;
  }
  snapshot = data;
  renderJobs();
  renderSettings();
  renderSettingsStatus();
  renderHistory();
  renderLog();
  if (!$("view-reels").hidden) void loadReels(false);
});
// Links pasted in the toolbar popup arrive as #add=<text>: queue them once.
function takeLinksFromHash() {
  const match = /^#add=(.*)$/s.exec(location.hash);
  if (!match) return;
  history.replaceState(null, "", location.pathname);
  let text = "";
  try { text = decodeURIComponent(match[1]); } catch { return; }
  if (!text.trim()) return;
  showView("create");
  api("/api/jobs", { text })
    .then((out) => snack(out.added ? `เพิ่ม ${out.added} งานจาก popup แล้ว — กำลังดึงรายละเอียดสินค้า` : "ไม่พบลิงก์ Shopee ใหม่"))
    .catch((error) => snack(error.message));
}
window.addEventListener("hashchange", takeLinksFromHash);
backend.start()
  .then(takeLinksFromHash)
  .catch((error) => snack(`เปิดข้อมูลไม่สำเร็จ: ${error.message}`));
// Refresh the "x minutes ago" labels.
setInterval(() => {
  if (!snapshot) return;
  // Never close a ⋯ menu the user has open.
  if (document.querySelector("details.menu[open]")) return;
  $("jobs").dataset.sig = "";
  renderJobs();
}, 30000);

$("btn-cap-api-fallback")?.addEventListener("click", () => {
  $("caption-api-dialog")?.close();
  void api("/api/caption/api-decision", { useFallback: true });
  snack("เปลี่ยนไปใช้แคปชั่นแบบไม่ใช้ API (เทมเพลตสำรอง) แล้ว");
});
$("btn-cap-api-cancel")?.addEventListener("click", () => {
  $("caption-api-dialog")?.close();
  void api("/api/caption/api-decision", { useFallback: false });
});

try {
  const ch = new BroadcastChannel("shopflow-reels");
  ch.addEventListener("message", () => { if (!$("view-reels").hidden) void loadReels(false); });
} catch { /* ignore */ }
chrome.storage?.onChanged?.addListener((changes, area) => {
  if (area === "local" && changes.reelsUpdatedAt && !$("view-reels").hidden) void loadReels(false);
});
setInterval(() => {
  if (!$("view-reels").hidden && !document.hidden) void loadReels(false);
}, 3000);

// ------------------------------------------------------------------ Meta AI Prompt Settings
$("metaai-prompt-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const planVal = String($("metaai-plan-prompt")?.value || "").trim();
  const s1Val = String($("metaai-scene1-prompt")?.value || "").trim();
  const s2Val = String($("metaai-scene2-prompt")?.value || "").trim();
  const concVal = Math.min(10, Math.max(1, Math.round(Number($("metaai-concurrency")?.value) || 2)));
  act($("btn-save-metaai-prompt"), "/api/settings", {
    metaAiPlanPrompt: planVal === DEFAULT_META_AI_PLAN_PROMPT ? "" : planVal,
    metaAiScene1Prompt: s1Val === DEFAULT_META_AI_SCENE1_PROMPT ? "" : s1Val,
    metaAiScene2Prompt: s2Val === DEFAULT_META_AI_SCENE2_PROMPT ? "" : s2Val,
    metaAiConcurrency: concVal,
  }, () => {
    $("metaai-prompt-saved").textContent = "บันทึกแล้ว ✓";
    setTimeout(() => { if ($("metaai-prompt-saved")) $("metaai-prompt-saved").textContent = ""; }, 2500);
    snack(`บันทึก Prompt Meta AI (${concVal} ช่องพร้อมกัน) แล้ว`);
    renderMetaAiAll();
  });
});

$("btn-reset-metaai-prompt")?.addEventListener("click", () => {
  if ($("metaai-plan-prompt")) $("metaai-plan-prompt").value = DEFAULT_META_AI_PLAN_PROMPT;
  if ($("metaai-scene1-prompt")) $("metaai-scene1-prompt").value = DEFAULT_META_AI_SCENE1_PROMPT;
  if ($("metaai-scene2-prompt")) $("metaai-scene2-prompt").value = DEFAULT_META_AI_SCENE2_PROMPT;
  if ($("metaai-concurrency")) $("metaai-concurrency").value = 2;
  act($("btn-reset-metaai-prompt"), "/api/settings", {
    metaAiPlanPrompt: "",
    metaAiScene1Prompt: "",
    metaAiScene2Prompt: "",
    metaAiConcurrency: 2,
  }, () => {
    $("metaai-prompt-saved").textContent = "คืนค่าเริ่มต้นแล้ว";
    setTimeout(() => { if ($("metaai-prompt-saved")) $("metaai-prompt-saved").textContent = ""; }, 2500);
    snack("คืนค่าเริ่มต้น Prompt Meta AI (ตาม HAR) แล้ว");
    renderMetaAiAll();
  });
});

// ------------------------------------------------------------------ Meta AI tab (mirrors Create view)
const META_AI_STORAGE_KEY = "vso-metaai-jobs";
const META_AI_STEPS = ["ดึงสินค้า", "วางแผน", "ฉาก 1", "ฉาก 2", "รวม/แคปชั่น", "บันทึกคลัง"];
let metaAiJobs = [];
try {
  const saved = JSON.parse(localStorage.getItem(META_AI_STORAGE_KEY) || "[]");
  if (Array.isArray(saved)) {
    metaAiJobs = saved.map((j) => (j.status === "running" || j.status === "queued" ? { ...j, status: "pending", note: "รอเริ่ม" } : j));
  }
} catch { metaAiJobs = []; }
let metaAiFilter = "all";
const metaAiSelected = new Set();
const metaAiControllers = new Set();
const metaAiBusyTabs = new Set();
let metaAiTabSlotsInUse = 0;
let metaAiStopRequested = false;
let metaAiSeq = metaAiJobs.reduce((m, j) => Math.max(m, Number(j.seq) || 0), 0);

function metaAiConcurrencyLimit() {
  const s = snapshot?.settings || store.settings();
  return Math.min(10, Math.max(1, Number(s?.metaAiConcurrency) || 2));
}

function saveMetaAiJobs() {
  try {
    const trimmed = metaAiJobs.slice(-200).map((j) => ({
      id: j.id,
      seq: j.seq,
      orderNumber: j.orderNumber,
      url: j.url,
      status: j.status,
      step: j.step,
      note: j.note,
      error: j.error,
      product: j.product ? { title: j.product.title, image: j.product.image, price: j.product.price } : null,
      productLoading: false,
      updatedAt: j.updatedAt,
      finalFile: j.finalFile || "",
    }));
    localStorage.setItem(META_AI_STORAGE_KEY, JSON.stringify(trimmed));
  } catch { /* ignore storage quota */ }
}

async function refreshMetaAiStatus() {
  const bar = $("metaai-status-bar");
  const dot = $("metaai-dot");
  const text = $("metaai-status-text");
  const btn = $("btn-metaai-open");
  if (!bar || !text) return;
  try {
    const tab = await findMetaAiTab();
    bar.classList.toggle("ok", Boolean(tab));
    bar.classList.toggle("warn", !tab);
    if (dot) dot.className = `dot ${tab ? "ok" : "warn"}`;
    if (tab) {
      text.textContent = `เชื่อมต่อแท็บ Meta AI แล้ว (${tab.title || "meta.ai"})`;
      if (btn) btn.hidden = true;
    } else {
      text.textContent = "ยังไม่มีแท็บ meta.ai — กด \"เปิดแท็บ Meta AI\" แล้วล็อกอิน";
      if (btn) btn.hidden = false;
    }
  } catch (err) {
    bar.classList.remove("ok");
    bar.classList.add("warn");
    if (dot) dot.className = "dot warn";
    text.textContent = `ตรวจสอบแท็บ Meta AI ไม่ได้: ${err?.message || err}`;
    if (btn) btn.hidden = false;
  }
}

$("btn-metaai-open")?.addEventListener("click", async () => {
  try {
    await openMetaAiTab();
    await refreshMetaAiStatus();
  } catch (err) {
    snack(`เปิดแท็บ Meta AI ไม่สำเร็จ: ${err?.message || err}`);
  }
});

function updateMetaAiLinkCount() {
  const raw = $("metaai-links")?.value || "";
  const urls = splitShopeeLinks(raw);
  const elCount = $("metaai-link-count");
  if (elCount) elCount.textContent = urls.length ? `พบ ${urls.length} ลิงก์ Shopee` : "";
}
$("metaai-links")?.addEventListener("input", updateMetaAiLinkCount);

$("btn-metaai-convert-affiliate")?.addEventListener("click", async () => {
  const box = $("metaai-links");
  const btn = $("btn-metaai-convert-affiliate");
  const raw = String(box?.value || "");
  const found = [...new Set((raw.match(/https?:\/\/[^\s"'<>]+/g) || []).filter((u) => /shopee\.co\.th|shp\.ee/.test(u)))];
  if (!found.length) {
    snack("วางลิงก์ Shopee ในช่องก่อนแล้วค่อยกดแปลงลิงก์");
    return;
  }
  btn.disabled = true;
  const orig = btn.textContent;
  btn.textContent = "⏳ กำลังแปลง…";
  try {
    const res = await convertAffiliateLinks({ urls: found });
    const map = new Map();
    for (const r of res.results || []) {
      if (r.originalUrl && r.shortLink) map.set(r.originalUrl, r.shortLink);
    }
    let next = raw;
    for (const [origUrl, shortUrl] of map) {
      next = next.split(origUrl).join(shortUrl);
    }
    box.value = next;
    updateMetaAiLinkCount();
    snack(`แปลงลิงก์สำเร็จ ${map.size}/${found.length} ลิงก์`);
  } catch (err) {
    snack(err?.message || "แปลงลิงก์ไม่สำเร็จ");
  } finally {
    btn.disabled = false;
    btn.textContent = orig;
  }
});

function metaAiJobTitle(job) {
  return job.product?.title || job.orderNumber || job.url;
}

function metaAiStepper(job, withLabels = true) {
  const done = job.status === "done" ? META_AI_STEPS.length : (Number(job.step) || 0);
  const failed = job.status === "failed" || job.status === "cancelled";
  const bars = META_AI_STEPS.map((label, i) => {
    let state = "";
    if (i < done) state = "ok";
    else if (i === done && job.status === "running") state = "now";
    else if (i === done && failed) state = "bad";
    return el("i", { class: state, title: label });
  });
  return el("div", {
    class: "stepper-wrap",
    role: "img",
    "aria-label": `ความคืบหน้า ${done} จาก ${META_AI_STEPS.length} ขั้น`,
  }, [
    el("div", { class: "stepper" }, bars),
    withLabels ? el("div", { class: "steplabels", "aria-hidden": "true" }, META_AI_STEPS.map((name) => el("span", { textContent: name }))) : null,
  ]);
}

function renderMetaAiStats(counts) {
  const sum = (keys) => keys.reduce((a, k) => a + (counts[k] || 0), 0);
  const items = [
    { key: "pending", label: "รอเริ่ม", n: sum(["pending", "queued"]), color: "var(--on-surface-variant)" },
    { key: "running", label: "กำลังทำ", n: sum(["running"]), color: "var(--primary)" },
    { key: "failed", label: "ไม่สำเร็จ", n: sum(["failed", "cancelled"]), color: "var(--danger)" },
    { key: "done", label: "เสร็จแล้ว", n: sum(["done"]), color: "var(--ok)" },
  ];
  const host = $("metaai-stats");
  if (!host) return;
  host.replaceChildren(...items.map((it) => {
    const b = el("button", {
      type: "button",
      class: "stat",
      style: `--c:${it.color}`,
      "aria-pressed": String(metaAiFilter === it.key),
    }, [
      el("span", { textContent: it.label }),
      el("b", { textContent: String(it.n) }),
    ]);
    b.addEventListener("click", () => {
      if (it.key === "running") { $("metaai-running")?.scrollIntoView({ behavior: "smooth", block: "nearest" }); return; }
      metaAiFilter = metaAiFilter === it.key ? "all" : it.key;
      renderMetaAiAll();
    });
    return b;
  }));
}

function renderMetaAiFilters(counts) {
  const total = metaAiJobs.length;
  const defs = [
    { key: "all", label: `ทั้งหมด ${total}` },
    { key: "pending", label: `รอเริ่ม ${(counts.pending || 0) + (counts.queued || 0)}` },
    { key: "failed", label: `ไม่สำเร็จ ${(counts.failed || 0) + (counts.cancelled || 0)}` },
    { key: "done", label: `เสร็จ ${counts.done || 0}` },
  ];
  const host = $("metaai-filters");
  if (!host) return;
  host.replaceChildren(...defs.map((f) => el("button", {
    type: "button",
    "aria-pressed": String(f.key === metaAiFilter),
    textContent: f.label,
    onclick: () => { metaAiFilter = f.key; renderMetaAiAll(); },
  })));
}

function renderMetaAiRunning(all) {
  const running = all.filter((j) => j.status === "running");
  const queued = all.filter((j) => j.status === "queued");
  const limit = metaAiConcurrencyLimit();
  if ($("metaai-running-count")) $("metaai-running-count").textContent = `${running.length} / ${limit} ช่อง`;
  if ($("btn-metaai-stop")) $("btn-metaai-stop").disabled = !metaAiControllers.size && !queued.length;
  const box = $("metaai-running");
  if (!box) return;
  const cards = running.map((j) => el("article", { class: "run-card", "aria-label": `${j.orderNumber} กำลังทำ` }, [
    thumb(j, "lg"),
    el("div", { class: "body" }, [
      el("div", { class: "title one-line", textContent: metaAiJobTitle(j), title: metaAiJobTitle(j) }),
      metaAiStepper(j, true),
      el("div", { class: "foot" }, [
        el("span", { class: "step one-line", textContent: j.note || "กำลังดำเนินการ…", title: j.note || "" }),
      ]),
    ]),
  ]));
  const free = Math.max(0, limit - metaAiTabSlotsInUse);
  if (queued.length) {
    const next = queued[queued.length - 1];
    cards.push(el("div", { class: "next-card" }, [
      el("div", { class: "meta", textContent: free > 0 ? `ว่าง ${free} ช่อง` : "ช่องเต็ม" }),
      el("div", {}, ["ถัดไป: ", el("b", { textContent: metaAiJobTitle(next) })]),
      el("div", { class: "meta", textContent: queued.length > 1 ? `รอคิวอีก ${queued.length} งาน` : "จะเริ่มเองเมื่อมีช่องว่าง" }),
    ]));
  }
  if (!cards.length) cards.push(el("div", { class: "idle-note", textContent: "ยังไม่มีงานที่กำลังทำ — กด ▶ เริ่ม ที่งาน หรือ เริ่มทั้งหมด" }));
  box.replaceChildren(...cards);
}

function metaAiTableJobs() {
  const q = ($("metaai-job-search")?.value || "").trim().toLowerCase();
  return [...metaAiJobs].reverse().filter((j) => {
    if (j.status === "running") return false;
    if (metaAiFilter === "pending" && j.status !== "pending" && j.status !== "queued") return false;
    if (metaAiFilter === "failed" && j.status !== "failed" && j.status !== "cancelled") return false;
    if (metaAiFilter === "done" && j.status !== "done") return false;
    if (q) {
      const hay = `${j.orderNumber || ""} ${j.product?.title || ""} ${j.url || ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderMetaAiSelection() {
  const count = metaAiSelected.size;
  const bar = $("metaai-selectbar");
  if (bar) bar.hidden = count === 0;
  if ($("metaai-select-count")) $("metaai-select-count").textContent = `เลือก ${count} งาน`;
  const allShown = metaAiTableJobs();
  if ($("metaai-select-all")) {
    $("metaai-select-all").checked = allShown.length > 0 && allShown.every((j) => metaAiSelected.has(j.id));
  }
}

function metaAiJobRow(job) {
  const pick = el("input", { type: "checkbox", checked: metaAiSelected.has(job.id), "aria-label": `เลือกงาน ${job.orderNumber}` });
  pick.addEventListener("change", () => {
    if (pick.checked) metaAiSelected.add(job.id); else metaAiSelected.delete(job.id);
    pick.closest("tr")?.classList.toggle("selected", pick.checked);
    renderMetaAiSelection();
  });

  const note = job.error
    ? el("div", { class: "err one-line", textContent: job.error, title: job.error })
    : job.status === "done"
      ? el("div", { class: "meta one-line", textContent: job.finalFile ? `📁 ${job.finalFile}` : "เก็บเข้าคลังแล้ว" })
      : el("div", { class: "meta one-line", textContent: job.note || `${Number(job.step) || 0}/${META_AI_STEPS.length}` });

  const acts = [];
  if (job.status === "pending" || job.status === "failed" || job.status === "cancelled") {
    const startBtn = el("button", {
      type: "button",
      class: "btn tonal sm",
      textContent: job.status === "pending" ? "▶ เริ่ม" : "↻ ลองใหม่",
    });
    startBtn.addEventListener("click", () => startMetaAiQueue([job.id]));
    acts.push(startBtn);
  }
  const delBtn = el("button", { type: "button", class: "icon-btn", title: "ลบงาน", "aria-label": "ลบงาน", textContent: "✕" });
  delBtn.addEventListener("click", () => {
    metaAiJobs = metaAiJobs.filter((j) => j.id !== job.id);
    metaAiSelected.delete(job.id);
    saveMetaAiJobs();
    renderMetaAiAll();
  });
  acts.push(delBtn);

  return el("tr", { "data-id": job.id, class: metaAiSelected.has(job.id) ? "selected" : "" }, [
    el("td", { class: "col-pick" }, pick),
    el("td", {}, el("div", { class: "prod" }, [
      thumb(job, "sm"),
      el("div", {}, [
        el("div", { class: "title one-line", textContent: metaAiJobTitle(job), title: job.product?.title || job.url }),
        el("div", { class: "meta", textContent: [job.orderNumber, job.product?.price ? `฿${job.product.price}` : ""].filter(Boolean).join(" · ") }),
      ]),
    ])),
    el("td", { class: "col-status" }, el("span", { class: `badge ${job.status}`, textContent: STATUS_LABEL[job.status] || job.status })),
    el("td", { class: "col-steps" }, [metaAiStepper(job, false), note]),
    el("td", { class: "col-time meta", textContent: timeAgo(job.updatedAt) }),
    el("td", { class: "col-act" }, acts),
  ]);
}

function renderMetaAiAll() {
  const all = [...metaAiJobs].reverse();
  const counts = all.reduce((acc, j) => ({ ...acc, [j.status]: (acc[j.status] || 0) + 1 }), {});
  renderMetaAiStats(counts);
  renderMetaAiFilters(counts);
  renderMetaAiRunning(all);

  const waiting = counts.pending || 0;
  const failed = (counts.failed || 0) + (counts.cancelled || 0);
  if ($("btn-metaai-start")) {
    $("btn-metaai-start").textContent = waiting ? `▶ เริ่มทั้งหมด (${waiting})` : "▶ เริ่มทั้งหมด";
    $("btn-metaai-start").disabled = !waiting && !counts.queued;
  }
  if ($("btn-metaai-retry-failed")) {
    $("btn-metaai-retry-failed").textContent = failed ? `↻ ลองใหม่ที่ไม่สำเร็จ (${failed})` : "↻ ลองใหม่ที่ไม่สำเร็จ";
    $("btn-metaai-retry-failed").hidden = !failed;
  }

  const shown = metaAiTableJobs();
  if ($("metaai-jobs")) $("metaai-jobs").replaceChildren(...shown.map(metaAiJobRow));
  const empty = $("metaai-jobs-empty");
  if (empty) {
    empty.hidden = shown.length > 0;
    empty.querySelector(".empty-title").textContent = all.length ? "ไม่มีงานในหมวดนี้" : "ยังไม่มีงาน";
    empty.querySelector("p:last-child").textContent = all.length
      ? "ลองเปลี่ยนตัวกรองหรือคำค้นหา"
      : "วางลิงก์สินค้า Shopee ด้านบน แล้วกด \"เพิ่มเข้าคิว\"";
  }
  renderMetaAiSelection();
}

function buildMetaAiPrompts(product, url) {
  const s = snapshot?.settings || store.settings();
  const fill = (tpl, fallback) => {
    const raw = String(tpl || "").trim() || fallback;
    return raw
      .replace(/\{\{ชื่อสินค้า\}\}/g, product?.title || "สินค้า")
      .replace(/\{\{ลิงก์สินค้า\}\}/g, url || "");
  };
  return {
    planPrompt: fill(s.metaAiPlanPrompt, DEFAULT_META_AI_PLAN_PROMPT),
    scene1Prompt: fill(s.metaAiScene1Prompt, DEFAULT_META_AI_SCENE1_PROMPT),
    scene2Prompt: fill(s.metaAiScene2Prompt, DEFAULT_META_AI_SCENE2_PROMPT),
  };
}

async function prefetchMetaAiProduct(job) {
  try {
    const product = await fetchShopeeProductInfo(job.url);
    job.product = product;
    job.productLoading = false;
    job.updatedAt = Date.now();
    saveMetaAiJobs();
    renderMetaAiAll();
  } catch {
    job.productLoading = false;
  }
}

async function runSingleMetaAiJob(job) {
  const controller = new AbortController();
  metaAiControllers.add(controller);
  const { signal } = controller;

  let allocatedTabId = null;
  metaAiTabSlotsInUse += 1;

  const releaseTabOnly = (tid) => {
    if (tid) metaAiBusyTabs.delete(tid);
  };

  job.status = "running";
  job.error = "";
  job.step = 0;
  job.note = "กำลังดึงข้อมูลสินค้า Shopee…";
  job.updatedAt = Date.now();
  saveMetaAiJobs();
  renderMetaAiAll();

  try {
    const product = job.product?.image ? job.product : await fetchShopeeProductInfo(job.url, { signal });
    job.product = product;
    if (!product?.image) throw new Error("ไม่พบรูปภาพสินค้าจาก Shopee");

    const safeName = String(product.title || `metaai_${Date.now()}`)
      .replace(/[\\/:*?"<>|]+/g, "_")
      .slice(0, 60)
      .trim() || `metaai_${Date.now()}`;
    const baseName = `${safeName}_${Date.now()}`;

    const s = snapshot?.settings || store.settings();
    const captionPromise = gemini.generateCaption({
      ...gemini.captionAiOptions(s),
      promptTemplate: store.resolvedCaptionPrompt(),
      product,
      url: job.url,
      signal,
    }).then((cap) => ({ caption: cap.caption, captionSource: cap.source }))
      .catch(() => ({ caption: gemini.buildFallbackCaption(product, job.url), captionSource: "fallback" }));

    const thumbPromise = reelsFolder.saveTempPic(baseName, product.image, {
      folder: "ShopFlowV1 Meta AI",
      source: "meta-ai",
    }).catch(() => "");

    job.step = 1;
    job.note = "กำลังเตรียมแท็บและส่งรูปวางแผน 2 ฉาก…";
    job.updatedAt = Date.now();
    renderMetaAiAll();

    const prompts = buildMetaAiPrompts(product, job.url);
    const [{ videoBlob }, { caption, captionSource }, imageFile] = await Promise.all([
      generateMetaAiVideo({
        busyTabIds: metaAiBusyTabs,
        imageUrl: product.image,
        ...prompts,
        signal,
        onTabAllocated: (tid) => {
          allocatedTabId = tid;
          metaAiBusyTabs.add(tid);
          void refreshMetaAiStatus();
        },
        onTabRelease: (tid) => {
          releaseTabOnly(tid || allocatedTabId);
        },
        onStep: (msg, stepIdx) => {
          job.note = msg;
          if (typeof stepIdx === "number" && stepIdx >= 1) job.step = stepIdx;
          job.updatedAt = Date.now();
          renderMetaAiAll();
        },
      }),
      captionPromise,
      thumbPromise,
    ]);

    job.step = 5;
    job.note = "กำลังบันทึกลงคลังคลิป…";
    job.updatedAt = Date.now();
    renderMetaAiAll();

    await reelsFolder.saveVideoAndJson({
      baseName,
      videoBlob,
      meta: {
        id: `metaai_${Date.now()}_${job.seq}`,
        orderNumber: job.orderNumber,
        source: "meta-ai",
        folder: "ShopFlowV1 Meta AI",
        fbPageId: "",
        fbPageName: "",
        shopeeUrl: job.url,
        productTitle: product.title || baseName,
        productImageUrl: product.image || "",
        imageFile,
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

    job.status = "done";
    job.step = META_AI_STEPS.length;
    job.finalFile = `${baseName}.mp4`;
    job.note = "เก็บเข้าคลังคลิปแล้ว";
    job.updatedAt = Date.now();
    snack(`สร้างคลิป ${job.orderNumber} สำเร็จ — เก็บเข้าคลังคลิปแล้ว`);
    void loadReels(false);
  } catch (err) {
    if (signal.aborted) {
      job.status = "cancelled";
      job.error = "ยกเลิกโดยผู้ใช้";
    } else {
      job.status = "failed";
      job.error = err?.message || "สร้างคลิปไม่สำเร็จ";
    }
    job.updatedAt = Date.now();
  } finally {
    metaAiControllers.delete(controller);
    releaseTabOnly(allocatedTabId);
    metaAiTabSlotsInUse = Math.max(0, metaAiTabSlotsInUse - 1);
    saveMetaAiJobs();
    renderMetaAiAll();
    if (!metaAiStopRequested && metaAiJobs.some((j) => j.status === "queued")) {
      void pumpMetaAiQueue();
    } else if (metaAiTabSlotsInUse === 0) {
      void closeCreatedMetaAiTabs().then(() => refreshMetaAiStatus());
    }
  }
}

async function pumpMetaAiQueue() {
  if (metaAiStopRequested) return;
  const limit = metaAiConcurrencyLimit();
  while (!metaAiStopRequested && metaAiTabSlotsInUse < limit) {
    const nextJob = metaAiJobs.find((j) => j.status === "queued");
    if (!nextJob) break;
    void runSingleMetaAiJob(nextJob);
  }
}

async function runMetaAiDrain() {
  metaAiStopRequested = false;
  await pumpMetaAiQueue();
}

function startMetaAiQueue(ids) {
  let queued = 0;
  for (const j of metaAiJobs) {
    if (ids && !ids.includes(j.id)) continue;
    if (j.status === "pending" || j.status === "failed" || j.status === "cancelled") {
      j.status = "queued";
      j.error = "";
      j.updatedAt = Date.now();
      queued += 1;
    }
  }
  if (!queued) return;
  saveMetaAiJobs();
  renderMetaAiAll();
  void runMetaAiDrain();
}

$("metaai-add-form")?.addEventListener("submit", (event) => {
  event.preventDefault();
  const urls = splitShopeeLinks($("metaai-links")?.value || "");
  if (!urls.length) {
    snack("ไม่พบลิงก์สินค้า Shopee");
    return;
  }
  const auto = Boolean($("metaai-auto-start")?.checked);
  const addedIds = [];
  for (const url of urls) {
    metaAiSeq += 1;
    const id = `ma_${Date.now()}_${metaAiSeq}`;
    const orderNumber = `MA-${String(metaAiSeq).padStart(4, "0")}`;
    const job = {
      id,
      seq: metaAiSeq,
      orderNumber,
      url,
      status: auto ? "queued" : "pending",
      step: 0,
      note: auto ? "รอคิว" : "รอเริ่ม",
      error: "",
      product: null,
      productLoading: true,
      updatedAt: Date.now(),
      finalFile: "",
    };
    metaAiJobs.push(job);
    addedIds.push(id);
    void prefetchMetaAiProduct(job);
  }
  $("metaai-links").value = "";
  updateMetaAiLinkCount();
  saveMetaAiJobs();
  renderMetaAiAll();
  snack(`เพิ่ม ${addedIds.length} งานเข้าคิว Meta AI แล้ว`);
  if (auto) void runMetaAiDrain();
});

$("btn-metaai-start")?.addEventListener("click", () => startMetaAiQueue());
$("btn-metaai-retry-failed")?.addEventListener("click", () => {
  const ids = metaAiJobs.filter((j) => j.status === "failed" || j.status === "cancelled").map((j) => j.id);
  startMetaAiQueue(ids);
});
$("btn-metaai-stop")?.addEventListener("click", () => {
  metaAiStopRequested = true;
  for (const c of metaAiControllers) c.abort();
  for (const j of metaAiJobs) {
    if (j.status === "queued") j.status = "pending";
  }
  saveMetaAiJobs();
  renderMetaAiAll();
  snack("กำลังหยุดคิว Meta AI…");
});
$("metaai-job-search")?.addEventListener("input", () => renderMetaAiAll());
$("metaai-select-all")?.addEventListener("change", (e) => {
  const shown = metaAiTableJobs();
  for (const j of shown) {
    if (e.target.checked) metaAiSelected.add(j.id);
    else metaAiSelected.delete(j.id);
  }
  renderMetaAiAll();
});
$("btn-metaai-clear-selection")?.addEventListener("click", () => {
  metaAiSelected.clear();
  renderMetaAiAll();
});
$("btn-metaai-delete-selected")?.addEventListener("click", () => {
  metaAiJobs = metaAiJobs.filter((j) => !metaAiSelected.has(j.id));
  metaAiSelected.clear();
  saveMetaAiJobs();
  renderMetaAiAll();
});
$("btn-metaai-start-selected")?.addEventListener("click", () => {
  const ids = [...metaAiSelected];
  metaAiSelected.clear();
  startMetaAiQueue(ids);
});

renderMetaAiAll();
void refreshMetaAiStatus();
window.addEventListener("focus", () => { if (!$("view-metaai")?.hidden) void refreshMetaAiStatus(); });
setInterval(() => {
  if (!$("view-metaai")?.hidden && !document.hidden) void refreshMetaAiStatus();
}, 4000);

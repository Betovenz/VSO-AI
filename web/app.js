// VSO_ai web UI (Material Design 3 layout). Live state arrives over
// server-sent events; every value from the server is written with
// textContent / properties, never innerHTML.

const $ = (id) => document.getElementById(id);
let snapshot = null;
let filter = "all";
const promptsDirty = [false, false];

const STATUS_LABEL = {
  pending: "รอกดเริ่ม", queued: "รอคิว", running: "กำลังทำ", done: "เสร็จแล้ว", failed: "ไม่สำเร็จ", cancelled: "ยกเลิก",
};
const FILTERS = [
  { key: "all", label: "ทั้งหมด", match: () => true },
  { key: "pending", label: "รอกดเริ่ม", match: (s) => s === "pending" },
  { key: "running", label: "กำลังทำ", match: (s) => s === "running" || s === "queued" },
  { key: "done", label: "เสร็จ", match: (s) => s === "done" },
  { key: "failed", label: "ไม่สำเร็จ", match: (s) => s === "failed" || s === "cancelled" },
];
const TOTAL_STEPS = 6;

async function api(path, body) {
  const res = await fetch(path, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null) continue;
    if (key === "class") node.className = value;
    else if (key.startsWith("aria-") || key === "role") node.setAttribute(key, value);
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
  document.querySelectorAll(".nav-item").forEach((item) => {
    if (item.dataset.view === name) item.setAttribute("aria-current", "page");
    else item.removeAttribute("aria-current");
  });
  document.querySelectorAll(".view").forEach((view) => { view.hidden = view.id !== `view-${name}`; });
  try { localStorage.setItem("vso-view", name); } catch { /* storage unavailable */ }
}
document.querySelectorAll(".nav-item").forEach((item) => item.addEventListener("click", () => showView(item.dataset.view)));
try { showView(localStorage.getItem("vso-view") || "create"); } catch { showView("create"); }

// ------------------------------------------------------------------ add links
function countLinks() {
  const found = ($("links").value.match(/https?:\/\/[^\s"'<>]+/g) || []).filter((u) => /shopee\.co\.th|shp\.ee/.test(u));
  $("link-count").textContent = found.length ? `${new Set(found).size} ลิงก์` : "";
}
$("links").addEventListener("input", countLinks);
$("add-form").addEventListener("submit", (event) => {
  event.preventDefault();
  act($("btn-add"), "/api/jobs", { text: $("links").value }, (out) => {
    $("links").value = "";
    countLinks();
    snack(`เพิ่ม ${out.added} งานแล้ว — กำลังดึงรายละเอียดสินค้า`);
  });
});

// ------------------------------------------------------------------ queue controls
$("btn-start").addEventListener("click", (e) => act(e.currentTarget, "/api/queue/start", {}, (out) => snack(out.count ? `เริ่ม ${out.count} งาน` : "ไม่มีงานที่รอเริ่ม")));
$("btn-retry-failed").addEventListener("click", (e) => act(e.currentTarget, "/api/jobs/retry-failed", {}, (out) => snack(`ลองใหม่ ${out.count} งาน`)));
$("btn-stop").addEventListener("click", (e) => act(e.currentTarget, "/api/queue/stop", {}, () => snack("จะหยุดหลังงานที่กำลังทำเสร็จ")));

function renderFilters(counts) {
  const box = $("filters");
  box.replaceChildren(...FILTERS.map((f) => {
    const n = f.key === "all"
      ? Object.values(counts).reduce((a, b) => a + b, 0)
      : Object.entries(counts).filter(([s]) => f.match(s)).reduce((a, [, v]) => a + v, 0);
    return el("button", {
      type: "button", textContent: `${f.label} ${n}`, "aria-pressed": String(filter === f.key),
      onclick: () => { filter = f.key; renderJobs(); },
    });
  }));
}

/** Rough progress from the job's checkpoints (6 steps, as in the guide). */
function progressOf(job) {
  const cp = job.checkpoints || {};
  let done = job.product ? 1 : 0;
  if (cp.projectId) done = 2;
  if (cp.imageMediaIds?.length) done = 3;
  if (cp.clip1?.url) done = 4;
  if (cp.clip2?.url) done = 5;
  return Math.round((done / TOTAL_STEPS) * 100);
}

function jobCard(job) {
  const product = job.product;
  const isDone = job.status === "done" && job.files?.final;
  const media = el("div", { class: "media" }, [
    isDone
      ? el("video", { src: job.files.final, controls: true, preload: "metadata", poster: product?.image || "", "aria-label": `วิดีโอ ${job.orderNumber}` })
      : product?.image
        ? el("img", { src: product.image, alt: product.title || "", loading: "lazy" })
        : el("div", { class: "noimg", textContent: job.productLoading ? "กำลังดึงข้อมูลสินค้า…" : "ไม่มีรูปสินค้า" }),
    isDone ? null : el("span", { class: `badge ${job.status}`, textContent: STATUS_LABEL[job.status] || job.status }),
    !isDone && product?.imageCount ? el("span", { class: "count", textContent: `${product.imageCount} รูป` }) : null,
  ]);

  const running = job.status === "running";
  const pct = progressOf(job);
  const body = el("div", { class: "body" }, [
    el("div", { class: "title", textContent: product?.title || (job.productLoading ? "กำลังดึงข้อมูลสินค้า…" : job.url), title: product?.title || job.url }),
    el("div", { class: "meta", textContent: `${job.orderNumber} · ${isDone ? "เสร็จแล้ว · " : ""}${timeAgo(job.updatedAt)}${product?.method ? ` · ${product.method}` : ""}` }),
    product?.highlights?.length ? el("div", { class: "chips" }, product.highlights.map((t) => el("span", { class: "chip", textContent: t, title: t }))) : null,
    product?.description ? el("p", { class: "desc", textContent: product.description }) : null,
    running ? el("div", { class: "linear", role: "progressbar", "aria-label": "ความคืบหน้า", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(pct) }, el("span", { style: `width:${Math.max(pct, 8)}%` })) : null,
    job.productLoading && !running ? el("div", { class: "linear indeterminate", role: "progressbar", "aria-label": "กำลังดึงข้อมูลสินค้า" }, el("span")) : null,
    running && job.step ? el("div", { class: "step", textContent: job.step }) : null,
    job.status === "queued" ? el("div", { class: "step", textContent: "รอคิวว่าง" }) : null,
    job.error || job.productError ? el("div", { class: "err", textContent: job.error || job.productError }) : null,
    isDone ? el("div", { class: "files" }, [
      el("a", { href: job.files.final, download: "", textContent: "⬇ วิดีโอรวม 20 วิ" }),
      el("a", { href: job.files.clip1, download: "", textContent: "คลิป 1" }),
      el("a", { href: job.files.clip2, download: "", textContent: "คลิป 2" }),
    ]) : null,
  ]);

  const actions = el("div", { class: "actions" }, [
    el("a", { class: "link", href: job.url, target: "_blank", rel: "noreferrer", textContent: "ดูสินค้า ↗" }),
  ]);
  const button = (cls, text, path, payload, done) => {
    const b = el("button", { type: "button", class: `btn ${cls} sm`, textContent: text });
    b.addEventListener("click", () => act(b, path, payload, done));
    actions.append(b);
  };
  if (job.status !== "running") {
    const del = el("button", { type: "button", class: "btn text sm", textContent: "ลบ", "aria-label": `ลบงาน ${job.orderNumber}` });
    del.addEventListener("click", () => {
      if (!confirm(`ลบงาน ${job.orderNumber}?`)) return;
      act(del, "/api/jobs/delete", { ids: [job.id] });
    });
    actions.append(del);
  }
  if (job.status === "pending") button("filled", "▶ เริ่ม", "/api/jobs/start", { id: job.id });
  if (job.status === "running" || job.status === "queued") button("outlined", "ยกเลิก", "/api/jobs/cancel", { id: job.id });
  if (job.status === "failed" || job.status === "cancelled") button("filled", "↻ ลองใหม่", "/api/jobs/retry", { id: job.id });

  return el("article", { class: `card ${job.status}`, role: "listitem", "aria-label": `${job.orderNumber} ${STATUS_LABEL[job.status] || ""}` }, [media, body, actions]);
}

function renderJobs() {
  const all = [...(snapshot?.jobs || [])].reverse();
  const counts = all.reduce((acc, j) => ({ ...acc, [j.status]: (acc[j.status] || 0) + 1 }), {});
  renderFilters(counts);
  const waiting = counts.pending || 0;
  const failed = (counts.failed || 0) + (counts.cancelled || 0);
  const draining = Boolean(snapshot?.runner?.draining);
  $("btn-start").textContent = waiting ? `▶ เริ่มทั้งหมด (${waiting})` : "▶ เริ่มทั้งหมด";
  $("btn-start").disabled = !waiting && !(counts.queued && !draining);
  $("btn-retry-failed").textContent = failed ? `↻ ลองใหม่ที่ไม่สำเร็จ (${failed})` : "↻ ลองใหม่ที่ไม่สำเร็จ";
  $("btn-retry-failed").disabled = !failed;
  $("btn-stop").disabled = !draining;

  const current = FILTERS.find((f) => f.key === filter) || FILTERS[0];
  const shown = all.filter((j) => current.match(j.status));
  // Keep video players that are playing: only rebuild when something changed.
  const signature = JSON.stringify(shown.map((j) => [j.id, j.status, j.updatedAt, j.step, j.productLoading, j.productError]));
  const grid = $("jobs");
  if (grid.dataset.sig !== signature) {
    grid.replaceChildren(...shown.map(jobCard));
    grid.dataset.sig = signature;
  }
  $("jobs-empty").hidden = all.length > 0;
}

// ------------------------------------------------------------------ settings
let settingsLoaded = false;
function renderSettings() {
  const s = snapshot?.settings;
  if (!s) return;
  if (snapshot.extensionDir) $("ext-path").textContent = snapshot.extensionDir;
  if (!settingsLoaded) {
    $("concurrency").value = s.concurrency;
    $("concurrency").max = s.maxConcurrency;
    $("append-info").checked = s.appendProductInfo;
    settingsLoaded = true;
  }
  renderPrompts(s);
}

function renderPrompts(s) {
  const box = $("prompts");
  if (box.childElementCount && (promptsDirty.some(Boolean) || document.activeElement?.closest?.("#prompts"))) return;
  box.replaceChildren(...s.scenePrompts.map((text, index) => {
    const id = `prompt-${index}`;
    const tag = el("span", { class: "tag", textContent: s.scenePromptIsDefault[index] ? "ค่าเริ่มต้น" : "แก้ไขแล้ว" });
    const area = el("textarea", { id, rows: 14, value: text, spellcheck: false });
    area.addEventListener("input", () => { promptsDirty[index] = true; tag.textContent = "ยังไม่ได้บันทึก"; tag.className = "tag dirty"; });
    const save = el("button", { type: "button", class: "btn filled sm", textContent: "บันทึกฉากนี้" });
    save.addEventListener("click", () => act(save, "/api/settings", { scenePrompts: { [index]: area.value } }, () => {
      promptsDirty[index] = false;
      snack(`บันทึก prompt ฉาก ${index + 1} แล้ว`);
    }));
    const reset = el("button", { type: "button", class: "btn outlined sm", textContent: "คืนค่าเริ่มต้น" });
    reset.addEventListener("click", () => {
      if (!confirm(`คืนค่า prompt ฉาก ${index + 1} เป็นค่าเริ่มต้น?`)) return;
      promptsDirty[index] = false;
      act(reset, "/api/settings", { scenePrompts: { [index]: null } }, () => snack(`คืนค่า prompt ฉาก ${index + 1} แล้ว`));
    });
    return el("div", { class: "prompt-block" }, [
      el("div", { class: "row space" }, [el("label", { htmlFor: id }, el("h3", { textContent: `ฉาก ${index + 1} · คลิป ${index + 1} (10 วิ)` })), tag]),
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
  }, () => { settingsLoaded = false; snack("บันทึกการตั้งค่าแล้ว"); });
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
  $("flow-dot").className = `dot ${status.flowReady ? "ok" : status.extension ? "warn" : "off"}`;
  $("flow-text").textContent = status.detail;
  // Offered only when the extension is connected but Flow is not ready yet.
  $("btn-open-flow").hidden = !status.extension || Boolean(status.flowReady);
}
$("btn-open-flow").addEventListener("click", (e) => act(e.currentTarget, "/api/flow/open", {}, renderFlow));
api("/api/flow/status").then(renderFlow).catch(() => {});

// ------------------------------------------------------------------ live state
function connect() {
  const source = new EventSource("/api/events");
  source.addEventListener("state", (event) => {
    snapshot = JSON.parse(event.data);
    renderJobs();
    renderSettings();
    renderLog();
  });
  source.addEventListener("flow", (event) => renderFlow(JSON.parse(event.data)));
  source.onerror = () => { source.close(); setTimeout(connect, 2000); };
}
connect();
// Refresh the "x minutes ago" labels.
setInterval(() => {
  if (!snapshot) return;
  // Never interrupt a video that is playing.
  if ([...document.querySelectorAll("#jobs video")].some((video) => !video.paused)) return;
  $("jobs").dataset.sig = "";
  renderJobs();
}, 30000);

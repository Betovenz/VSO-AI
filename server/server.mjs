// VSO_ai local web server: static UI + JSON API + server-sent state.
//
// Safety, learned from Make VSO / Ref_Dou: binds to 127.0.0.1 only, sends NO
// CORS headers, rejects requests whose Host or Origin is not this app (so a web
// page in the user's browser cannot call the API). The /ext/* routes are the
// only ones a chrome-extension:// origin may call: they carry Flow commands to
// the VSO_ai Flow Bridge extension and its results back.

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { createReadStream, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, dirname, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as store from "./store.mjs";
import * as runner from "./runner.mjs";
import * as ext from "./ext-link.mjs";
import { openFlow } from "./flow-page.mjs";
import { splitShopeeLinks } from "./shopee.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WEB_DIR = join(ROOT, "web");
const PORT_START = Number(process.env.VSO_PORT || 24400);
const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".mp4": "video/mp4", ".png": "image/png", ".svg": "image/svg+xml",
};

let port = PORT_START;
const sseClients = new Set();

function snapshot() {
  return {
    settings: store.publicSettings(),
    extensionDir: join(ROOT, "extension"),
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
      hasPrompts: Boolean(prompts),
    })),
    log: store.logs().slice(-200),
    runner: runner.state(),
  };
}

function pushState() {
  const data = `event: state\ndata: ${JSON.stringify(snapshot())}\n\n`;
  for (const res of sseClients) res.write(data);
}
runner.setOnChange(() => pushState());

function json(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(text);
}

async function readJson(req, limit = 1024 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("ข้อมูลใหญ่เกินกำหนด");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

/** Only this app's own pages may use the API; the extension only /ext/*. */
function allowed(req, pathname) {
  const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
  if (!hosts.includes(String(req.headers.host || ""))) return false;
  const origin = req.headers.origin;
  if (pathname.startsWith("/ext/")) return !origin || /^chrome-extension:\/\/[a-p]{32}$/.test(origin);
  if (origin && !hosts.map((h) => `http://${h}`).includes(origin)) return false;
  const site = req.headers["sec-fetch-site"];
  if (req.method !== "GET" && site && site !== "same-origin" && site !== "none") return false;
  return true;
}

function serveFile(res, base, relPath) {
  const target = normalize(join(base, relPath));
  if (!target.startsWith(base + sep) && target !== base) return json(res, 403, { error: "forbidden" });
  if (!existsSync(target) || !statSync(target).isFile()) return json(res, 404, { error: "not found" });
  res.writeHead(200, {
    "content-type": TYPES[extname(target).toLowerCase()] || "application/octet-stream",
    "cache-control": "no-store",
    "content-length": statSync(target).size,
  });
  createReadStream(target).pipe(res);
}

async function route(req, res, url) {
  const p = url.pathname;

  if (p === "/api/events" && req.method === "GET") {
    res.writeHead(200, { "content-type": "text/event-stream; charset=utf-8", "cache-control": "no-store", connection: "keep-alive" });
    res.write(`event: state\ndata: ${JSON.stringify(snapshot())}\n\n`);
    sseClients.add(res);
    req.on("close", () => sseClients.delete(res));
    return;
  }
  if (p === "/api/state" && req.method === "GET") return json(res, 200, snapshot());

  // -------- jobs
  if (p === "/api/jobs" && req.method === "POST") {
    const body = await readJson(req);
    const links = splitShopeeLinks(body.text || "");
    if (!links.length) return json(res, 400, { error: "ไม่พบลิงก์ Shopee (shopee.co.th / s.shopee.co.th / shp.ee)" });
    const created = links.map((link) => store.addJob({ url: link, orderNumber: store.nextOrderNumber(), title: link }));
    store.log(`เพิ่ม ${created.length} ลิงก์เข้าคิว (รอกดเริ่ม) — กำลังดึงข้อมูลสินค้า`);
    for (const job of created) runner.prefetchProduct(job.id);
    pushState();
    return json(res, 200, { added: created.length });
  }
  if (p === "/api/jobs/delete" && req.method === "POST") {
    const body = await readJson(req);
    store.removeJobs(Array.isArray(body.ids) ? body.ids : []);
    pushState();
    return json(res, 200, { ok: true });
  }
  if (p === "/api/jobs/cancel" && req.method === "POST") {
    const body = await readJson(req);
    return json(res, 200, { ok: runner.cancelJob(String(body.id || "")) });
  }
  if (p === "/api/jobs/start" && req.method === "POST") {
    const body = await readJson(req);
    return json(res, 200, { ok: runner.startJob(String(body.id || "")) });
  }
  if (p === "/api/jobs/retry" && req.method === "POST") {
    const body = await readJson(req);
    return json(res, 200, { ok: runner.retryJob(String(body.id || "")) });
  }
  if (p === "/api/jobs/retry-failed" && req.method === "POST") {
    return json(res, 200, { count: runner.retryFailed() });
  }
  if (p === "/api/queue/start" && req.method === "POST") {
    const count = runner.startAll();
    pushState();
    return json(res, 200, { count });
  }
  if (p === "/api/queue/stop" && req.method === "POST") {
    runner.stopQueue();
    return json(res, 200, { ok: true });
  }

  // -------- settings
  if (p === "/api/settings" && req.method === "POST") {
    const body = await readJson(req, 512 * 1024);
    store.updateSettings(body);
    store.flushNow();
    if (body.concurrency !== undefined) runner.startQueue();
    pushState();
    return json(res, 200, store.publicSettings());
  }
  // -------- extension channel
  if (p === "/ext/hello" && req.method === "POST") {
    const status = ext.noteHello(await readJson(req, 64 * 1024));
    return json(res, 200, { service: "vso_ai", status });
  }
  if (p === "/ext/poll" && req.method === "GET") {
    return json(res, 200, { command: await ext.poll() });
  }
  if (p === "/ext/result" && req.method === "POST") {
    ext.settle(await readJson(req, 64 * 1024 * 1024));
    return json(res, 200, { ok: true });
  }

  // -------- flow status for the UI
  if (p === "/api/flow/status" && req.method === "GET") return json(res, 200, ext.status());
  if (p === "/api/flow/open" && req.method === "POST") {
    await openFlow();
    return json(res, 200, ext.status());
  }

  if (p === "/api/log/clear" && req.method === "POST") {
    store.clearLog();
    pushState();
    return json(res, 200, { ok: true });
  }

  // -------- files
  if (p.startsWith("/output/") && req.method === "GET") {
    return serveFile(res, resolve(store.OUTPUT_DIR), decodeURIComponent(p.slice("/output/".length)));
  }
  if (req.method === "GET") {
    // A folder URL (e.g. "/") serves that folder's index.html.
    const rel = decodeURIComponent(p.slice(1)) + (p.endsWith("/") ? "index.html" : "");
    return serveFile(res, WEB_DIR, rel);
  }
  return json(res, 404, { error: "not found" });
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://127.0.0.1:${port}`);
  if (!allowed(req, url.pathname)) return json(res, 403, { error: "forbidden origin" });
  try {
    await route(req, res, url);
  } catch (error) {
    store.log(`${req.method} ${url.pathname} — ${error.message}`, "error");
    if (!res.headersSent) json(res, 500, { error: error.message });
  }
});

/** Is VSO_ai itself already answering on `p`? */
async function vsoRunningOn(p) {
  try {
    const res = await fetch(`http://127.0.0.1:${p}/api/flow/status`, { signal: AbortSignal.timeout(1500) });
    const body = await res.json();
    return res.ok && typeof body?.extension === "boolean";
  } catch {
    return false;
  }
}

/** Thrown when another VSO_ai already runs: a second one would share
 *  data/vso.json and split jobs from the extension across two ports. */
export class AlreadyRunningError extends Error {
  constructor(url) {
    super(`VSO_ai เปิดอยู่แล้วที่ ${url}`);
    this.url = url;
  }
}

function listen(attempt = 0) {
  return new Promise((resolveListen, rejectListen) => {
    port = PORT_START + attempt;
    const busyPort = port;
    const onError = async (error) => {
      if (error.code !== "EADDRINUSE" || attempt >= 20) return rejectListen(error);
      if (await vsoRunningOn(busyPort)) return rejectListen(new AlreadyRunningError(`http://127.0.0.1:${busyPort}`));
      resolveListen(listen(attempt + 1)); // some other program: try the next port
    };
    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", onError);
      const orphans = store.reconcileOrphans();
      // Links added before a restart that never got their details.
      for (const job of store.jobs()) {
        if (job.status === store.JOB.PENDING && !job.product?.image && !job.productError) runner.prefetchProduct(job.id);
      }
      store.log(`VSO_ai พร้อมที่ http://127.0.0.1:${port}${orphans ? ` (พบงานค้าง ${orphans} งาน — ตั้งเป็นล้มเหลวแล้ว)` : ""}`);
      resolveListen(port);
    });
  });
}

let started = null;
/** Start the server once; resolves with its URL. Rejects with
 *  AlreadyRunningError when another VSO_ai already serves on our port. */
export function startServer() {
  if (!started) started = listen().then((p) => ({ port: p, url: `http://127.0.0.1:${p}` }));
  return started;
}

export function shutdown() {
  store.flushNow();
}

// Keep the UI's Flow chip fresh without the browser polling the API.
setInterval(() => {
  if (!sseClients.size) return;
  const data = `event: flow\ndata: ${JSON.stringify(ext.status())}\n\n`;
  for (const res of sseClients) res.write(data);
}, 5000).unref();

/** Open the UI in the user's default browser — the one with the extension. */
function openInBrowser(url) {
  const [cmd, args] = process.platform === "win32"
    ? ["cmd", ["/c", "start", "", url]]
    : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  spawn(cmd, args, { detached: true, stdio: "ignore" }).on("error", () => {}).unref();
}

// `node server/server.mjs [--open]` starts the app; the UI is a normal browser page.
const invokedDirectly = process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase();
if (invokedDirectly) {
  process.on("SIGINT", () => { shutdown(); process.exit(0); });
  startServer()
    .then(({ url }) => {
      console.log(`[VSO] เปิดหน้าโปรแกรมที่ ${url}`);
      if (process.argv.includes("--open")) openInBrowser(url);
    })
    .catch((error) => {
      if (error instanceof AlreadyRunningError) {
        // Do not start a second copy: show the one that is already running.
        console.log(`[VSO] ${error.message} — เปิดหน้าโปรแกรมตัวเดิมแทน (ไม่เปิดตัวที่สอง)`);
        if (process.argv.includes("--open")) openInBrowser(error.url);
        setTimeout(() => process.exit(0), 500);
        return;
      }
      console.error(error);
      process.exit(1);
    });
}

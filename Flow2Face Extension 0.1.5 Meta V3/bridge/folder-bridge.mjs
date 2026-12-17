// Local Folder Bridge for Flow2Face
// Exposes C:\Users\<user>\Downloads\ShopFlowV1 over http://127.0.0.1:47821
// so every Chrome browser/profile on the same PC shares the exact same clip
// library, uploads, captions, thumbnails, and trash without folder picking.

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const PORT = Number(process.env.FLOW2FACE_BRIDGE_PORT || 47821);
const HOST = "127.0.0.1";
const ROOT_DIR = path.join(os.homedir(), "Downloads", "ShopFlowV1");
const META_AI_ROOT_DIR = path.join(os.homedir(), "Downloads", "ShopFlowV1 Meta AI");
const TRASH_TTL_MS = 24 * 60 * 60 * 1000;

function dirsFor(folderOrSource) {
  const isMeta = folderOrSource === "ShopFlowV1 Meta AI" || folderOrSource === "meta-ai";
  const rootDir = isMeta ? META_AI_ROOT_DIR : ROOT_DIR;
  return {
    rootDir,
    trashDir: path.join(rootDir, "trash"),
    thumbDir: path.join(rootDir, "temp_pic"),
    label: isMeta ? "Downloads\\ShopFlowV1 Meta AI" : "Downloads\\ShopFlowV1",
  };
}

const ALL_SETS = [dirsFor("default"), dirsFor("meta-ai")];

async function ensureDirs(set = dirsFor("default")) {
  await fsp.mkdir(set.rootDir, { recursive: true });
  await fsp.mkdir(set.trashDir, { recursive: true });
  await fsp.mkdir(set.thumbDir, { recursive: true });
}

function findSetContaining(subDirKey, fileName) {
  for (const s of ALL_SETS) {
    const dir = subDirKey ? s[subDirKey] : s.rootDir;
    if (fs.existsSync(path.join(dir, fileName))) return s;
  }
  return null;
}

function safeName(name) {
  return path.basename(String(name || "").trim()).replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_");
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type,X-Meta",
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJsonBody(req) {
  const buf = await readBody(req);
  return JSON.parse(buf.toString("utf8") || "{}");
}

async function purgeExpiredTrash() {
  const now = Date.now();
  let removed = 0;
  for (const s of ALL_SETS) {
    await ensureDirs(s);
    const entries = await fsp.readdir(s.trashDir, { withFileTypes: true }).catch(() => []);
    for (const ent of entries) {
      if (!ent.isFile()) continue;
      const full = path.join(s.trashDir, ent.name);
      const st = await fsp.stat(full).catch(() => null);
      if (st && now - st.mtimeMs > TRASH_TTL_MS) {
        await fsp.unlink(full).catch(() => {});
        removed += 1;
      }
    }
  }
  return removed;
}

async function listReels() {
  await purgeExpiredTrash();
  const items = [];
  const posted = [];
  let trashCount = 0;

  for (const s of ALL_SETS) {
    const entries = await fsp.readdir(s.rootDir, { withFileTypes: true }).catch(() => []);
    const mp4Set = new Set(entries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".mp4")).map((e) => e.name));

    for (const videoFile of mp4Set) {
      const base = videoFile.slice(0, -4);
      const jsonFile = `${base}.json`;
      const jsonPath = path.join(s.rootDir, jsonFile);
      let meta = null;
      try {
        meta = JSON.parse(await fsp.readFile(jsonPath, "utf8"));
      } catch {
        const st = await fsp.stat(path.join(s.rootDir, videoFile)).catch(() => null);
        meta = {
          videoFile,
          jsonFile,
          title: base,
          productTitle: base,
          caption: "",
          source: s.rootDir === META_AI_ROOT_DIR ? "meta-ai" : "uploaded",
          status: "ready",
          createdAt: st ? st.mtimeMs : Date.now(),
        };
        await fsp.writeFile(jsonPath, JSON.stringify(meta, null, 2), "utf8").catch(() => {});
      }
      const full = { ...meta, videoFile, jsonFile };
      if (full.status === "posted") posted.push(full);
      else items.push(full);
    }

    const trashEntries = await fsp.readdir(s.trashDir, { withFileTypes: true }).catch(() => []);
    trashCount += trashEntries.filter((e) => e.isFile() && e.name.toLowerCase().endsWith(".mp4")).length;
  }

  items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  posted.sort((a, b) => (b.postedAt || b.createdAt || 0) - (a.postedAt || a.createdAt || 0));

  return {
    items,
    posted,
    trashCount,
    status: { configured: true, granted: true, bridge: true, name: "Downloads\\ShopFlowV1", permission: "granted" },
  };
}

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type,X-Meta",
    });
    res.end();
    return;
  }

  try {
    const url = new URL(req.url || "/", `http://${HOST}:${PORT}`);
    const pathname = decodeURIComponent(url.pathname);

    if (req.method === "GET" && pathname === "/health") {
      await ensureDirs();
      return sendJson(res, 200, { ok: true, folder: ROOT_DIR });
    }

    if (req.method === "GET" && pathname === "/reels") {
      return sendJson(res, 200, await listReels());
    }

    if (req.method === "GET" && pathname.startsWith("/reels/video/")) {
      const name = safeName(pathname.slice("/reels/video/".length));
      const set = findSetContaining("rootDir", name);
      if (!set) return sendJson(res, 404, { error: "not_found" });
      const full = path.join(set.rootDir, name);
      const st = await fsp.stat(full);
      const range = req.headers.range;
      if (range) {
        const m = /^bytes=(\d+)-(\d*)$/.exec(range);
        const start = m ? Number(m[1]) : 0;
        const end = m && m[2] ? Math.min(Number(m[2]), st.size - 1) : st.size - 1;
        res.writeHead(206, {
          "Content-Type": "video/mp4",
          "Content-Range": `bytes ${start}-${end}/${st.size}`,
          "Accept-Ranges": "bytes",
          "Content-Length": end - start + 1,
          "Access-Control-Allow-Origin": "*",
        });
        fs.createReadStream(full, { start, end }).pipe(res);
      } else {
        res.writeHead(200, {
          "Content-Type": "video/mp4",
          "Content-Length": st.size,
          "Accept-Ranges": "bytes",
          "Access-Control-Allow-Origin": "*",
        });
        fs.createReadStream(full).pipe(res);
      }
      return;
    }

    if (req.method === "GET" && pathname.startsWith("/thumbs/")) {
      const name = safeName(pathname.slice("/thumbs/".length));
      const set = findSetContaining("thumbDir", name);
      if (!set) return sendJson(res, 404, { error: "not_found" });
      const full = path.join(set.thumbDir, name);
      const ext = path.extname(name).toLowerCase();
      const mime = ext === ".png" ? "image/png" : ext === ".webp" ? "image/webp" : "image/jpeg";
      res.writeHead(200, { "Content-Type": mime, "Access-Control-Allow-Origin": "*" });
      fs.createReadStream(full).pipe(res);
      return;
    }

    if (req.method === "POST" && pathname === "/reels/save") {
      const rawMeta = req.headers["x-meta"] ? JSON.parse(decodeURIComponent(String(req.headers["x-meta"]))) : {};
      const targetSet = dirsFor(rawMeta?.meta?.folder || rawMeta?.meta?.source || rawMeta?.folder);
      await ensureDirs(targetSet);
      const cleanBase = safeName(String(rawMeta.baseName || "video").replace(/\.mp4$/i, "")) || "video";
      let candidate = cleanBase;
      let n = 1;
      while (fs.existsSync(path.join(targetSet.rootDir, `${candidate}.mp4`)) || fs.existsSync(path.join(targetSet.rootDir, `${candidate}.json`))) {
        n += 1;
        candidate = `${cleanBase} (${n})`;
      }
      const videoFile = `${candidate}.mp4`;
      const jsonFile = `${candidate}.json`;
      const videoBuf = await readBody(req);
      const fullMeta = { ...(rawMeta.meta || {}), videoFile, jsonFile };
      await fsp.writeFile(path.join(targetSet.rootDir, videoFile), videoBuf);
      await fsp.writeFile(path.join(targetSet.rootDir, jsonFile), JSON.stringify(fullMeta, null, 2), "utf8");
      return sendJson(res, 200, fullMeta);
    }

    if (req.method === "POST" && pathname === "/reels/update") {
      const { jsonFile, patch, folder, source } = await readJsonBody(req);
      const name = safeName(jsonFile);
      const set = (folder || source) ? dirsFor(folder || source) : findSetContaining("rootDir", name);
      if (!set) return sendJson(res, 404, { error: "not_found" });
      const full = path.join(set.rootDir, name);
      if (!fs.existsSync(full)) return sendJson(res, 404, { error: "not_found" });
      const cur = JSON.parse(await fsp.readFile(full, "utf8"));
      const next = { ...cur, ...(patch || {}), videoFile: cur.videoFile, jsonFile: cur.jsonFile };
      await fsp.writeFile(full, JSON.stringify(next, null, 2), "utf8");
      return sendJson(res, 200, next);
    }

    if (req.method === "POST" && pathname === "/reels/delete") {
      const { jsonFile, videoFile, imageFile } = await readJsonBody(req);
      for (const s of ALL_SETS) {
        if (jsonFile) await fsp.unlink(path.join(s.rootDir, safeName(jsonFile))).catch(() => {});
        if (videoFile) await fsp.unlink(path.join(s.rootDir, safeName(videoFile))).catch(() => {});
        if (imageFile) await fsp.unlink(path.join(s.thumbDir, safeName(imageFile))).catch(() => {});
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && pathname === "/reels/trash") {
      const { jsonFile, videoFile, patch } = await readJsonBody(req);
      const vf = videoFile ? safeName(videoFile) : "";
      const jf = jsonFile ? safeName(jsonFile) : (vf ? `${vf.slice(0, -4)}.json` : "");
      const set = (vf && findSetContaining("rootDir", vf)) || (jf && findSetContaining("rootDir", jf)) || dirsFor("default");
      await ensureDirs(set);
      let meta = { videoFile: vf, jsonFile: jf };
      if (jf && fs.existsSync(path.join(set.rootDir, jf))) {
        meta = JSON.parse(await fsp.readFile(path.join(set.rootDir, jf), "utf8"));
      }
      const nextMeta = { ...meta, ...(patch || {}), trashedAt: Date.now() };
      if (vf && fs.existsSync(path.join(set.rootDir, vf))) {
        await fsp.rename(path.join(set.rootDir, vf), path.join(set.trashDir, vf)).catch(async () => {
          await fsp.copyFile(path.join(set.rootDir, vf), path.join(set.trashDir, vf));
          await fsp.unlink(path.join(set.rootDir, vf)).catch(() => {});
        });
      }
      if (jf) {
        await fsp.writeFile(path.join(set.trashDir, jf), JSON.stringify(nextMeta, null, 2), "utf8");
        await fsp.unlink(path.join(set.rootDir, jf)).catch(() => {});
      }
      return sendJson(res, 200, { ok: true });
    }

    if (req.method === "POST" && pathname === "/reels/clear-trash") {
      let removed = 0;
      for (const s of ALL_SETS) {
        await ensureDirs(s);
        const entries = await fsp.readdir(s.trashDir, { withFileTypes: true }).catch(() => []);
        for (const ent of entries) {
          if (!ent.isFile()) continue;
          await fsp.unlink(path.join(s.trashDir, ent.name)).catch(() => {});
          if (ent.name.toLowerCase().endsWith(".mp4")) removed += 1;
        }
      }
      return sendJson(res, 200, { ok: true, removed });
    }

    if (req.method === "POST" && pathname === "/thumbs/save") {
      const { baseName, imageUrl, folder, source } = await readJsonBody(req);
      const targetSet = dirsFor(folder || source);
      await ensureDirs(targetSet);
      if (!imageUrl) return sendJson(res, 200, { imageFile: "" });
      try {
        const resp = await fetch(imageUrl);
        if (!resp.ok) return sendJson(res, 200, { imageFile: "" });
        const buf = Buffer.from(await resp.arrayBuffer());
        const ct = resp.headers.get("content-type") || "";
        const ext = ct.includes("png") ? "png" : ct.includes("webp") ? "webp" : "jpg";
        const clean = safeName(baseName || "pic").slice(0, 80) || "pic";
        const imageFile = `${clean}.${ext}`;
        await fsp.writeFile(path.join(targetSet.thumbDir, imageFile), buf);
        return sendJson(res, 200, { imageFile });
      } catch {
        return sendJson(res, 200, { imageFile: "" });
      }
    }

    return sendJson(res, 404, { error: "not_found" });
  } catch (err) {
    return sendJson(res, 500, { error: String(err?.message || err) });
  }
});

Promise.all(ALL_SETS.map((s) => ensureDirs(s))).then(() => {
  server.listen(PORT, HOST, () => {
    console.log(`Flow2Face Folder Bridge running at http://${HOST}:${PORT}`);
    console.log(`Shared Folder: ${ROOT_DIR} & ${META_AI_ROOT_DIR}`);
  });
});

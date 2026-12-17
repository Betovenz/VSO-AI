// Native Messaging Host for Flow2Face.
// Chrome wakes this script up on demand; if folder-bridge.mjs is not yet
// listening on 127.0.0.1:47821, it spawns it detached and hidden, waits for
// /health, replies { ok: true }, and exits cleanly.

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BRIDGE_SCRIPT = path.join(__dirname, "folder-bridge.mjs");
const HEALTH_URL = "http://127.0.0.1:47821/health";

function sendNativeMessage(obj) {
  const json = Buffer.from(JSON.stringify(obj), "utf8");
  const header = Buffer.alloc(4);
  header.writeUInt32LE(json.length, 0);
  process.stdout.write(Buffer.concat([header, json]));
}

async function isBridgeHealthy() {
  try {
    const resp = await fetch(HEALTH_URL, { signal: AbortSignal.timeout(800) });
    return resp.ok;
  } catch {
    return false;
  }
}

async function ensureBridge() {
  if (await isBridgeHealthy()) return { ok: true, alreadyRunning: true };
  const child = spawn(process.execPath, [BRIDGE_SCRIPT], {
    cwd: path.dirname(__dirname),
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  for (let i = 0; i < 20; i += 1) {
    await new Promise((r) => setTimeout(r, 150));
    if (await isBridgeHealthy()) return { ok: true, started: true };
  }
  return { ok: false, error: "folder-bridge did not start in time" };
}

// Read one native message (4-byte LE length + JSON) from stdin, then ensureBridge.
const chunks = [];
let expectedLen = null;

function tryProcess() {
  const buf = Buffer.concat(chunks);
  if (expectedLen === null && buf.length >= 4) {
    expectedLen = buf.readUInt32LE(0);
  }
  if (expectedLen !== null && buf.length >= 4 + expectedLen) {
    process.stdin.pause();
    ensureBridge()
      .then((res) => sendNativeMessage(res))
      .catch((err) => sendNativeMessage({ ok: false, error: String(err?.message || err) }))
      .finally(() => setTimeout(() => process.exit(0), 50));
  }
}

process.stdin.on("data", (chunk) => {
  chunks.push(chunk);
  tryProcess();
});

process.stdin.on("end", () => {
  if (expectedLen === null) {
    ensureBridge()
      .then((res) => sendNativeMessage(res))
      .catch(() => {})
      .finally(() => process.exit(0));
  }
});

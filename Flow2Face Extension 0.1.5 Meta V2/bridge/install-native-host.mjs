// Registers the Flow2Face Native Messaging Host in Windows Registry so Chrome
// automatically wakes up folder-bridge.mjs whenever any Flow2Face Extension opens.

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { execFileSync, spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST_NAME = "com.flow2face.bridge";
const BAT_PATH = path.join(__dirname, "native-host.bat");
const MANIFEST_PATH = path.join(__dirname, `${HOST_NAME}.json`);
const NATIVE_SCRIPT = path.join(__dirname, "native-host.mjs");

function findExtensionIds() {
  const ids = new Set(process.argv.slice(2).map((s) => s.trim()).filter((s) => /^[a-p]{32}$/i.test(s)));
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  const userDataDirs = [
    path.join(localAppData, "Google", "Chrome", "User Data"),
    path.join(localAppData, "Microsoft", "Edge", "User Data"),
    path.join(localAppData, "BraveSoftware", "Brave-Browser", "User Data"),
  ];

  for (const ud of userDataDirs) {
    if (!fs.existsSync(ud)) continue;
    for (const entry of fs.readdirSync(ud, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      for (const prefName of ["Secure Preferences", "Preferences"]) {
        const prefFile = path.join(ud, entry.name, prefName);
        if (!fs.existsSync(prefFile)) continue;
        try {
          const data = JSON.parse(fs.readFileSync(prefFile, "utf8"));
          const settings = data?.extensions?.settings || {};
          for (const [extId, info] of Object.entries(settings)) {
            const p = String(info?.path || "");
            let name = String(info?.manifest?.name || "");
            if (!name && p && fs.existsSync(path.join(p, "manifest.json"))) {
              try {
                name = String(JSON.parse(fs.readFileSync(path.join(p, "manifest.json"), "utf8"))?.name || "");
              } catch { /* ignore */ }
            }
            if (/VSO_ai/i.test(p) || /Flow2Face/i.test(name)) {
              if (/^[a-p]{32}$/i.test(extId)) ids.add(extId.toLowerCase());
            }
          }
        } catch { /* ignore unreadable pref */ }
      }
    }
  }
  return [...ids];
}

const ids = findExtensionIds();
if (!ids.length) {
  console.error("ไม่พบ Extension ID ของ Flow2Face ใน Chrome — กรุณาโหลด Extension ใน Chrome ก่อน หรือส่ง ID ต่อท้ายคำสั่ง");
  process.exit(1);
}

// 1. Write native-host.bat using exact node.exe path
fs.writeFileSync(BAT_PATH, `@echo off\r\n"${process.execPath}" "${NATIVE_SCRIPT}"\r\n`, "utf8");

// 2. Write Native Messaging host manifest
const manifest = {
  name: HOST_NAME,
  description: "Flow2Face Shared Folder Bridge Launcher",
  path: BAT_PATH,
  type: "stdio",
  allowed_origins: ids.map((id) => `chrome-extension://${id}/`),
};
fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2), "utf8");

// 3. Register in HKCU for Chrome and Edge
const regKeys = [
  `HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\${HOST_NAME}`,
  `HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\${HOST_NAME}`,
];
for (const key of regKeys) {
  execFileSync("reg", ["add", key, "/ve", "/t", "REG_SZ", "/d", MANIFEST_PATH, "/f"], { stdio: "ignore" });
}

console.log(`Registered ${HOST_NAME} -> ${MANIFEST_PATH}`);
console.log(`Allowed Extension IDs (${ids.length}): ${ids.join(", ")}`);

// 4. Create hidden Windows Startup launcher so bridge auto-starts on boot without a cmd window
const bridgeScript = path.join(__dirname, "folder-bridge.mjs");
const appData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
const startupDir = path.join(appData, "Microsoft", "Windows", "Start Menu", "Programs", "Startup");
try {
  fs.mkdirSync(startupDir, { recursive: true });
  const vbsPath = path.join(startupDir, "Flow2Face-Bridge.vbs");
  const cmd = `"${process.execPath}" "${bridgeScript}"`.replace(/"/g, '""');
  fs.writeFileSync(vbsPath, `CreateObject("WScript.Shell").Run "${cmd}", 0, False\r\n`, "utf8");
  console.log(`Startup auto-launch installed -> ${vbsPath}`);
} catch { /* ignore startup write errors */ }

// 5. Also start folder-bridge immediately in background (hidden) so it works right away.
try {
  const resp = await fetch("http://127.0.0.1:47821/health", { signal: AbortSignal.timeout(500) });
  if (resp.ok) process.exit(0);
} catch { /* not running yet */ }
const child = spawn(process.execPath, [bridgeScript], {
  cwd: path.dirname(__dirname),
  detached: true,
  stdio: "ignore",
  windowsHide: true,
});
child.unref();
console.log("Started Shared Folder Bridge in background (http://127.0.0.1:47821).");

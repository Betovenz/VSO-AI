// Build an obfuscated copy of the extension into extension-dist/.
//
// Goal: make the code hard to read/copy while keeping every function working,
// including the three functions that are injected into flow.google.com with
// chrome.scripting.executeScript (they are serialized with .toString(), so they
// must stay self-contained). To guarantee that, we obfuscate with:
//   - stringArray:false  → no module-level string table an injected function
//     could reference once it runs in the Flow page
//   - renameGlobals:false → export/import names are untouched, so the ES modules
//     still link to each other
// Local variables, numbers and control flow are still mangled, and strings are
// written as \uXXXX escapes, so each file reads as "alien" code.

import { readdirSync, statSync, mkdirSync, rmSync, copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { join, dirname, relative, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const root = dirname(fileURLToPath(import.meta.url));
// Optional args: <srcDir> <outDir>. Defaults build the Windows/base extension.
// The Mac build passes "extension-mac" and "extension-mac-dist".
const [srcArg = "extension", outArg = "extension-dist"] = process.argv.slice(2);
const SRC = join(root, srcArg);
const OUT = join(root, outArg);

const require = createRequire(import.meta.url);
let obfuscate;
try {
  ({ obfuscate } = require("javascript-obfuscator"));
} catch {
  const installer = process.platform === "darwin" ? "build-dist.command" : "build-dist.bat";
  console.error(`\n  ไม่พบ javascript-obfuscator — รัน ${installer} เพื่อให้มันติดตั้งให้ก่อน\n`);
  process.exit(1);
}

const OPTIONS = {
  compact: true,
  target: "browser",
  // keep the module graph intact: do not touch export / import names
  renameGlobals: false,
  identifierNamesGenerator: "hexadecimal", // locals become _0x-style names
  // never pull strings into a shared array: injected page functions must carry
  // their own strings. \uXXXX keeps them inline and unreadable.
  stringArray: false,
  unicodeEscapeSequence: true,
  // intra-function only — safe inside a serialized, injected function
  controlFlowFlattening: true,
  controlFlowFlatteningThreshold: 0.75,
  numbersToExpressions: true,
  simplify: true,
  // off on purpose: these add shared helpers or object-key maps that would
  // either break injected functions or the Flow RPC payload shapes
  deadCodeInjection: false,
  transformObjectKeys: false,
  selfDefending: false,
  disableConsoleOutput: false,
};

function walk(dir) {
  const files = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) files.push(...walk(full));
    else files.push(full);
  }
  return files;
}

function cleanDir(dir) {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch (err) {
    if (err?.code !== "EPERM" && err?.code !== "EBUSY") throw err;
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      try {
        if (statSync(full).isDirectory()) cleanDir(full);
        else rmSync(full, { force: true });
      } catch { /* ignore locked folder handle on Windows */ }
    }
  }
}

cleanDir(OUT);
mkdirSync(OUT, { recursive: true });

let obfuscated = 0;
let copied = 0;
for (const srcFile of walk(SRC)) {
  const rel = relative(SRC, srcFile);
  const destFile = join(OUT, rel);
  mkdirSync(dirname(destFile), { recursive: true });
  if (extname(srcFile) === ".js") {
    const code = readFileSync(srcFile, "utf8");
    const result = obfuscate(code, OPTIONS).getObfuscatedCode();
    writeFileSync(destFile, result);
    obfuscated += 1;
  } else {
    copyFileSync(srcFile, destFile);
    copied += 1;
  }
}

const outName = relative(root, OUT);
// Include bridge scripts & launchers alongside the built extension so distributing
// extension-dist/ carries everything needed for cross-Chrome sync.
for (const relFile of [
  "start-bridge.bat",
  "install-native-host.bat",
  join("bridge", "folder-bridge.mjs"),
  join("bridge", "native-host.mjs"),
  join("bridge", "install-native-host.mjs"),
]) {
  const srcExtra = join(root, relFile);
  const dstExtra = join(OUT, relFile);
  if (statSync(srcExtra, { throwIfNoEntry: false })) {
    mkdirSync(dirname(dstExtra), { recursive: true });
    copyFileSync(srcExtra, dstExtra);
    copied += 1;
  }
}

console.log(`\n  เสร็จแล้ว → ${outName}/`);
console.log(`  โค้ด .js ที่ซ่อนแล้ว: ${obfuscated} ไฟล์ · ไฟล์อื่นที่คัดลอก: ${copied} ไฟล์`);
console.log(`\n  โหลด extension จากโฟลเดอร์ ${outName} (Load unpacked) ได้เลย\n`);

import assert from "node:assert/strict";

// in-memory chrome.storage.local
const mem = {};
globalThis.chrome = { storage: { local: {
  async get(k) { return { [k]: mem[k] }; },
  async set(o) { Object.assign(mem, structuredClone(o)); },
  async remove(k) { delete mem[k]; },
} } };

const { validateSerial, checkLicense, maskSerial } = await import("../extension/lib/license.js");

const doc = (fields) => async () => ({ ok: true, status: 200, json: async () => ({ fields }) });
const future = new Date(Date.now() + 86_400_000).toISOString();
const past = new Date(Date.now() - 1000).toISOString();

// good serial
const ok = await validateSerial(" ABC-123 ", { fetchImpl: doc({ status: { stringValue: "active" }, expiresAt: { timestampValue: future } }) });
assert.equal(ok.serial, "ABC-123");
assert.equal(ok.expiresAt, future);

// URL hits the licenses collection of the shared project
let seen = "";
await validateSerial("S1", { fetchImpl: async (url) => { seen = url; return { ok: true, status: 200, json: async () => ({ fields: { status: { stringValue: "ACTIVE" } } }) }; } });
assert.match(seen, /projects\/autonimationgt-license\/databases\/\(default\)\/documents\/licenses\/S1\?key=/);

const rejects = (p, re) => assert.rejects(p, (e) => re.test(e.message));
await rejects(validateSerial("", { fetchImpl: doc({}) }), /กรุณากรอก/);
await rejects(validateSerial("a/b", { fetchImpl: doc({}) }), /ไม่ถูกต้อง/);
await rejects(validateSerial("X", { fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) }) }), /ไม่ถูกต้อง/);
await rejects(validateSerial("X", { fetchImpl: doc({ status: { stringValue: "disabled" } }) }), /ปิดการใช้งาน/);
await rejects(validateSerial("X", { fetchImpl: doc({ status: { stringValue: "active" }, expiresAt: { timestampValue: past } }) }), /หมดอายุ/);
const net = await validateSerial("X", { fetchImpl: async () => { throw new TypeError("Failed to fetch"); } }).catch((e) => e);
assert.equal(net.network, true);

// stored login: fresh check skips the server, expired login is dropped
assert.equal((await checkLicense()).ok, false);
mem.license = { serial: "S1", expiresAt: future, checkedAt: Date.now() };
assert.equal((await checkLicense()).ok, true);
mem.license = { serial: "S1", expiresAt: past, checkedAt: Date.now() };
assert.equal((await checkLicense()).ok, false);
assert.equal(mem.license, undefined, "expired login is removed");

assert.equal(maskSerial("ABCDEFGHIJKL"), "ABCD••••IJKL");
console.log("license checks passed");

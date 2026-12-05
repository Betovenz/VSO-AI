// Pages kept on the license server per serial: encryption round trip, the
// Firestore requests, and the store hook that triggers an upload.
import assert from "node:assert/strict";
import * as pageSync from "../extension/lib/page-sync.js";
import * as store from "../extension/lib/store.js";

const PAGES = [
  { id: "111", name: "ป้ายยาเก่ง", token: "EAAtoken111", tokenUpdatedAt: 5, disabled: false, extra: "dropped" },
  { id: "222", name: "Second", token: "EAAtoken222", tokenUpdatedAt: 6, disabled: true },
  { id: "", name: "no id", token: "x" },
];

// --- encryption
const blob = await pageSync.encryptPages(PAGES, "SERIAL-A");
assert.ok(!blob.includes("EAAtoken"), "tokens must not be readable in the stored blob");
const back = await pageSync.decryptPages(blob, "SERIAL-A");
assert.equal(back.length, 2);
assert.deepEqual(back[0], { id: "111", name: "ป้ายยาเก่ง", token: "EAAtoken111", tokenUpdatedAt: 5, disabled: false });
assert.equal(back[1].disabled, true);
await assert.rejects(() => pageSync.decryptPages(blob, "SERIAL-B"), "another serial cannot read the pages");

// --- fake Firestore
const docs = new Map();
const calls = [];
const fakeFetch = async (url, init = {}) => {
  calls.push({ url, method: init.method || "GET" });
  const serial = decodeURIComponent(url.split("/licensePages/")[1].split("?")[0]);
  const json = (status, body) => ({ status, ok: status < 300, json: async () => body });
  if ((init.method || "GET") === "GET") return docs.has(serial) ? json(200, { fields: docs.get(serial) }) : json(404, {});
  if (init.method === "PATCH") {
    if (serial === "DENIED") return json(403, { error: { message: "Missing or insufficient permissions." } });
    docs.set(serial, JSON.parse(init.body).fields);
    return json(200, {});
  }
  return json(400, {});
};

assert.equal(await pageSync.pullPages("SERIAL-A", { fetchImpl: fakeFetch }), null);
assert.equal(await pageSync.pushPages("SERIAL-A", PAGES, { fetchImpl: fakeFetch }), 2);
const patch = calls.at(-1);
assert.equal(patch.method, "PATCH");
assert.ok(patch.url.includes("/documents/licensePages/SERIAL-A?key="));
for (const f of ["v", "data", "count", "updatedAt"]) assert.ok(patch.url.includes(`updateMask.fieldPaths=${f}`));
assert.equal(docs.get("SERIAL-A").count.integerValue, "2");
const pulled = await pageSync.pullPages("SERIAL-A", { fetchImpl: fakeFetch });
assert.ok(pageSync.samePages(pulled.pages, PAGES));
assert.ok(pulled.updatedAt);
assert.equal(await pageSync.pullPages("SERIAL-B", { fetchImpl: fakeFetch }), null);
await assert.rejects(() => pageSync.pushPages("DENIED", PAGES, { fetchImpl: fakeFetch }), (e) => e.status === 403 && /Rules/.test(e.message));
await assert.rejects(() => pageSync.pullPages("X", { fetchImpl: async () => { throw new Error("offline"); } }), (e) => e.network === true);

// --- store: a change made here marks the pages dirty and calls the hook;
// a change copied from the server (fbPagesDirty given) does not.
const mem = { data: {}, async get(k) { return { [k]: this.data[k] }; }, async set(o) { Object.assign(this.data, o); } };
await store.init(mem);
let hooked = 0;
store.setOnFbPagesChange(() => { hooked += 1; });
store.updateSettings({ fbPages: PAGES.slice(0, 1) });
assert.equal(hooked, 1);
assert.equal(store.settings().fbPagesDirty, true);
store.updateSettings({ fbPages: PAGES.slice(0, 1) }); // same list: no upload
assert.equal(hooked, 1);
store.updateSettings({ fbPages: PAGES.slice(0, 2), fbPagesOwner: "SERIAL-A", fbPagesDirty: false });
assert.equal(hooked, 1);
assert.equal(store.settings().fbPagesDirty, false);
assert.equal(store.settings().fbPagesOwner, "SERIAL-A");
store.updateSettings({ fbIntervalMinutes: 20 }); // unrelated setting
assert.equal(hooked, 1);
store.setOnFbPagesChange(null);

console.log("page-sync checks passed");
process.exit(0);

import assert from "node:assert/strict";
import { pageLoads, pickLeastLoaded, assignBalanced, isAutoAssignable, pickClipsForPages } from "../extension/lib/page-assign.js";

const pages = [{ id: "a" }, { id: "b" }, { id: "c" }];
const items = [{ fbPageId: "a" }, { fbPageId: "a" }, { fbPageId: "b" }, { fbPageId: "" }, { fbPageId: "gone" }];

const loads = pageLoads(items, pages);
assert.deepEqual([...loads], [["a", 2], ["b", 1], ["c", 0]]);

assert.equal(pickLeastLoaded(pages, loads).id, "c");
assert.equal(pickLeastLoaded([], loads), null);
// ties broken by the random function
const tie = new Map([["a", 1], ["b", 1], ["c", 1]]);
assert.equal(pickLeastLoaded(pages, tie, () => 0).id, "a");
assert.equal(pickLeastLoaded(pages, tie, () => 0.99).id, "c");

// 4 more clips onto loads a2 b1 c0 → ends level at 3/2/2 ... balanced
const l2 = pageLoads(items, pages);
const out = assignBalanced(4, pages, l2, () => 0);
assert.equal(out.length, 4);
assert.deepEqual([...l2.values()].sort(), [2, 2, 3]);
assert.equal(assignBalanced(3, [], new Map()).length, 0);

assert.equal(isAutoAssignable({ status: "ready", caption: "hi" }), true);
assert.equal(isAutoAssignable({ caption: "hi" }), true, "missing status counts as ready");
assert.equal(isAutoAssignable({ status: "ready", caption: "  " }), false, "needs a caption");
assert.equal(isAutoAssignable({ status: "ready", caption: "hi", source: "uploaded" }), false, "uploads are sent by hand");
assert.equal(isAutoAssignable({ status: "ready", caption: "hi", fbPageId: "a" }), false, "already in a page");
assert.equal(isAutoAssignable({ status: "failed", caption: "hi" }), false);

const clips = [
  { jsonFile: "a3", fbPageId: "a", caption: "x", createdAt: 3 },
  { jsonFile: "a1", fbPageId: "a", caption: "x", createdAt: 1 },
  { jsonFile: "a2", fbPageId: "a", caption: "x", createdAt: 2 },
  { jsonFile: "a0", fbPageId: "a", caption: "", createdAt: 0 },
  { jsonFile: "aw", fbPageId: "a", caption: "x", createdAt: 0, status: "waiting" },
  { jsonFile: "b1", fbPageId: "b", caption: "x", createdAt: 5 },
];
assert.deepEqual(pickClipsForPages(clips, ["a", "b"], 2).map((c) => c.jsonFile), ["a1", "a2", "b1"], "oldest ready, captioned first");
assert.equal(pickClipsForPages(clips, ["a"], 0).length, 1, "at least 1 per page");
const many = Array.from({ length: 15 }, (_, i) => ({ jsonFile: `m${i}`, fbPageId: "m", caption: "x", createdAt: i }));
assert.equal(pickClipsForPages(many, ["m"], 99).length, 10, "at most 10 per page");

console.log("page-assign checks passed");

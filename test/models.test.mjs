import assert from "node:assert/strict";
import * as flow from "../extension/lib/flow-rpc.js";
import { VIDEO_MODELS, videoModel, DEFAULT_VIDEO_MODEL } from "../extension/lib/models.js";

const PROJECT = "50bb9736-86be-45c1-b4c5-089bf89c8fe8";
const IMAGE = "49929b89-aecd-4659-b714-d049145121e5";

// 0-credit 8s R2V model is the default; unknown ids fall back to it
assert.equal(DEFAULT_VIDEO_MODEL, "veo_3_1_r2v_lite_low_priority");
assert.equal(videoModel("nope").id, "veo_3_1_r2v_lite_low_priority");
for (const m of VIDEO_MODELS) assert.ok(["edit", "extend", "r2v"].includes(m.continuation), m.id);

// clip 1 sends the chosen model
// The Veo path stays in flow-rpc.js even though Settings only lists Omni Flash now.
const veo = { clip1Model: "veo_3_1_r2v_lite", clip2Model: "veo_3_1_extension_lite_low_priority" };
assert.equal(flow.buildClip1({ projectId: PROJECT, captcha: "C", prompt: "P", imageMediaIds: [IMAGE], model: veo.clip1Model })[0][0][2], "veo_3_1_r2v_lite");
assert.equal(flow.buildClip1({ projectId: PROJECT, captcha: "C", prompt: "P", imageMediaIds: [IMAGE] })[0][0][2], "abra_r2v_10s");

// 0-credit Text-to-Video (YhhmEf)
const t2v = flow.buildTextToVideo({ projectId: PROJECT, captcha: "C", prompt: "P_T2V" });
assert.deepEqual(t2v[0][0][0], [null, null, [[["P_T2V"]]]]);
assert.equal(t2v[0][0][1], "veo_3_1_t2v_lite_low_priority");
assert.deepEqual(t2v[1][10], ["C", 1]);
assert.equal(t2v[2][1], 1);

// Omni Flash edit window follows the clip length (24 fps)
assert.deepEqual(flow.buildClip2({ projectId: PROJECT, captcha: "C", prompt: "P", clip1MediaId: "m" })[0][0][0], [null, "m", 0, 240]);
assert.deepEqual(flow.buildClip2({ projectId: PROJECT, captcha: "C", prompt: "P", clip1MediaId: "m", seconds: 8 })[0][0][0], [null, "m", 0, 192]);

// Veo Extend (fZytfe), same shape as AI_Spite's request
const ext = flow.buildExtend({ projectId: PROJECT, captcha: "C", prompt: "P2", sourceMediaId: "copy1", sceneId: "S", model: veo.clip2Model });
assert.deepEqual(ext[0][0][0], [null, "copy1", 169, 192]);
assert.deepEqual(ext[0][0][1], [null, null, [[["P2"]]]]);
assert.equal(ext[0][0][2], "veo_3_1_extension_lite_low_priority");
assert.equal(ext[0][0][5][0], "S");
assert.deepEqual(ext[1][10], ["C", 1]);
assert.deepEqual(ext[2].slice(1), [1, null, ["S", 1]]);
assert.deepEqual(flow.parseExtend([null, 40, [], [["ext-media", PROJECT, "wf-2", "S"]]]), { mediaId: "ext-media", workflowId: "wf-2", creditsLeft: 40 });
assert.deepEqual(flow.parseExtend([null, 40, [], [[["ext-media", PROJECT, "wf-2"]]]]).mediaId, "ext-media");
assert.throws(() => flow.parseExtend([null, 1, [], []]), /Extend/);
assert.deepEqual(flow.buildConcat(["a", "b"], 8), [[["a", null, [], [8]], ["b", null, [], [8]]]]);

// join with a ready scene skips rqZuUc and uses the clip length
const calls = [];
flow.configure({
  mintCaptcha: async () => "C",
  rpc: async (rpcId, payload, opts) => {
    calls.push([rpcId, payload, opts.sourcePath]);
    if (rpcId === "GjQLTd") return [null, [["job-1"]]];
    if (rpcId === "IxdSwd") return [3, "", "", 3, "AAAAIGZ0eXBpc29t".repeat(100)];
    throw new Error(`unexpected ${rpcId}`);
  },
});
const realSetTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn) => realSetTimeout(fn, 0);
await flow.joinClips({ projectId: PROJECT, workflowIds: ["w1", "w2"], fallbackMediaIds: ["m1", "m2"], scene: { sceneId: "S", mediaIds: ["copy1", "ext-media"] }, seconds: 8 });
globalThis.setTimeout = realSetTimeout;
assert.deepEqual(calls.map((c) => c[0]), ["GjQLTd", "IxdSwd"]);
assert.deepEqual(calls[0][1], [[["copy1", null, [], [8]], ["ext-media", null, [], [8]]]]);
assert.equal(calls[0][2], `/project/${PROJECT}/scene/S`);

console.log("models checks passed");

// Payload builders and parsers against the shapes captured in
// "Flow 131169 Full Step.har" (2026-11-13).
import assert from "node:assert/strict";
import * as flow from "../extension/lib/flow-rpc.js";

const PROJECT = "50bb9736-86be-45c1-b4c5-089bf89c8fe8";
const IMAGE = "49929b89-aecd-4659-b714-d049145121e5";
const CLIP1 = "c19ae68c-4b09-4866-a5b5-3eaffb26fc48";
const WF1 = "d354acd6-de65-46ad-a178-7582125a1572";

// project
assert.deepEqual(flow.buildCreateProject("AB-0001-123"), ["projects/*", [null, ["AB-0001-123"]], [null, 22]]);
assert.equal(flow.parseCreateProject(["f1844f5e-023d-43fd-b903-094a97558cfd", ["x"]]), "f1844f5e-023d-43fd-b903-094a97558cfd");

// upload
const upload = flow.buildUpload({ projectId: PROJECT, captcha: "CAP", base64: "AAAA", mimeType: "image/jpeg", fileName: "product.jpg" });
assert.deepEqual(upload[0], [null, 22, null, null, null, PROJECT, null, null, null, null, ["CAP", 1]]);
assert.deepEqual(upload.slice(1, 4), ["AAAA", "image/jpeg", 1]);
assert.equal(upload[8], "product.jpg");
assert.equal(flow.parseUpload([[IMAGE, PROJECT, "52e0a87e"]]), IMAGE);

// clip 1 = MZZa6b abra_r2v_10s with the product image
const c1 = flow.buildClip1({ projectId: PROJECT, captcha: "CAP", prompt: "P1", imageMediaIds: [IMAGE], batchId: "B1" });
assert.deepEqual(c1[0][0][0], [null, null, [[["P1"]]]]);
assert.deepEqual(c1[0][0][1], [[null, IMAGE]]);
assert.equal(c1[0][0][2], "abra_r2v_10s");
assert.equal(c1[0][0][3], 1);
assert.deepEqual(c1[2], ["B1", 2]);

// clip 2 = jIps6 abra_edit continuing clip 1 (frames 0..240)
const c2 = flow.buildClip2({ projectId: PROJECT, captcha: "CAP", prompt: "P2", clip1MediaId: CLIP1, batchId: "B2" });
assert.deepEqual(c2[0][0][0], [null, CLIP1, 0, 240]);
assert.deepEqual(c2[0][0][1], [null, null, [[["P2"]]]]);
assert.equal(c2[0][0][2], "abra_edit");
assert.equal(c2[0][0][3], 1);
assert.equal(c2[1][5], PROJECT);

// submit response (same shape for MZZa6b and jIps6)
const submitted = flow.parseSubmit([null, 67, [[WF1, null, null, ["t", [1, 2], null, null, CLIP1, "B"], PROJECT]], [[CLIP1, PROJECT, WF1, null, null, []]]]);
assert.deepEqual(submitted, { mediaId: CLIP1, workflowId: WF1, creditsLeft: 67 });

// poll
const row = (status) => [null, 1, [[CLIP1, PROJECT, WF1, null, null, [[1, 2], "p", null, null, null, null, [], null, status, 1]]]];
assert.equal(flow.parsePoll(row([6]), CLIP1).done, false);
assert.equal(flow.parsePoll(row([2]), CLIP1).done, false);
assert.equal(flow.parsePoll(row([3]), CLIP1).done, true);
assert.equal(flow.parsePoll([null, null, [[CLIP1, null, null, null, null, [null, null, null, null, null, null, null, null, [4, [null, "Media not found."], ["Media not found."]]]]]], CLIP1).done, false);
assert.throws(() => flow.parsePoll(row([5, [null, "filtered"]]), CLIP1), (error) => error.definitive && /filtered/.test(error.message));

// join: rqZuUc -> media copies in clip order, then GjQLTd with [10]
assert.deepEqual(flow.buildCreateScene(PROJECT, [WF1, "b9f1258a"]), [`projects/${PROJECT}`, [WF1, "b9f1258a"], null, null, 1]);
const scene = flow.parseCreateScene([
  ["c9d6909c-3223-4a6a-9f58-10c9ae0433d5", "Untitled Scene"],
  [
    [["d267b43d", null, null, ["t", [1, 2], null, null, "efcee974-copy-clip1", "e1"], PROJECT], "c9d6909c", [null, [10], [], [10], [1]]],
    [["404ff222", null, null, ["t", [1, 2], null, null, "29332a06-copy-clip2", "f6"], PROJECT], "c9d6909c", [1, [10], [], [10], [1]]],
  ],
]);
assert.deepEqual(scene, { sceneId: "c9d6909c-3223-4a6a-9f58-10c9ae0433d5", mediaIds: ["efcee974-copy-clip1", "29332a06-copy-clip2"] });
assert.deepEqual(flow.buildConcat(scene.mediaIds), [[["efcee974-copy-clip1", null, [], [10]], ["29332a06-copy-clip2", null, [], [10]]]]);
assert.equal(flow.parseConcatStatus([2, "", "", 0]).done, false);
const finished = flow.parseConcatStatus([3, "", "", 3, "AAAAIGZ0eXBpc29t".repeat(100)]);
assert.equal(finished.done, true);
assert.ok(Buffer.from(finished.base64, "base64").subarray(4, 8).toString() === "ftyp");

// end to end through an injected transport: captcha actions per RPC
const calls = [];
flow.configure({
  mintCaptcha: async (action) => { calls.push(`captcha:${action}`); return "CAP"; },
  rpc: async (rpcId) => {
    calls.push(rpcId);
    if (rpcId === "MZZa6b" || rpcId === "jIps6") return [null, 50, [[WF1]], [[CLIP1]]];
    throw new Error(`unexpected ${rpcId}`);
  },
});
await flow.submitClip1({ projectId: PROJECT, prompt: "P1", imageMediaIds: [IMAGE] });
await flow.submitClip2({ projectId: PROJECT, prompt: "P2", clip1MediaId: CLIP1 });
assert.deepEqual(calls, ["captcha:VIDEO_GENERATION", "MZZa6b", "captcha:VIDEO_GENERATION", "jIps6"]);

// ogiZ0b: generate reviewer photo from product image (Photo.har)
const imgPayload = flow.buildGenerateImage({ projectId: PROJECT, captcha: "CAP", prompt: "IMG_PROMPT", referenceMediaId: IMAGE, seed: 42 });
assert.deepEqual(imgPayload[1][0][2], [[IMAGE, null, null, null, 1]]);
assert.equal(imgPayload[1][0][3], 42);
assert.equal(imgPayload[1][0][4], 2);
assert.equal(imgPayload[1][0][5], "BELUGA");
assert.deepEqual(imgPayload[1][0][8], [[["IMG_PROMPT"]]]);
assert.equal(flow.parseGenerateImage([[["gen-img-id", null, "wf"]]]), "gen-img-id");

console.log("flow-rpc checks passed");

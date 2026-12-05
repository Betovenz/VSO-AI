// Flow calls go to the "VSO_ai Flow Bridge" extension (extension/), which runs
// them in the signed-in flow.google.com tab of the user's own Chrome profile.
// The in-page functions (batchexecute RPC, reCAPTCHA) live in
// extension/background.js.

import * as ext from "./ext-link.mjs";

/** Run one Flow RPC in the Flow tab. Throws with Flow's own rejection text. */
export function runRpc(rpcId, payload, { projectId = "", sourcePath = "/", signal, timeoutMs = 120_000 } = {}) {
  return ext.command("flow.rpc", { rpcId, payload, projectId, sourcePath }, { timeoutMs, signal });
}

/** reCAPTCHA Enterprise token for `action`, minted in the Flow tab. */
export async function mintCaptcha(action, projectId = "", signal) {
  const result = await ext.command("flow.captcha", { action, projectId }, { timeoutMs: 90_000, signal });
  if (!result?.token) throw new Error("extension ไม่คืน reCAPTCHA token");
  return result.token;
}

/** Reload the Flow tab (after captcha / unusual-activity rejections). */
export function reloadFlow(projectId = "") {
  return ext.command("flow.reload", { projectId }, { timeoutMs: 90_000 });
}

/** Bring the Flow tab to the front (or open one) so the user can sign in. */
export function openFlow() {
  return ext.command("flow.open", {}, { timeoutMs: 30_000 });
}

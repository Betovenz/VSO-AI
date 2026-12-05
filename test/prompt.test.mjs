import assert from "node:assert/strict";
import { buildScenePrompt, productInfoBlock } from "../extension/lib/prompt.js";
import { DEFAULT_SCENE_PROMPTS } from "../extension/lib/default-prompts.js";

const product = {
  title: "ตุ๊กตาลิงแขนยาว 66 ซม.",
  description_highlights: ["หมวดหมู่: ของเล่น > ตุ๊กตา", "วัสดุ: ผ้าฝ้าย"],
  description: "✨ นุ่มมาก https://shopee.co.th/x #ของขวัญ\nขนาด 66 ซม.",
};

assert.equal(DEFAULT_SCENE_PROMPTS.length, 2);
assert.match(DEFAULT_SCENE_PROMPTS[0], /^1\. STRICT 1:1 PRODUCT SHAPE LOCK/);
assert.match(DEFAULT_SCENE_PROMPTS[1], /WHIP-PAN BRIDGE IN/);
assert.ok(!DEFAULT_SCENE_PROMPTS[0].startsWith("[TASK"), "the [TASK] title line is not sent, same as Flow's UI");

const block = productInfoBlock(product);
assert.match(block, /Product: ตุ๊กตาลิงแขนยาว 66 ซม\./);
assert.ok(block.includes("- Highlights: หมวดหมู่: ของเล่น > ตุ๊กตา | วัสดุ: ผ้าฝ้าย"));
assert.doesNotMatch(block, /https?:\/\//);
assert.doesNotMatch(block, /#ของขวัญ/);

const appended = buildScenePrompt("BASE", product);
assert.ok(appended.startsWith("BASE\n\nPRODUCT INFO"));
assert.equal(buildScenePrompt("BASE", product, { appendProductInfo: false }), "BASE");
const placed = buildScenePrompt("A\n{{product}}\nB", product, { appendProductInfo: false });
assert.match(placed, /^A\nPRODUCT INFO[\s\S]*\nB$/);

console.log("prompt checks passed");

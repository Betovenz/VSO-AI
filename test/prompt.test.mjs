import assert from "node:assert/strict";
import { buildScenePrompt, buildSpitePrompt, productInfoBlock } from "../extension/lib/prompt.js";
import { DEFAULT_SCENE_PROMPTS } from "../extension/lib/default-prompts.js";
import { DIRECTION_FIELDS, directionOptions, styleLabel } from "../extension/lib/catalog.js";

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

// AI_Spite catalog & buildSpitePrompt checks
assert.equal(DIRECTION_FIELDS.length, 6);
assert.equal(directionOptions("videoStyle")[0][0], "");
assert.equal(directionOptions("videoStyle").at(-1)[0], "__custom__");
assert.equal(styleLabel("character", "custom:สาวเหนือยิ้มหวาน"), "สาวเหนือยิ้มหวาน");

const spiteWithText = buildSpitePrompt({
  product,
  direction: {
    videoStyle: "review",
    character: "custom:สาวเหนือยิ้มหวาน",
    background: "living-room",
    speakingStyle: "Enthusiastic",
    voiceType: "female-young",
    speechContentStyle: "promo-explain",
  },
  videoSeconds: 8,
  textMode: "withText",
  extraPrompt: "เน้นความนุ่ม",
});
assert.match(spiteWithText.imagePrompt, /PRODUCT FIDELITY — STRICT/);
assert.match(spiteWithText.imagePrompt, /Thai advertising headline/);
assert.match(spiteWithText.imagePrompt, /สาวเหนือยิ้มหวาน/);
assert.match(spiteWithText.videoPrompt, /สไตล์คลิป: ถือสินค้า/);
assert.match(spiteWithText.videoPrompt, /ฉากหลัง: ห้องนั่งเล่นสบายๆ แสงธรรมชาติ/);
assert.match(spiteWithText.videoPrompt, /ความยาว 8 วินาที/);
assert.match(spiteWithText.videoPrompt, /บทพูดภาษาไทย 20-28 คำ/);
assert.match(spiteWithText.videoPrompt, /เพิ่มเติมจากผู้ใช้: เน้นความนุ่ม/);
assert.match(spiteWithText.videoPromptPart2, /Part 2 — ต่อเนื่องจากคลิปแรก/);
assert.match(spiteWithText.videoPromptPart2, /ห้ามพูดซ้ำคลิปแรก/);
assert.equal(spiteWithText.silent, false);

const spiteSilentNoText = buildSpitePrompt({
  product,
  direction: { videoStyle: "silent-product" },
  videoSeconds: 10,
  textMode: "noText",
});
assert.equal(spiteSilentNoText.silent, true);
assert.match(spiteSilentNoText.imagePrompt, /NO AD OVERLAY/);
assert.match(spiteSilentNoText.videoPrompt, /ไม่มีบทพูดและไม่มีเสียงคนพูดในคลิป/);
assert.match(spiteSilentNoText.videoPrompt, /ห้ามเพิ่ม caption/);

console.log("prompt checks passed");

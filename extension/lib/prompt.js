// Turns a scene prompt template + Shopee product into the text sent to Flow.
//
// The guide had the model read a Shopee SCREENSHOT for the product's category
// and text. ShopFlowV1 sends the product image instead, and puts the product
// details into the prompt here. A template may place the block itself with
// {{product}}; otherwise it is appended at the end (when enabled in Settings).
// Also includes AI_Spite's structured creative-direction & textMode prompt builder.

import {
  DEFAULT_TEXT_MODE,
  DIRECTION_FIELDS,
  styleLabel,
  isCustomValue,
} from "./catalog.js";

export const PRODUCT_PLACEHOLDER = "{{product}}";
const DESCRIPTION_LIMIT = 900;

function cleanDescription(text) {
  return String(text || "")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/#[^\s#]+/g, "")
    .split(/\r?\n/)
    .map((line) => line.replace(/^[\s☆✨🌼💕📣👉•\-*]+/u, "").trim())
    .filter((line) => line.length >= 3)
    .join("\n")
    .slice(0, DESCRIPTION_LIMIT)
    .trim();
}

export function productInfoBlock(product = {}) {
  const lines = [
    "PRODUCT INFO (from the product listing — use it to identify the product category, its real function and key selling points; NEVER speak or show any brand, shop or platform name):",
    `- Product: ${String(product.title || "").trim()}`,
  ];
  if (product.description_highlights?.length) lines.push(`- Highlights: ${product.description_highlights.join(" | ")}`);
  const description = cleanDescription(product.description);
  if (description) lines.push(`- Description:\n${description}`);
  lines.push("The attached image(s) are the real product photos — the product in the video must match them exactly.");
  return lines.join("\n");
}

export function buildScenePrompt(template, product, { appendProductInfo = true } = {}) {
  let text = String(template || "").trim();
  if (product && text.includes("{{ชื่อสินค้า}}")) {
    text = text.split("{{ชื่อสินค้า}}").join(String(product.name || product.title || "").trim());
  }
  if (text.includes(PRODUCT_PLACEHOLDER)) return text.split(PRODUCT_PLACEHOLDER).join(productInfoBlock(product));
  if (!appendProductInfo || !product) return text;
  return `${text}\n\n${productInfoBlock(product)}`;
}

// ---------------------------------------------------------------------------
// AI_Spite prompt builder (imagePrompt + videoPrompt + Part 2 continuation)
// ---------------------------------------------------------------------------

export const TIME_VARIATIONS = [
  "บรรยากาศตอนเช้าสดใส", "แสงกลางวันสว่างไสว", "บรรยากาศตอนบ่ายสบายๆ", "แสงเย็นอบอุ่น",
  "บรรยากาศตอนค่ำโรแมนติก", "แสงธรรมชาตินุ่มนวล", "บรรยากาศสดใส", "แสง soft light",
  "บรรยากาศตอนเช้ามื้อ", "แสงทอง golden hour",
];

export const MOOD_VARIATIONS = [
  "บรรยากาศสดใสร่าเริง", "อารมณ์ผ่อนคลาย", "บรรยากาศกระตือรือร้น", "อารมณ์อบอุ่นเป็นกันเอง",
  "บรรยากาศมีชีวิตชีวา", "อารมณ์สงบเยือกเย็น", "บรรยากาศมั่นใจ", "อารมณ์สนุกสนาน",
  "บรรยากาศเป็นมิตร", "อารมณ์น่าตื่นเต้น",
];

export const CAMERA_VARIATIONS = [
  "มุมกล้องใกล้ชิด", "มุมกล้องกว้าง", "มุมกล้องสูง", "มุมกล้องเตี้ย",
  "มุมกล้องปกติระดับสายตา", "โฟกัสที่สินค้าชัดเจน", "พื้นหลังเบลอสวย", "องค์ประกอบสมดุล",
];

export const DIRECTION_PROMPT_LABELS = {
  videoStyle: "สไตล์คลิป",
  character: "ตัวละคร",
  background: "ฉากหลัง",
  speakingStyle: "โทนการพูด",
  voiceType: "ลักษณะเสียง",
  speechContentStyle: "สไตล์บทพูด",
};

export const SILENT_STYLES = new Set(["silent-product"]);

export const SAFETY_RULES = [
  "ตัวละครต้องเป็นผู้ใหญ่ (อายุ 18 ปีขึ้นไป) เท่านั้น — ห้ามมีเด็ก ทารก หรือผู้เยาว์ในภาพและวิดีโอเด็ดขาด",
  "ห้ามอ้างสรรพคุณทางการแพทย์ หรือการันตีผลลัพธ์",
  "ห้ามสร้างราคา ส่วนลด หรือโปรโมชันที่ไม่มีจริง และห้ามพูดตัวเลขราคา",
  "ห้ามอ้างข้อมูลที่ยืนยันไม่ได้ (อันดับ 1, ขายดีที่สุด, ของแท้ 100%, ส่งฟรี)",
  "ห้ามใส่โลโก้ ข้อความ หรือลายน้ำของแพลตฟอร์มอื่นในภาพ",
];

const clean = (s) => (s || "").toString().replace(/\s+/g, " ").trim();
const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];

function directionText(field, raw) {
  const v = clean(raw);
  if (!v) return "";
  if (field === "videoStyle" && v === "default") return "";
  return styleLabel(field, v);
}

function productBlock(product) {
  const lines = [];
  const name = clean(product?.name || product?.title);
  if (name) lines.push(`ชื่อสินค้า: ${name}`);
  const brand = clean(product?.brand);
  if (brand) lines.push(`แบรนด์: ${brand}`);
  const category = clean(product?.category);
  if (category) lines.push(`หมวดสินค้า: ${category}`);

  const rawPoints = product?.sellingPoints?.length
    ? product.sellingPoints
    : product?.description_highlights?.length
      ? product.description_highlights
      : cleanDescription(product?.description).split(/\r?\n/);

  const points = rawPoints.map(clean).filter(Boolean).slice(0, 5);
  if (points.length) lines.push(`จุดขาย: ${points.join(" / ")}`);

  const variations = (product?.variations || []).map(clean).filter(Boolean).slice(0, 6);
  if (variations.length) lines.push(`ตัวเลือกสินค้า: ${variations.join(", ")}`);
  return lines;
}

/**
 * Build the AI_Spite-style imagePrompt + videoPrompt (and Part 2 continuation)
 * for one job.
 */
export function buildSpitePrompt(input = {}) {
  const product = input.product || {};
  const direction = input.direction || {};
  const seconds = Math.max(4, Number(input.videoSeconds) || (input.videoModel === "abra_r2v_10s" ? 10 : 8));
  const style = clean(direction.videoStyle);
  const silent = SILENT_STYLES.has(style);
  const textMode = input.textMode === "noText" ? "noText" : DEFAULT_TEXT_MODE;

  const picks = [];
  for (const [field] of DIRECTION_FIELDS) {
    if (silent) {
      if (field === "speakingStyle" || field === "speechContentStyle") continue;
      if (field === "voiceType" && !isCustomValue(clean(direction.voiceType))) continue;
    }
    const text = directionText(field, direction[field]);
    if (text) picks.push(`${DIRECTION_PROMPT_LABELS[field]}: ${text}`);
  }

  const facts = productBlock(product);
  const extra = clean(input.extraPrompt);

  // ---- image prompt: reviewer + product storyboard frame ----
  const characterText = directionText("character", direction.character) || "The person";
  const backgroundText = directionText("background", direction.background)
    || `${pickRandom(TIME_VARIATIONS)}, ${pickRandom(MOOD_VARIATIONS)}`;

  const imageParts = [
    `Realistic photo, UGC style, natural lighting. ${characterText} is featured in a completely `
      + "randomized, high-quality lifestyle environment suitable for the reference product's usage. "
      + "The background context should be dynamic and varied, not fixed to any specific room type "
      + "like a kitchen, and determined solely by the nature of the product itself. The background "
      + "is blurred to keep focus on the subject. The character is positioned slightly lower in the "
      + "frame to leave empty space at the top for the text header. The character is holding or "
      + "presenting the reference product in an engaging, enthusiastic manner suitable to the "
      + "product's size and weight.",
    "",
    "PRODUCT FIDELITY — STRICT: Reproduce the reference product EXACTLY as shown in the reference "
      + "image. Keep the packaging shape, colours, logo, brand name and EVERY piece of text/label on "
      + "the product 100% identical to the reference. Do NOT recolor the product or shift its colour "
      + "temperature — never add a gold, amber, or warm tint; the product's own colour must match the "
      + "reference exactly. Do NOT redraw, restyle, translate, rephrase, blur or invent any text on the "
      + "product — all characters (including Thai text) must stay sharp, legible and pixel-faithful to "
      + "the original. Do not alter the product label layout or branding in any way.",
    "",
    "High quality, 4k, sharp focus on the product.",
    "",
    `Background style hint: ${backgroundText} — ${pickRandom(CAMERA_VARIATIONS)}.`,
  ];
  if (textMode === "withText") {
    imageParts.push(
      "",
      "Add a professional graphic design text overlay positioned strictly at the top center of the frame (Header/Banner style).",
      "Compose a short, punchy Thai advertising headline (large, bold, max ~8 words) from supplied facts only. Write real ad copy, not a plain repeat of the product name.",
      "Below it, add one smaller supporting subtitle. Do not invent features, claims, prices, or discounts.",
      "The typography and color palette must match the product packaging. Keep it at the very top, clear of the character's face.",
      "⚠️ CRITICAL: Render only the finished Thai headline and subtitle. Do not include prefix labels, codes, brackets, template markers, captions, watermarks, or unrelated logos.",
    );
  } else {
    imageParts.push(
      "",
      "NO AD OVERLAY: Do not add any headline, subtitle, caption, price tag, promotional badge, watermark, or extra logo anywhere in the image. Text already printed on the physical reference product must remain unchanged and legible.",
    );
  }
  if (facts.length) imageParts.push("", `Product details: ${facts.join(" / ")}`);
  if (extra) imageParts.push("", `Additional instruction from operator: ${extra}`);

  const imagePrompt = imageParts.join("\n");

  // ---- video prompt: how that frame moves, plus the speech spec ----
  const videoParts = [
    `คลิปวิดีโอแนวตั้ง 9:16 ความยาว ${seconds} วินาที สำหรับโปรโมทสินค้าบน TikTok/Shopee`,
    "กล้องเคลื่อนนุ่มนวลต่อเนื่องไม่กระตุก โฟกัสที่สินค้าเป็นหลัก ไม่ตัดสลับฉากหลายครั้ง",
    "สินค้าต้องคงรูปเดิมตลอดคลิป — ห้ามให้สินค้าบิดเบี้ยว ละลาย หรือเปลี่ยนรูปทรง",
    textMode === "withText"
      ? "ถ้าในภาพมีข้อความปรากฏอยู่ (เช่น หัวข้อโปรโมชั่นหรือป้ายราคา) ข้อความนั้นต้องอยู่นิ่ง ชัดเจน อ่านออก "
        + "และคงอยู่ตลอดทั้งคลิปจนจบวิดีโอ ห้ามข้อความเลือนหาย บิดเบี้ยว หรือหายไปกลางคลิปเด็ดขาด"
      : "ห้ามเพิ่ม caption หัวข้อโฆษณา ป้ายราคา คำ ตัวเลข หรือลายน้ำใดๆ บนจอ "
        + "ยกเว้นข้อความและโลโก้ที่พิมพ์อยู่บนบรรจุภัณฑ์สินค้าต้นฉบับ ซึ่งต้องคงเดิมและอ่านได้",
    ...facts,
    ...picks,
  ];

  if (silent) {
    videoParts.push("ไม่มีบทพูดและไม่มีเสียงคนพูดในคลิป — เล่าเรื่องด้วยภาพและการเคลื่อนไหวเท่านั้น");
  } else {
    const lo = Math.round(seconds * 2.5);
    const hi = Math.round(seconds * 3.5);
    videoParts.push(
      `บทพูดภาษาไทย ${lo}-${hi} คำ พูดจบพอดีใน ${seconds} วินาที`,
      "ต้องเอ่ยชื่อสินค้าอย่างน้อย 1 ครั้ง",
      "พูดเหมือนคนจริงที่ใช้สินค้าแล้วอยากบอกต่อ ไม่ใช่พรีเซนเตอร์อ่านสคริปต์ — ใช้ภาษาพูดจริงของคนไทย",
      "เน้นความรู้สึก 1 อย่างที่ใช้แล้วรู้สึกได้ ไม่ต้องไล่ลิสต์คุณสมบัติ",
      "ปิดท้ายให้คนดูอยากซื้อ พูดมั่นใจมีพลัง ห้ามจบเบาๆ แบบ \"ลองดูนะ\"",
      "ห้ามพูดตัวเลขราคาหรือส่วนลด",
    );
  }
  if (extra) videoParts.push(`เพิ่มเติมจากผู้ใช้: ${extra}`);
  videoParts.push(`ข้อห้าม: ${SAFETY_RULES.join(" | ")}`);

  const videoPrompt = videoParts.filter(Boolean).join("\n");

  // ---- Part 2 (Scene 2): distinct continuation — usage, result, CTA, NO repeating Scene 1 ----
  const videoPartsPart2 = [
    `คลิปวิดีโอแนวตั้ง 9:16 ความยาว ${seconds} วินาที (Part 2 — ต่อเนื่องจากคลิปแรก)`,
    "กล้องเคลื่อนนุ่มนวลต่อเนื่องไม่กระตุก โฟกัสที่การใช้งานจริงและผลลัพธ์ของสินค้า เปลี่ยนมุมกล้อง/ท่าทางให้ต่างจากคลิปแรก",
    "สินค้า ตัวละคร ฉาก แสง และโทนเสียงต้องคงเดิมต่อเนื่องจากคลิปแรก 100% — ห้ามให้สินค้าบิดเบี้ยว ละลาย หรือเปลี่ยนรูปทรง",
    textMode === "withText"
      ? "ถ้าในภาพมีข้อความปรากฏอยู่ ข้อความนั้นต้องอยู่นิ่ง ชัดเจน อ่านออก และคงอยู่ตลอดทั้งคลิปจนจบวิดีโอ"
      : "ห้ามเพิ่ม caption หัวข้อโฆษณา ป้ายราคา คำ ตัวเลข หรือลายน้ำใดๆ บนจอ "
        + "ยกเว้นข้อความและโลโก้ที่พิมพ์อยู่บนบรรจุภัณฑ์สินค้าต้นฉบับ ซึ่งต้องคงเดิมและอ่านได้",
    ...facts,
    ...picks,
  ];
  if (silent) {
    videoPartsPart2.push(
      "ไม่มีบทพูดและไม่มีเสียงคนพูดในคลิป — แสดงการใช้งานจริง ผลลัพธ์ที่เห็นได้ชัด และท่าทางปิดท้ายชวนสนใจด้วยภาพล้วนๆ",
    );
  } else {
    const lo = Math.round(seconds * 2.5);
    const hi = Math.round(seconds * 3.5);
    videoPartsPart2.push(
      `บทพูดภาษาไทย ${lo}-${hi} คำ พูดจบพอดีใน ${seconds} วินาที`,
      "คำสั่งสำคัญ (ห้ามพูดซ้ำคลิปแรก): ห้ามพูดเกริ่นนำ ห้ามเล่าปัญหาเดิม และห้ามแนะนำตัวสินค้าซ้ำเหมือนเพิ่งเริ่มคลิปเด็ดขาด",
      "เริ่มพูดต่อทันทีที่ 'ความรู้สึกหลังใช้งานจริงและผลลัพธ์ที่ได้' เหมือนกำลังเล่าต่อเนื่องจากประโยคก่อนหน้า",
      "ปิดท้ายด้วย Call-to-Action ชวนกดสั่งซื้อหรือดูรายละเอียดเพิ่มเติมอย่างมั่นใจ มีพลัง และเป็นธรรมชาติ",
      "พูดเหมือนคนจริงที่ใช้แล้วชอบ ไม่ใช่พรีเซนเตอร์อ่านสคริปต์ — ใช้ภาษาพูดจริงของคนไทย",
      "ห้ามพูดตัวเลขราคาหรือส่วนลด",
    );
  }
  if (extra) videoPartsPart2.push(`เพิ่มเติมจากผู้ใช้: ${extra}`);
  videoPartsPart2.push(`ข้อห้าม: ${SAFETY_RULES.join(" | ")}`);
  const videoPromptPart2 = videoPartsPart2.filter(Boolean).join("\n");

  return {
    imagePrompt,
    videoPrompt,
    videoPromptPart2,
    seconds,
    silent,
    textMode,
  };
}

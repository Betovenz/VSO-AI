// Turns a scene prompt template + Shopee product into the text sent to Flow.
//
// The guide had the model read a Shopee SCREENSHOT for the product's category
// and text. ShopFlowV1 sends the product image instead, and puts the product
// details into the prompt here. A template may place the block itself with
// {{product}}; otherwise it is appended at the end (when enabled in Settings).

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
  const text = String(template || "").trim();
  if (text.includes(PRODUCT_PLACEHOLDER)) return text.split(PRODUCT_PLACEHOLDER).join(productInfoBlock(product));
  if (!appendProductInfo || !product) return text;
  return `${text}\n\n${productInfoBlock(product)}`;
}

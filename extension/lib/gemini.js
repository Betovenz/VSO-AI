// Generate Thai Facebook Reel captions with Google Gemini, OpenAI or OpenRouter,
// with a clean template fallback when no API key is configured or the AI fails.

export const MAX_CAPTION_LENGTH = 2500;

export function clampCaption(text, link = "", maxLen = MAX_CAPTION_LENGTH) {
  const clean = String(text || "").trim();
  if (clean.length <= maxLen) return clean;
  const suffix = link && clean.includes(link) ? "" : (link ? `\n👉 สั่งเลย: ${link}` : "");
  const budget = Math.max(0, maxLen - suffix.length);
  if (!suffix && link && clean.includes(link)) {
    const idx = clean.indexOf(link);
    const linkLineStart = clean.lastIndexOf("\n", idx);
    const line = linkLineStart >= 0 ? clean.slice(linkLineStart) : `\n👉 สั่งเลย: ${link}`;
    if (line.length < maxLen) {
      const head = clean.slice(0, linkLineStart >= 0 ? linkLineStart : idx).slice(0, maxLen - line.length).trimEnd();
      return `${head}${line}`.slice(0, maxLen).trim();
    }
  }
  return `${clean.slice(0, budget).trimEnd()}${suffix}`.slice(0, maxLen).trim();
}

export function buildFallbackCaption(product = {}, url = "") {
  const link = url || product.input_url || product.canonical_url || "";
  const title = String(product.title || "สินค้าแนะนำ").trim();
  const price = Number(product.price || 0);
  const orig = Number(product.price_before_discount || 0);
  const rating = Number(product.rating_star || 0);
  const ratingCount = Number(product.rating_count || 0);
  const sold = Number(product.sold || 0);
  const highlights = (product.description_highlights || []).slice(0, 3);

  const lines = [];
  lines.push(`🔥 ${title}${price > 0 ? ` เริ่ม ฿${price.toLocaleString("en-US")}` : ""}`);
  if (link) lines.push(`👉 สั่งเลย: ${link}`);
  for (const h of highlights) lines.push(`✅ ${h}`);
  if (rating > 0 || sold > 0) {
    const parts = [];
    if (rating > 0) parts.push(`รีวิว ⭐ ${rating}${ratingCount > 0 ? ` จาก ${ratingCount} รีวิว` : ""}`);
    if (sold > 0) parts.push(`ขายแล้ว ${sold.toLocaleString("en-US")} ชิ้น`);
    lines.push(`✅ ${parts.join(" | ")}`);
  }
  if (price > 0) {
    const origText = orig > price ? ` (จาก ฿${orig.toLocaleString("en-US")})` : "";
    lines.push(`💰 ราคาลดพิเศษ ฿${price.toLocaleString("en-US")}${origText}`);
  }
  lines.push("🚚 พร้อมส่ง | 💵 เก็บเงินปลายทางได้");
  lines.push("#ของดีบอกต่อ #รีวิวสินค้า #ShopeeTH");
  return clampCaption(lines.join("\n"), link);
}

/** Caption providers. OpenAI and OpenRouter share the chat-completions format. */
export const CAPTION_PROVIDERS = {
  gemini: { label: "Google Gemini", defaultModel: "gemini-3.5-flash-lite" },
  openai: { label: "OpenAI", defaultModel: "gpt-4o-mini" },
  openrouter: { label: "OpenRouter", defaultModel: "google/gemini-3.5-flash-lite" },
};

/** The provider, key and model to use, from the saved settings. */
export function captionAiOptions(settings = {}) {
  const provider = CAPTION_PROVIDERS[settings.captionProvider] ? settings.captionProvider : "gemini";
  const key = { gemini: settings.geminiApiKey, openai: settings.openaiApiKey, openrouter: settings.openrouterApiKey }[provider];
  const model = { gemini: settings.geminiModel, openai: settings.openaiModel, openrouter: settings.openrouterModel }[provider];
  return { provider, apiKey: key || "", model: model || CAPTION_PROVIDERS[provider].defaultModel };
}

async function readJson(resp, name) {
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const message = data?.error?.message || data?.message || `${name} API HTTP ${resp.status}`;
    throw new Error(`${name}: ${message}`);
  }
  return data;
}

export const GEMINI_FALLBACK_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.5-flash-lite",
  "gemini-3.5-flash-lite",
  "gemini-2.5-pro",
];

function isFatalKeyError(status, message) {
  return (status === 400 || status === 401 || status === 403) && /api.?key|permission|invalid.*key|unauthorized/i.test(message);
}

async function askGeminiOnce({ apiKey, model, prompt, signal }) {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const resp = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal,
    body: JSON.stringify({
      contents: [{ role: "user", parts: [{ text: prompt }] }],
      generationConfig: { temperature: 0.7, maxOutputTokens: 4096 },
    }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok) {
    const message = data?.error?.message || data?.message || `Gemini API HTTP ${resp.status}`;
    const err = new Error(`Gemini (${model}): ${message}`);
    err.fatal = isFatalKeyError(resp.status, message);
    throw err;
  }
  const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p?.text || "").join("").trim();
  if (!text) throw new Error(`Gemini (${model}) ไม่ได้ส่งข้อความแคปชั่นกลับมา`);
  return text;
}

async function askGemini({ apiKey, model, prompt, signal }) {
  const candidates = [model, ...GEMINI_FALLBACK_MODELS.filter((m) => m !== model)];
  let firstError = null;
  for (const m of candidates) {
    try {
      const text = await askGeminiOnce({ apiKey, model: m, prompt, signal });
      return { text, model: m };
    } catch (err) {
      if (signal?.aborted || err?.fatal) throw err;
      if (!firstError) firstError = err;
    }
  }
  throw firstError || new Error("Gemini: ทุกโมเดลไม่พร้อมใช้งาน");
}

async function askChatCompletions({ provider, apiKey, model, prompt, signal }) {
  const isOpenAI = provider === "openai";
  const endpoint = isOpenAI ? "https://api.openai.com/v1/chat/completions" : "https://openrouter.ai/api/v1/chat/completions";
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };
  if (!isOpenAI) headers["X-Title"] = "ShopFlowV1";
  const body = { model, messages: [{ role: "user", content: prompt }] };
  // OpenAI reasoning models reject `temperature` / `max_tokens`; this pair works on all of its chat models.
  if (isOpenAI) body.max_completion_tokens = 2000;
  else Object.assign(body, { temperature: 0.7, max_tokens: 2048 });
  const data = await readJson(await fetch(endpoint, { method: "POST", headers, signal, body: JSON.stringify(body) }), CAPTION_PROVIDERS[provider].label);
  const content = data?.choices?.[0]?.message?.content;
  return Array.isArray(content) ? content.map((c) => c?.text || "").join("") : String(content || "");
}

export async function generateCaption({ provider = "gemini", apiKey, model, promptTemplate, product = {}, url = "", signal } = {}) {
  const link = url || product.input_url || product.canonical_url || "";
  const key = String(apiKey || "").trim();
  if (!key) {
    return { caption: buildFallbackCaption(product, link), source: "fallback" };
  }
  const name = CAPTION_PROVIDERS[provider] ? provider : "gemini";
  const useModel = String(model || "").trim() || CAPTION_PROVIDERS[name].defaultModel;

  const example = String(promptTemplate || "").replaceAll("{{URL}}", link).trim();
  const productFacts = {
    title: product.title || "",
    url: link,
    price: Number(product.price || 0),
    original_price: Number(product.price_before_discount || 0),
    rating_star: Number(product.rating_star || 0),
    rating_count: Number(product.rating_count || 0),
    sold: Number(product.sold || 0),
    shop_name: product.shop_name || "",
    highlights: (product.description_highlights || []).slice(0, 6),
    description: String(product.description || "").replace(/\s+/g, " ").slice(0, 800),
  };

  const instructions = [
    "สร้างแคปชั่นโพสต์ Facebook Reel ภาษาไทยสำหรับขายสินค้า Shopee โดยเลียนแบบโครงสร้าง การจัดวางบรรทัด อีโมจิ และน้ำเสียงจาก 'ตัวอย่างแคปชั่น' ด้านล่างนี้ให้ใกล้เคียงที่สุด",
    "กฎสำคัญ:",
    "- ใช้เฉพาะข้อมูลจริงจาก 'ข้อมูลสินค้า' เท่านั้น ห้ามแต่งตัวเลข ราคา รีวิว ยอดขาย หรือสเปคที่ไม่มีในข้อมูลขึ้นมาเองเด็ดขาด",
    "- หากไม่มีข้อมูลราคา (price = 0), ราคาเดิม (original_price <= price), รีวิว (rating_star = 0) หรือยอดขาย (sold = 0) ให้ข้ามส่วน/บรรทัดนั้นไป",
    `- ใช้ลิงก์สั่งซื้อเป็น ${link} เท่านั้น (ห้ามใช้ลิงก์จากในตัวอย่าง)`,
    `- ความยาวแคปชั่นทั้งหมดรวมลิงก์และแฮชแท็กต้องไม่เกิน ${MAX_CAPTION_LENGTH.toLocaleString("en-US")} อักขระ (แนะนำให้กระชับราว 500–1,500 อักขระ เพื่อไม่ให้เกินขีดจำกัดของ Facebook Reels)`,
    "- ตอบกลับเฉพาะข้อความแคปชั่นสำเร็จรูปเท่านั้น ไม่ต้องมีคำอธิบายหรือเครื่องหมายคำพูดครอบ",
    "",
    "ตัวอย่างแคปชั่น:",
    example,
  ].join("\n");
  const prompt = `${instructions}\n\nข้อมูลสินค้า:\n${JSON.stringify(productFacts, null, 2)}`;

  let text = "";
  let usedModel = useModel;
  if (name === "gemini") {
    const res = await askGemini({ apiKey: key, model: useModel, prompt, signal });
    text = res.text;
    usedModel = res.model;
  } else {
    text = await askChatCompletions({ provider: name, apiKey: key, model: useModel, prompt, signal });
  }
  text = text.trim();
  if (!text) throw new Error(`${CAPTION_PROVIDERS[name].label} ไม่ได้ส่งข้อความแคปชั่นกลับมา`);

  if (link && !text.includes(link)) {
    text = `${text}\n👉 สั่งเลย: ${link}`;
  }
  return { caption: clampCaption(text, link), source: name, model: usedModel };
}

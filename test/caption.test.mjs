// AI caption providers: Gemini, OpenAI and OpenRouter, with fetch faked.
import assert from "node:assert/strict";
import { generateCaption, captionAiOptions, CAPTION_PROVIDERS } from "../extension/lib/gemini.js";

const calls = [];
let reply = null; // { status, body }
globalThis.fetch = async (url, init) => {
  calls.push({ url, init, body: JSON.parse(init.body) });
  return { ok: reply.status < 400, status: reply.status, json: async () => reply.body };
};
const product = { title: "พัดลม USB", price: 199 };
const url = "https://shopee.co.th/x";

// --- settings -> options
assert.deepEqual(captionAiOptions({}), { provider: "gemini", apiKey: "", model: CAPTION_PROVIDERS.gemini.defaultModel });
assert.deepEqual(
  captionAiOptions({ captionProvider: "openai", openaiApiKey: "sk-1", openaiModel: "" }),
  { provider: "openai", apiKey: "sk-1", model: CAPTION_PROVIDERS.openai.defaultModel },
);
assert.deepEqual(
  captionAiOptions({ captionProvider: "openrouter", openrouterApiKey: "sk-or", openrouterModel: "x/y", geminiApiKey: "g" }),
  { provider: "openrouter", apiKey: "sk-or", model: "x/y" },
);
assert.equal(captionAiOptions({ captionProvider: "nope", geminiApiKey: "g" }).provider, "gemini");

// --- no key: template fallback, no request
let out = await generateCaption({ provider: "openai", apiKey: " ", product, url });
assert.equal(out.source, "fallback");
assert.equal(calls.length, 0);

// --- OpenAI
reply = { status: 200, body: { choices: [{ message: { content: "  แคปชั่น OpenAI  " } }] } };
out = await generateCaption({ provider: "openai", apiKey: "sk-1", model: "gpt-4o-mini", promptTemplate: "เขียนแคปชั่น {{URL}}", product, url });
let call = calls.pop();
assert.equal(call.url, "https://api.openai.com/v1/chat/completions");
assert.equal(call.init.headers.Authorization, "Bearer sk-1");
assert.equal(call.body.model, "gpt-4o-mini");
assert.equal(call.body.temperature, undefined, "OpenAI reasoning models reject temperature");
assert.ok(call.body.max_completion_tokens > 0);
assert.match(call.body.messages[0].content, /เขียนแคปชั่น https:\/\/shopee\.co\.th\/x/);
assert.equal(out.source, "openai");
assert.equal(out.caption, `แคปชั่น OpenAI\n👉 สั่งเลย: ${url}`);

// --- OpenRouter
reply = { status: 200, body: { choices: [{ message: { content: `ข้อความ ${url}` } }] } };
out = await generateCaption({ provider: "openrouter", apiKey: "sk-or", model: "google/gemini-2.5-flash", product, url });
call = calls.pop();
assert.equal(call.url, "https://openrouter.ai/api/v1/chat/completions");
assert.equal(call.init.headers.Authorization, "Bearer sk-or");
assert.equal(call.init.headers["X-Title"], "ShopFlowV1");
assert.equal(call.body.model, "google/gemini-2.5-flash");
assert.equal(out.source, "openrouter");
assert.equal(out.caption, `ข้อความ ${url}`, "link already present is not added twice");

// --- Gemini still works
reply = { status: 200, body: { candidates: [{ content: { parts: [{ text: "แคป" }, { text: "ชั่น" }] } }] } };
out = await generateCaption({ provider: "gemini", apiKey: "g-key", model: "gemini-2.5-flash", product });
call = calls.pop();
assert.match(call.url, /generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-2\.5-flash:generateContent\?key=g-key$/);
assert.equal(out.caption, "แคปชั่น");
assert.equal(out.source, "gemini");

// --- errors carry the provider name and its message
reply = { status: 401, body: { error: { message: "Incorrect API key" } } };
await assert.rejects(generateCaption({ provider: "openai", apiKey: "bad", product }), /OpenAI: Incorrect API key/);
reply = { status: 200, body: { choices: [{ message: { content: "" } }] } };
await assert.rejects(generateCaption({ provider: "openrouter", apiKey: "k", product }), /OpenRouter ไม่ได้ส่งข้อความ/);

// --- Gemini fallback to next model on 429/503
let attempt = 0;
globalThis.fetch = async (reqUrl, init) => {
  calls.push({ url: reqUrl, init, body: JSON.parse(init.body) });
  attempt += 1;
  if (attempt === 1) {
    return { ok: false, status: 429, json: async () => ({ error: { message: "Quota exceeded" } }) };
  }
  return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: `สำรอง ${url}` }] } }] }) };
};
out = await generateCaption({ provider: "gemini", apiKey: "g-key", model: "gemini-2.5-flash", product, url });
assert.equal(out.model, "gemini-2.5-flash-lite");
assert.equal(out.caption, `สำรอง ${url}`);

// --- overlong AI caption is clamped to <= 2500 chars while keeping link
globalThis.fetch = async (reqUrl, init) => {
  calls.push({ url: reqUrl, init, body: JSON.parse(init.body) });
  return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "ก".repeat(2600) } }] }) };
};
out = await generateCaption({ provider: "openai", apiKey: "sk-1", product, url });
assert.ok(out.caption.length <= 2500, `expected <= 2500, got ${out.caption.length}`);
assert.ok(out.caption.includes(url), "Shopee link must be preserved when clamped");

console.log("caption checks passed");

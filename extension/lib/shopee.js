// Shopee product details — a direct JavaScript port of Ref_Dou
// (C:\Users\Betovenz\.gemini\antigravity\scratch\douyin-bilibili-hub\services\shopee_service.py):
//   extract_shopee_url_from_text, parse_shop_and_item_id, _extract_meta,
//   _clean_shopee_title, fetch_via_shopee_get_pc, fetch_shopee_product_info.
// Same steps, headers, user agents and return fields. Left out on purpose, as
// agreed: the Shopee cookie / "channels" (ShopFlowV1 uses no Shopee cookie) and the
// Thai->Chinese keyword building (ShopFlowV1 does not translate or search videos).
//
// ShopFlowV1 additions:
//   * splitShopeeLinks(): splits a pasted block into one queue job per link.
//   * fetchViaPageData(): runs BEFORE Ref_Dou's get_pc step and reads the data
//     the product page embeds (method from omkarcloud/shopee-scraper). It gives
//     every gallery image, so the result also has `images` (Ref_Dou had only
//     `image`). If it fails, Ref_Dou's steps run unchanged.

// Inside the extension every Shopee request is sent WITHOUT cookies: ShopFlowV1
// never uses the user's Shopee session.
let fetchImpl = (url, opts = {}) => fetch(url, { credentials: "omit", ...opts });
export function setFetch(fn) { fetchImpl = fn; }

// ------------------------------------------------------------------ ShopFlowV1: queue input
/** Every Shopee link in a pasted block, in order, de-duplicated (one job each). */
export function splitShopeeLinks(text) {
  const out = [];
  for (const raw of String(text || "").match(/https?:\/\/[^\s"'<>]+/g) || []) {
    let host = "";
    try { host = new URL(raw).hostname.toLowerCase(); } catch { continue; }
    if (!/(^|\.)shopee\.co\.th$|(^|\.)shp\.ee$/.test(host)) continue;
    if (!out.includes(raw)) out.push(raw);
  }
  return out;
}

// ------------------------------------------------------------------ Ref_Dou port
/** extract_shopee_url_from_text -> [url, sharePrefix] */
export function extractShopeeUrlFromText(rawInput) {
  const text = String(rawInput || "").trim();
  const match = /(https?:\/\/[^\s"'<>]+)/.exec(text);
  if (!match) return ["", text];
  return [match[1].trim(), text.slice(0, match.index).trim()];
}

/** parse_shop_and_item_id -> [shopId, itemId, slugTitle] (null when absent) */
export function parseShopAndItemId(url) {
  if (!url) return [null, null, null];
  let path = "";
  try { path = decodeURIComponent(new URL(url).pathname || ""); } catch { return [null, null, null]; }

  // Pattern 1: /{slug}-i.{shop_id}.{item_id}
  const m1 = /\/([^/]+)-i\.(\d+)\.(\d+)/.exec(path);
  if (m1) return [m1[2], m1[3], m1[1].replace(/-/g, " ").trim()];

  // Pattern 2: /product/{shop_id}/{item_id} or /opaanlp/{shop_id}/{item_id}
  const m2 = /\/(?:product|opaanlp)\/(\d+)\/(\d+)/.exec(path);
  if (m2) return [m2[1], m2[2], null];

  // Pattern 3: generic /{shop_id}/{item_id}
  const m3 = /\/(\d{5,})\/(\d{6,})/.exec(path);
  if (m3) return [m3[1], m3[2], null];

  return [null, null, null];
}

function htmlUnescape(text) {
  return String(text || "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&quot;/g, "\"").replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function reEscape(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** _extract_meta */
export function extractMeta(htmlText, prop) {
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${reEscape(prop)}["'][^>]+content=["']([^"']+)["']`, "is"),
    new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${reEscape(prop)}["']`, "is"),
  ];
  for (const pattern of patterns) {
    const m = pattern.exec(htmlText);
    if (m) return htmlUnescape(m[1]).trim();
  }
  return "";
}

/** _clean_shopee_title */
export function cleanShopeeTitle(rawTitle) {
  let t = String(rawTitle || "").trim();
  if (t.toLowerCase().startsWith("shopee thailand") || t.includes("ซื้อขายผ่านมือถือ")) return "";
  t = t.replace(/\s*\|\s*Shopee.*$/i, "");
  if (["shopee thailand", "shopee"].includes(t.toLowerCase())) return "";
  return t.trim();
}

const CHROME_124_UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36";

/** fetch_via_shopee_get_pc (no cookie in ShopFlowV1) */
export async function fetchViaShopeeGetPc(shopId, itemId, { signal } = {}) {
  if (!shopId || !itemId) return null;
  const headers = {
    "User-Agent": CHROME_124_UA,
    Accept: "application/json",
    "Accept-Language": "th-TH,th;q=0.9,en;q=0.8",
    Referer: `https://shopee.co.th/product/${shopId}/${itemId}`,
    "X-API-Source": "pc",
    "X-Shopee-Language": "th",
    "X-Requested-With": "XMLHttpRequest",
  };
  for (const endpoint of ["https://shopee.co.th/api/v4/pdp/get_pc", "https://shopee.co.th/api/v4/pdp/get_rw"]) {
    try {
      const params = new URLSearchParams({ shop_id: shopId, item_id: itemId });
      const resp = await fetchImpl(`${endpoint}?${params}`, { headers, signal, redirect: "follow" });
      if (resp.status !== 200) { resp.body?.cancel?.(); continue; }
      const payload = await resp.json();
      if (payload.error || !payload.data) continue;

      const data = payload.data;
      const item = data.item || data;
      const title = String(item.title || item.name || "").trim();
      if (!title) continue;

      const description = String(item.description || "").trim();
      const rawPrice = item.price || item.price_min || 0;
      const priceThb = rawPrice > 1000 ? Math.round((rawPrice / 100000) * 100) / 100 : rawPrice;
      const rawOrig = item.price_before_discount || item.price_max_before_discount || 0;
      const origPriceThb = rawOrig > 1000 ? Math.round((rawOrig / 100000) * 100) / 100 : rawOrig;
      const ratingStar = item.item_rating?.rating_star ? Math.round(item.item_rating.rating_star * 10) / 10 : 0;
      const ratingCount = Array.isArray(item.item_rating?.rating_count)
        ? Number(item.item_rating.rating_count[0] || 0)
        : Number(item.item_rating?.rating_count || 0);
      const sold = Number(item.historical_sold || item.sold || 0);

      const imgKey = item.image || ((data.product_images || {}).images || [null])[0] || "";
      const imageUrl = imgKey.startsWith("http") ? imgKey : (imgKey ? `https://down-th.img.susercontent.com/file/${imgKey}` : "");

      const categories = (item.categories || data.categories || [])
        .filter((c) => c && typeof c === "object" && c.display_name)
        .map((c) => c.display_name);
      const attrs = [];
      for (const a of ((data.product_attributes || {}).attrs || item.attributes || [])) {
        if (a && typeof a === "object" && a.name && a.value) attrs.push(`${a.name}: ${a.value}`);
      }
      const shopName = String((data.shop_detailed || {}).name || "").trim();

      return {
        source_api: "api/v4/pdp/get_pc",
        title,
        description,
        image: imageUrl,
        price: priceThb,
        price_before_discount: origPriceThb,
        rating_star: ratingStar,
        rating_count: ratingCount,
        sold,
        categories,
        attributes: attrs,
        shop_name: shopName,
      };
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return null;
}

// ------------------------------------------------------------------ ShopFlowV1: page data (omkarcloud method)
// The product page embeds its data in <script type="text/mfe-initial-data">
// when it is requested with omkarcloud/shopee-scraper's headers (the key one is
// x-requested-with: XMLHttpRequest — without it Shopee serves an empty shell).
// Plain fetch, no cookie, no browser. Gives title, description, attributes and
// every gallery image; price is not in this copy (Shopee keeps it for
// signed-in sessions).
const PAGE_DATA_HEADERS = {
  accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "accept-language": "th-TH,th;q=0.9,en-US;q=0.8,en;q=0.7",
  "x-api-source": "pc",
  "x-requested-with": "XMLHttpRequest",
  "x-shopee-language": "en",
  referer: "https://shopee.co.th/",
};
const PAGE_DATA_RE = /<script type="text\/mfe-initial-data"[^>]*>([\s\S]*?)<\/script>/;

/** Parse the embedded page data. Exported for tests. */
export function parsePageData(html) {
  const match = PAGE_DATA_RE.exec(String(html || ""));
  if (!match) return null;
  let blob;
  try { blob = JSON.parse(match[1]); } catch { return null; }
  const cached = blob?.initialState?.DOMAIN_PDP?.data?.PDP_BFF_DATA?.cachedMap;
  const record = cached && typeof cached === "object" ? Object.values(cached)[0] : null;
  const item = record?.item;
  if (!item || typeof item !== "object") return null;

  const title = htmlUnescape(String(item.title || item.name || "")).trim();
  if (!title) return null;
  const paragraphs = (record.product_description?.paragraph_list || [])
    .filter((p) => p && p.type === 0 && p.text)
    .map((p) => p.text);
  const description = (paragraphs.join("\n") || String(item.description || "")).trim();
  const keys = Array.isArray(item.images) && item.images.length ? item.images : (record.product_images?.images || []);
  const images = [...new Set(keys.filter(Boolean).map((key) =>
    String(key).startsWith("http") ? String(key) : `https://down-th.img.susercontent.com/file/${key}`))];
  const attributes = (item.attributes || [])
    .filter((a) => a && a.name && a.value)
    .map((a) => `${a.name}: ${a.value}`);
  const categories = (item.categories || item.fe_categories || [])
    .map((c) => (c && typeof c === "object" ? c.display_name : ""))
    .filter(Boolean);
  return { title, description, images, attributes, categories };
}

export async function fetchViaPageData(shopId, itemId, { signal } = {}) {
  if (!shopId || !itemId) return null;
  try {
    const resp = await fetchImpl(`https://shopee.co.th/product/${shopId}/${itemId}`, {
      headers: PAGE_DATA_HEADERS, redirect: "follow", signal,
    });
    if (resp.status !== 200 || /\/(verify|buyer\/login)\b/.test(resp.url || "")) { resp.body?.cancel?.(); return null; }
    return parsePageData(await resp.text());
  } catch (error) {
    if (signal?.aborted) throw error;
    return null;
  }
}

const PRODUCT_MEM_CACHE = new Map();
const IPHONE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15";
const PREVIEW_UAS = ["WhatsApp/2.23.20.0", "Twitterbot/1.0", "TelegramBot (like TwitterBot)"];
const HIGHLIGHT_KEYS = ["ชื่อสินค้า", "วัสดุ", "สไตล์", "สี", "ขนาด", "รุ่น", "ความจุ", "กำลังไฟ", "บรรจุภัณฑ์", "เพศ"];

/** fetch_shopee_product_info (without channels and Chinese keywords) */
export async function fetchShopeeProductInfo(rawInput, { signal } = {}) {
  let [url, sharePrefix] = extractShopeeUrlFromText(rawInput);
  if (!url) {
    throw new Error("ไม่พบลิงก์ Shopee กรุณาวางลิงก์สินค้า เช่น https://shopee.co.th/product/... หรือ https://s.shopee.co.th/...");
  }

  let [shopId, itemId, slugTitle] = parseShopAndItemId(url);
  let title = "";
  let description = "";
  let image = "";
  let price = 0;
  let priceBeforeDiscount = 0;
  let ratingStar = 0;
  let ratingCount = 0;
  let sold = 0;
  let shopName = "";
  let categories = [];
  let attributes = [];
  let extractionMethod = "opengraph_ssr";
  let canonicalUrl = url;
  let linkType = "standard";

  if (url.includes("s.shopee.") || url.includes("shp.ee")) linkType = "short_link";
  else if (url.includes("/product/")) linkType = "bare_product_link";
  else if (url.includes("-i.")) linkType = "full_slug_link";

  // Step 1: short link -> read the redirect for shop_id & item_id
  if (!shopId || !itemId) {
    try {
      // A browser cannot read a redirect's Location header, so follow it and
      // read where it landed (Ref_Dou reads Location; the result is the same).
      const rRedir = await fetchImpl(url, { headers: { "User-Agent": IPHONE_UA }, redirect: "follow", signal });
      const loc = rRedir.url && rRedir.url !== url ? rRedir.url : (rRedir.headers.get("location") || "");
      rRedir.body?.cancel?.();
      if (loc) {
        const [sId, iId, sSlug] = parseShopAndItemId(loc);
        shopId = shopId || sId;
        itemId = itemId || iId;
        slugTitle = slugTitle || sSlug;
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }

  // ShopFlowV1 step: embedded page data (omkarcloud method) — all images + description
  let images = [];
  if (shopId && itemId) {
    const page = await fetchViaPageData(shopId, itemId, { signal });
    if (page) {
      title = page.title;
      description = page.description;
      images = page.images;
      image = images[0] || "";
      categories = page.categories;
      attributes = page.attributes;
      extractionMethod = "page_data";
    }
  }

  // Step 1.5: /api/v4/pdp/get_pc
  if (!title && shopId && itemId) {
    const pdp = await fetchViaShopeeGetPc(shopId, itemId, { signal });
    if (pdp && pdp.title) {
      title = pdp.title;
      description = pdp.description || "";
      image = pdp.image || "";
      price = pdp.price || 0;
      priceBeforeDiscount = pdp.price_before_discount || 0;
      ratingStar = pdp.rating_star || 0;
      ratingCount = pdp.rating_count || 0;
      sold = pdp.sold || 0;
      shopName = pdp.shop_name || "";
      categories = pdp.categories || [];
      attributes = pdp.attributes || [];
      extractionMethod = "api/v4/pdp/get_pc";
    }
  }

  const cacheKey = shopId && itemId ? `${shopId}:${itemId}` : url;
  if (!title && PRODUCT_MEM_CACHE.has(cacheKey)) {
    const cached = PRODUCT_MEM_CACHE.get(cacheKey);
    title = cached.title || "";
    description = cached.description || "";
    image = cached.image || "";
    canonicalUrl = cached.canonical_url || canonicalUrl;
  }

  // Step 2: OpenGraph SSR metadata with social preview user agents
  if (!title) {
    const targets = [url];
    if (shopId && itemId) {
      const bareUrl = `https://shopee.co.th/product/${shopId}/${itemId}`;
      if (!targets.includes(bareUrl)) targets.push(bareUrl);
    }
    outer:
    for (const probeUrl of targets) {
      for (const crawlerUa of PREVIEW_UAS) {
        try {
          const rOg = await fetchImpl(probeUrl, { headers: { "User-Agent": crawlerUa }, redirect: "follow", signal });
          const text = await rOg.text();
          if (rOg.status === 200 && (text.includes("og:title") || text.includes("<title>"))) {
            let ogTitle = extractMeta(text, "og:title") || extractMeta(text, "twitter:title");
            if (!ogTitle) {
              const mT = /<title>(.*?)<\/title>/is.exec(text);
              if (mT) ogTitle = htmlUnescape(mT[1]).trim();
            }
            ogTitle = cleanShopeeTitle(ogTitle);

            const ogDesc = extractMeta(text, "og:description") || extractMeta(text, "description");
            const ogImg = extractMeta(text, "og:image") || extractMeta(text, "og:square_image");
            const ogUrl = extractMeta(text, "og:url");

            if (ogUrl && ogUrl.includes("-i.")) {
              canonicalUrl = ogUrl;
              const [sId, iId, sSlug] = parseShopAndItemId(ogUrl);
              shopId = shopId || sId;
              itemId = itemId || iId;
              slugTitle = slugTitle || sSlug;
            }

            if (ogTitle) {
              title = ogTitle;
              description = ogDesc;
              image = ogImg;
              PRODUCT_MEM_CACHE.set(cacheKey, { title, description, image, canonical_url: canonicalUrl });
              break outer;
            }
          }
        } catch (error) {
          if (signal?.aborted) throw error;
        }
      }
    }
  }

  // Step 3: fallbacks from the URL slug or share text
  if (!title) {
    if (slugTitle) title = slugTitle;
    else if (sharePrefix) title = sharePrefix.replace(/^ลองดู\s*|\s*ในราคา.*$/g, "").trim();
  }

  // Short bullet highlights from attributes + description
  const descHighlights = attributes.slice(0, 3);
  if (categories.length) descHighlights.unshift(`หมวดหมู่: ${categories.slice(-2).join(" > ")}`);
  if (description && descHighlights.length < 4) {
    for (const line of description.split(/\r?\n/)) {
      const cleanLine = line.trim().replace(/^[ \t☆✨🌼💕📣👉•-]+|[ \t☆✨🌼💕📣👉•-]+$/gu, "");
      if (cleanLine.length >= 4 && cleanLine.length <= 90 && HIGHLIGHT_KEYS.some((k) => cleanLine.includes(k))) {
        descHighlights.push(cleanLine);
        if (descHighlights.length >= 4) break;
      }
    }
  }

  return {
    input_url: url,
    canonical_url: canonicalUrl,
    link_type: linkType,
    extraction_method: extractionMethod,
    shop_id: shopId || "",
    item_id: itemId || "",
    shop_name: shopName,
    price,
    price_before_discount: priceBeforeDiscount,
    rating_star: ratingStar,
    rating_count: ratingCount,
    sold,
    title: title || "ไม่พบชื่อสินค้า (กรุณาระบุคำค้นหาสินค้าด้านล่าง)",
    description: description || "",
    description_highlights: descHighlights,
    image: image || "",
    images: images.length ? images : (image ? [image] : []),
  };
}

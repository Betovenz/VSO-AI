// The Ref_Dou port: same parsing and the same step order as
// douyin-bilibili-hub/services/shopee_service.py fetch_shopee_product_info.
import assert from "node:assert/strict";
import * as shopee from "../extension/lib/shopee.js";

// queue input: one job per Shopee link
assert.deepEqual(shopee.splitShopeeLinks(`ลองดู กระเป๋า https://s.shopee.co.th/4qH6Up4cLG
https://shopee.co.th/product/1/2222222 https://example.com/x https://shopee.co.th/product/1/2222222`), [
  "https://s.shopee.co.th/4qH6Up4cLG",
  "https://shopee.co.th/product/1/2222222",
]);

// extract_shopee_url_from_text
assert.deepEqual(shopee.extractShopeeUrlFromText("ลองดู กระเป๋า ในราคา ฿199 https://s.shopee.co.th/abc"), ["https://s.shopee.co.th/abc", "ลองดู กระเป๋า ในราคา ฿199"]);
assert.deepEqual(shopee.extractShopeeUrlFromText("no link"), ["", "no link"]);

// parse_shop_and_item_id
assert.deepEqual(shopee.parseShopAndItemId("https://shopee.co.th/Bag-Thing-i.12.345?x=1"), ["12", "345", "Bag Thing"]);
assert.deepEqual(shopee.parseShopAndItemId("https://shopee.co.th/product/12/345"), ["12", "345", null]);
assert.deepEqual(shopee.parseShopAndItemId("https://shopee.co.th/opaanlp/12/345"), ["12", "345", null]);
assert.deepEqual(shopee.parseShopAndItemId("https://shopee.co.th/seller/12345/678901"), ["12345", "678901", null]);
assert.deepEqual(shopee.parseShopAndItemId("https://shopee.co.th/"), [null, null, null]);

// _clean_shopee_title / _extract_meta
assert.equal(shopee.cleanShopeeTitle("Shopee Thailand | ซื้อขายผ่านมือถือ"), "");
assert.equal(shopee.cleanShopeeTitle("ตุ๊กตา | Shopee Thailand"), "ตุ๊กตา");
assert.equal(shopee.extractMeta('<meta content="A &amp; B" property="og:title">', "og:title"), "A & B");

function respond(map) {
  const calls = [];
  shopee.setFetch(async (url, opts = {}) => {
    calls.push({ url, ua: opts.headers?.["User-Agent"] || "" });
    for (const [test, make] of map) if (test(url)) return make(url);
    throw new Error(`unexpected ${url}`);
  });
  return calls;
}

// Step 1 + 1.5: short link redirect, then get_pc
let calls = respond([
  [(u) => u.startsWith("https://s.shopee.co.th/"), () => new Response(null, { status: 302, headers: { location: "https://shopee.co.th/product/1/2222222" } })],
  [(u) => u.includes("/api/v4/pdp/get_pc"), () => new Response(JSON.stringify({ data: {
    item: { title: "ตุ๊กตาลิง", description: "นุ่มมาก\n✨ วัสดุ: ผ้าฝ้าย ✨", price: 19900000, image: "cover", categories: [{ display_name: "ของเล่น" }, { display_name: "ตุ๊กตา" }] },
    product_attributes: { attrs: [{ name: "แบรนด์", value: "No" }] },
    shop_detailed: { name: "ร้าน A" },
  } }))],
]);
let p = await shopee.fetchShopeeProductInfo("https://s.shopee.co.th/4qH6Up4cLG");
assert.equal(p.extraction_method, "api/v4/pdp/get_pc");
assert.equal(p.link_type, "short_link");
assert.equal(p.title, "ตุ๊กตาลิง");
assert.equal(p.price, 199);
assert.equal(p.image, "https://down-th.img.susercontent.com/file/cover");
assert.equal(p.shop_name, "ร้าน A");
assert.deepEqual(p.description_highlights, ["หมวดหมู่: ของเล่น > ตุ๊กตา", "แบรนด์: No", "วัสดุ: ผ้าฝ้าย"]);
assert.equal(calls[0].ua.startsWith("Mozilla/5.0 (iPhone"), true);

// Step 2: get_pc refused -> OpenGraph with the preview user agents
calls = respond([
  [(u) => u.includes("/api/v4/pdp/"), () => new Response("no", { status: 403 })],
  [() => true, () => new Response('<meta property="og:title" content="เตาอบ 42 ลิตร | Shopee Thailand"><meta property="og:image" content="https://cf/x.jpg"><meta property="og:description" content="อบได้">', { status: 200 })],
]);
p = await shopee.fetchShopeeProductInfo("https://shopee.co.th/Oven-i.5.66");
assert.equal(p.extraction_method, "opengraph_ssr");
assert.equal(p.title, "เตาอบ 42 ลิตร");
assert.equal(p.image, "https://cf/x.jpg");
assert.equal(p.description, "อบได้");
assert.equal(calls.find((c) => c.ua && !c.url.includes("/api/")).ua, "WhatsApp/2.23.20.0");

// Step 3: nothing served -> slug title, no image (same as Ref_Dou)
respond([[() => true, () => new Response("no", { status: 403 })]]);
p = await shopee.fetchShopeeProductInfo("https://shopee.co.th/SMARTHOME-oven-i.59894103.12294653215?image_ids=abc");
assert.equal(p.title, "SMARTHOME oven");
assert.equal(p.image, "");
assert.equal(p.link_type, "full_slug_link");

// share text title when there is no slug
p = await shopee.fetchShopeeProductInfo("ลองดู ที่เปิดขวด ในราคา ฿59 https://shopee.co.th/product/7/8");
assert.equal(p.title, "ที่เปิดขวด");

await assert.rejects(shopee.fetchShopeeProductInfo("ไม่มีลิงก์"), /ไม่พบลิงก์ Shopee/);

// ShopFlowV1 step: embedded page data (omkarcloud method) wins before get_pc
const blob = {
  initialState: { DOMAIN_PDP: { data: { PDP_BFF_DATA: { cachedMap: { "80136428/22403637393": {
    item: {
      title: "ทิชชู่ POP &amp; เล็ก", images: ["sg-1", "th-2", "th-2"],
      attributes: [{ name: "ชนิด", value: "ทิชชู่" }, { name: "x", value: null }],
      categories: [{ display_name: "ของใช้" }],
    },
    product_description: { paragraph_list: [{ type: 0, text: "เหนียวนุ่ม" }, { type: 1, img_id: "z" }, { type: 0, text: "4 ชั้น" }] },
  } } } } } },
};
const pageHtml = `<html><script type="text/mfe-initial-data">${JSON.stringify(blob)}</script></html>`;
const parsed = shopee.parsePageData(pageHtml);
assert.equal(parsed.title, "ทิชชู่ POP & เล็ก");
assert.equal(parsed.description, "เหนียวนุ่ม\n4 ชั้น");
assert.deepEqual(parsed.images, ["https://down-th.img.susercontent.com/file/sg-1", "https://down-th.img.susercontent.com/file/th-2"]);
assert.deepEqual(parsed.attributes, ["ชนิด: ทิชชู่"]);
assert.equal(shopee.parsePageData("<html>empty shell</html>"), null);

const pageCalls = [];
shopee.setFetch(async (url, opts = {}) => {
  pageCalls.push({ url, xrw: opts.headers?.["x-requested-with"] });
  if (url === "https://shopee.co.th/product/80136428/22403637393") return new Response(pageHtml, { status: 200 });
  throw new Error(`should not reach ${url}`);
});
p = await shopee.fetchShopeeProductInfo("https://shopee.co.th/product/80136428/22403637393");
assert.equal(p.extraction_method, "page_data");
assert.equal(p.images.length, 2);
assert.equal(p.image, p.images[0]);
assert.deepEqual(p.description_highlights, ["หมวดหมู่: ของใช้", "ชนิด: ทิชชู่"]);
assert.equal(pageCalls.length, 1, "get_pc / OpenGraph are skipped when page data worked");
assert.equal(pageCalls[0].xrw, "XMLHttpRequest");
console.log("shopee checks passed");

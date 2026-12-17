// Convert Shopee product URLs into Affiliate short links (s.shopee.co.th/...)
// by calling POST /api/v3/gql?q=batchCustomLink directly inside the open
// https://affiliate.shopee.co.th/offer/custom_link tab (world: "MAIN").
// Keeping that tab open lets Shopee's own sz-sdk sign every XHR request with
// fresh dynamic tokens (af-ac-enc-dat, x-sap-ri, x-sap-sec) without touching
// or clicking the DOM.

const CUSTOM_LINK_URL = "https://affiliate.shopee.co.th/offer/custom_link";
const BATCH_LIMIT = 5;
const GQL_QUERY = `
    query batchGetCustomLink($linkParams: [CustomLinkParam!], $sourceCaller: SourceCaller){
      batchCustomLink(linkParams: $linkParams, sourceCaller: $sourceCaller){
        shortLink
        longLink
        failCode
      }
    }
    `;

async function waitForTabComplete(tabId, signal, timeoutMs = 25_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (signal?.aborted) throw new Error("ถูกยกเลิก");
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error("แท็บ Shopee Affiliate ถูกปิด");
    if (tab.status === "complete") return tab;
    await new Promise((r) => setTimeout(r, 400));
  }
  return chrome.tabs.get(tabId);
}

async function getAffiliateTab(signal) {
  const exact = await chrome.tabs.query({ url: `${CUSTOM_LINK_URL}*` });
  if (exact.length) return exact[0];
  const anyAff = await chrome.tabs.query({ url: "https://affiliate.shopee.co.th/*" });
  if (anyAff.length) {
    await chrome.tabs.update(anyAff[0].id, { url: CUSTOM_LINK_URL });
    await waitForTabComplete(anyAff[0].id, signal);
    await new Promise((r) => setTimeout(r, 1200));
    return anyAff[0];
  }
  const tab = await chrome.tabs.create({ url: CUSTOM_LINK_URL, active: false });
  await waitForTabComplete(tab.id, signal);
  await new Promise((r) => setTimeout(r, 1500));
  return tab;
}

/**
 * Executed in world: "MAIN" of https://affiliate.shopee.co.th/offer/custom_link.
 * Fires POST /api/v3/gql?q=batchCustomLink via XMLHttpRequest so Shopee's
 * loaded sz-sdk automatically attaches fresh af-ac-enc-dat / x-sap-ri / x-sap-sec.
 */
function callBatchCustomLinkApi({ urls, query, customSubIds }) {
  if (/\/login|signin/i.test(location.href)) {
    return Promise.resolve({ ok: false, error: "กรุณาล็อกอิน Shopee Affiliate ใน Chrome ก่อน" });
  }
  if (
    /\/verify|captcha/i.test(location.href) ||
    document.querySelector('iframe[src*="captcha"], [class*="captcha" i], #captcha-container')
  ) {
    return Promise.resolve({
      ok: false,
      captcha: true,
      error: "⚠️ หน้า Shopee Affiliate ติดแคปช่า/ยืนยันตัวตน — กรุณาไปแก้แคปช่าในแท็บ affiliate.shopee.co.th ก่อนแล้วลองใหม่",
    });
  }

  const readSub = (n) => {
    const val = customSubIds?.[`subId${n}`];
    if (val !== undefined) return String(val || "");
    const el = document.querySelector(`#customLink_sub_id${n}`);
    return el ? String(el.value || "").trim() : "";
  };

  const advancedLinkParams = {
    subId1: readSub(1),
    subId2: readSub(2),
    subId3: readSub(3),
    subId4: readSub(4),
    subId5: readSub(5),
  };

  const payload = {
    operationName: "batchGetCustomLink",
    query,
    variables: {
      linkParams: urls.map((u) => ({ originalLink: u, advancedLinkParams })),
      sourceCaller: "CUSTOM_LINK_CALLER",
    },
  };

  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "https://affiliate.shopee.co.th/api/v3/gql?q=batchCustomLink", true);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Accept", "application/json, text/plain, */*");
    xhr.setRequestHeader("Content-Type", "application/json; charset=UTF-8");
    xhr.setRequestHeader("Affiliate-Program-Type", "1");
    xhr.timeout = 20_000;

    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || "{}");
        if (xhr.status === 401) {
          resolve({ ok: false, error: "เซสชัน Shopee Affiliate หมดอายุ — กรุณารีเฟรชหรือล็อกอินหน้า affiliate.shopee.co.th ใหม่" });
          return;
        }
        const rawErr = `${data?.errors?.[0]?.message || ""} ${data?.msg || ""} ${data?.message || ""}`;
        if (xhr.status === 403 || xhr.status === 412 || /captcha|verify|anti|crawler|risk|forbidden/i.test(rawErr)) {
          resolve({
            ok: false,
            captcha: true,
            error: "⚠️ หน้า Shopee Affiliate ติดแคปช่า/ตรวจสอบความปลอดภัย — กรุณาเปิดแท็บ affiliate.shopee.co.th เพื่อยืนยันตัวตนก่อนแล้วลองใหม่",
          });
          return;
        }
        if (xhr.status >= 400 || data?.errors?.length) {
          const msg = data?.errors?.[0]?.message || data?.msg || `HTTP ${xhr.status}`;
          resolve({ ok: false, error: `Shopee API error: ${msg}` });
          return;
        }
        const rows = data?.data?.batchCustomLink;
        if (!Array.isArray(rows) || !rows.length) {
          resolve({ ok: false, error: "ไม่ได้รับลิงก์สั้นจาก Shopee API (กรุณาเช็กว่าล็อกอินหน้า affiliate.shopee.co.th อยู่)" });
          return;
        }
        const shortLinks = rows.map((r) => String(r?.shortLink || "").trim());
        const failed = rows.find((r) => !r?.shortLink || (r?.failCode && Number(r.failCode) !== 0));
        if (failed && !shortLinks.every(Boolean)) {
          resolve({ ok: false, error: `แปลงลิงก์บางรายการไม่สำเร็จ (failCode: ${failed.failCode ?? "?"})` });
          return;
        }
        resolve({ ok: true, shortLinks });
      } catch (err) {
        resolve({ ok: false, error: String(err?.message || err) });
      }
    };
    xhr.onerror = () => resolve({ ok: false, error: "เชื่อมต่อ Shopee Affiliate API ไม่สำเร็จ" });
    xhr.ontimeout = () => resolve({ ok: false, error: "หมดเวลารอ Shopee Affiliate API" });
    xhr.send(JSON.stringify(payload));
  });
}

/**
 * Convert an array of Shopee URLs into Affiliate short links via the open
 * Shopee Affiliate tab's live API & rotating tokens.
 */
export async function convertAffiliateLinks(urls, { subIds, signal } = {}) {
  const clean = [...new Set((urls || []).map((u) => String(u || "").trim()).filter(Boolean))];
  if (!clean.length) return [];
  const tab = await getAffiliateTab(signal);
  const allShort = [];

  for (let i = 0; i < clean.length; i += BATCH_LIMIT) {
    if (signal?.aborted) throw new Error("ถูกยกเลิก");
    const batch = clean.slice(i, i + BATCH_LIMIT);
    const results = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      world: "MAIN",
      func: callBatchCustomLinkApi,
      args: [{ urls: batch, query: GQL_QUERY, customSubIds: subIds || null }],
    });
    const out = results?.[0]?.result || { ok: false, error: "ไม่ได้รับผลลัพธ์จากหน้า Shopee Affiliate" };
    if (!out.ok) {
      if (out.captcha && tab?.id) {
        await chrome.tabs.update(tab.id, { active: true }).catch(() => {});
      }
      throw new Error(out.error || "แปลงลิงก์ Affiliate ไม่สำเร็จ");
    }
    allShort.push(...(out.shortLinks || []));
    if (i + BATCH_LIMIT < clean.length) await new Promise((r) => setTimeout(r, 300));
  }

  return allShort;
}

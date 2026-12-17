// Facebook Reels DOM automation poster (no Token / Graph API required).
// Opens https://web.facebook.com/reels/create using the user's logged-in Chrome
// session (and whichever Page or Profile they switched to on facebook.com),
// attaches the MP4, fills caption, enables the AI Label switch, and clicks Post.

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

async function waitForTabComplete(tabId, signal, timeoutMs = 30_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (signal?.aborted) throw new Error("ถูกยกเลิก");
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) throw new Error("แท็บ Facebook ถูกปิดก่อนโพสต์เสร็จ");
    if (tab.status === "complete") return tab;
    await new Promise((r) => setTimeout(r, 400));
  }
  return chrome.tabs.get(tabId);
}

/**
 * Injected into https://web.facebook.com/reels/create
 */
async function runWebFacebookReelsAutomation({ videoB64, videoFile, caption, aiLabel }) {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  if (/\/login|checkpoint/i.test(location.href) || document.querySelector('input[type="password"]')) {
    return { ok: false, error: "กรุณาล็อกอิน Facebook ใน Chrome ให้เรียบร้อยก่อน" };
  }

  function findButton(patterns) {
    const btns = [...document.querySelectorAll('[role="button"], button')];
    return btns.find((b) => {
      const txt = (b.innerText || "").trim();
      const aria = (b.getAttribute("aria-label") || "").trim();
      const disabled = b.hasAttribute("disabled") || b.getAttribute("aria-disabled") === "true";
      const r = b.getBoundingClientRect();
      return !disabled && r.width > 16 && r.height > 14 && patterns.some((re) => re.test(txt) || re.test(aria));
    }) || null;
  }

  // 1. Wait for <input type="file"> on Step 1 ("สร้างคลิป Reels")
  let fileInput = null;
  for (let i = 0; i < 40; i += 1) {
    fileInput = document.querySelector('input[type="file"]');
    if (fileInput) break;
    await sleep(500);
  }
  if (!fileInput) {
    return { ok: false, error: "ไม่พบช่องอัปโหลดวิดีโอ (input[type='file']) ในหน้าสร้างคลิป Reels" };
  }

  // 2. Attach MP4 via DataTransfer
  const binStr = atob(videoB64);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i += 1) bytes[i] = binStr.charCodeAt(i);
  const file = new File([bytes], videoFile || "reel.mp4", { type: "video/mp4" });
  const dt = new DataTransfer();
  dt.items.add(file);
  fileInput.files = dt.files;
  fileInput.dispatchEvent(new Event("input", { bubbles: true }));
  fileInput.dispatchEvent(new Event("change", { bubbles: true }));

  const nextPatterns = [/^ถัดไป$/i, /^Next$/i];
  const publishPatterns = [/^โพสต์$/i, /^Post$/i, /^แชร์$/i, /^Share$/i, /^เผยแพร่$/i, /^Publish$/i];
  const captionSelector =
    '[role="textbox"][contenteditable="true"][data-lexical-editor="true"], ' +
    '[role="textbox"][contenteditable="true"][aria-label*="อธิบายคลิป Reels"], ' +
    '[role="textbox"][contenteditable="true"][aria-label*="Describe your reel"], ' +
    '[role="dialog"] [role="textbox"][contenteditable="true"]';
  const aiSelector =
    'input[type="checkbox"][role="switch"][aria-label="เพิ่มป้าย AI"], ' +
    '[role="switch"][aria-label*="ป้าย AI"], ' +
    '[role="switch"][aria-label*="AI label" i]';

  function findAiSwitch() {
    const direct = document.querySelector(aiSelector);
    if (direct) return direct;
    // Page UI ("แชร์") puts "เพิ่มป้าย AI" in a sibling text node without aria-label on the switch itself.
    const switches = [...document.querySelectorAll('[role="switch"], input[type="checkbox"]')];
    return switches.find((sw) => {
      let node = sw.parentElement;
      for (let depth = 0; depth < 5 && node; depth += 1) {
        const txt = (node.innerText || "").trim();
        if (txt.includes("เพิ่มป้าย AI") || /AI\s*label/i.test(txt)) {
          // Ensure this container belongs to the single AI label row, not the whole form
          return txt.length < 220;
        }
        node = node.parentElement;
      }
      return false;
    }) || null;
  }

  async function fillCaptionIfEmpty() {
    const safeCaption = String(caption || "").trim().slice(0, 2500);
    if (!safeCaption) return false;
    const capBox = document.querySelector(captionSelector);
    if (!capBox) return false;
    const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
    const cur = norm(capBox.innerText);
    const head = norm(safeCaption).slice(0, 40);
    if (cur && (cur === norm(safeCaption) || (head && cur.includes(head)))) return true;

    capBox.focus();
    await sleep(250);
    // Select all inside Lexical safely so we never append onto existing text
    const sel = window.getSelection();
    if (sel) {
      const range = document.createRange();
      range.selectNodeContents(capBox);
      sel.removeAllRanges();
      sel.addRange(range);
    }
    document.execCommand("selectAll", false, null);
    document.execCommand("delete", false, null);
    await sleep(100);

    // 1. Try ClipboardEvent("paste") first — Lexical's PASTE_COMMAND natively turns \n into <p> blocks
    const dtPaste = new DataTransfer();
    dtPaste.setData("text/plain", safeCaption);
    capBox.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true, clipboardData: dtPaste }));
    await sleep(350);

    const hasNewlines = (s) => /\r|\n/.test(String(s || "").trim());
    const needsMultiLine = safeCaption.includes("\n");
    const insertedOk = norm(capBox.innerText) && (!needsMultiLine || hasNewlines(capBox.innerText));

    // 2. Fallback: clear and insert line-by-line dispatching Lexical's beforeinput("insertParagraph")
    if (!insertedOk) {
      document.execCommand("selectAll", false, null);
      document.execCommand("delete", false, null);
      await sleep(100);
      const lines = safeCaption.split(/\r?\n/);
      for (let idx = 0; idx < lines.length; idx += 1) {
        if (lines[idx]) {
          document.execCommand("insertText", false, lines[idx]);
        }
        if (idx + 1 < lines.length) {
          capBox.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertParagraph" }));
        }
      }
      await sleep(300);
    }

    // 3. Last-resort fallback if still empty
    if (!norm(capBox.innerText)) {
      capBox.textContent = safeCaption;
      capBox.dispatchEvent(new InputEvent("input", { bubbles: true, data: safeCaption, inputType: "insertText" }));
    }
    await sleep(400);
    return true;
  }

  // 3. In Facebook Page UI (แก้ไข > การตั้งค่า), caption is already on Step 1;
  //    in Profile UI, caption is on Step 3. Fill it whenever visible, and keep
  //    clicking "ถัดไป" until we reach the final Settings step (where "โพสต์" or AI switch lives).
  let reachedSettings = false;
  let captionFilled = false;
  for (let i = 0; i < 180; i += 1) {
    if (!captionFilled && document.querySelector(captionSelector)) {
      captionFilled = await fillCaptionIfEmpty();
    }
    const pubBtn = findButton(publishPatterns);
    const hasAiSwitch = Boolean(findAiSwitch());
    const nextBtn = findButton(nextPatterns);
    if (pubBtn || (hasAiSwitch && !nextBtn)) {
      reachedSettings = true;
      break;
    }
    if (nextBtn) {
      nextBtn.click();
      await sleep(1600);
      continue;
    }
    await sleep(1000);
  }

  if (!reachedSettings) {
    return { ok: false, error: "รอเข้าสู่หน้าตั้งค่าคลิป Reels (ถัดไป) นานเกินไป" };
  }

  // 4. Ensure caption is filled on the Settings step too (for 3-step Profile UI)
  if (!captionFilled) {
    await fillCaptionIfEmpty();
  }

  // 4b. Always enable AI Label switch ("เพิ่มป้าย AI") AFTER caption is filled
  if (aiLabel) {
    let aiSwitch = null;
    for (let i = 0; i < 15; i += 1) {
      aiSwitch = findAiSwitch();
      if (aiSwitch) break;
      await sleep(300);
    }
    if (aiSwitch) {
      const isOn = () => aiSwitch.getAttribute("aria-checked") === "true" || Boolean(aiSwitch.checked);
      if (!isOn()) {
        aiSwitch.scrollIntoView({ block: "center" });
        await sleep(250);
        aiSwitch.click();
        await sleep(400);
        if (!isOn()) {
          const rowBtn = aiSwitch.closest('[role="button"], label');
          if (rowBtn) {
            rowBtn.click();
            await sleep(400);
          }
        }
        if (!isOn()) {
          aiSwitch.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
          await sleep(400);
        }
      }
    }
  }

  // Dismiss any overlapping toast ("ปิด") if present
  const closeToastBtn = findButton([/^ปิด$/i, /^Close$/i]);
  if (closeToastBtn && closeToastBtn.closest('[role="alert"], [role="status"], [data-visualcompletion]') && !closeToastBtn.closest('[role="dialog"]')) {
    closeToastBtn.click();
    await sleep(300);
  }

  // 5. Click "โพสต์" (Publish)
  let published = false;
  for (let i = 0; i < 45; i += 1) {
    const pubBtn = findButton(publishPatterns);
    if (pubBtn) {
      pubBtn.scrollIntoView({ block: "center" });
      await sleep(200);
      pubBtn.click();
      published = true;
      break;
    }
    await sleep(1000);
  }

  if (!published) {
    return { ok: false, error: "ไม่พบปุ่ม 'โพสต์' หรือปุ่มยังไม่พร้อมใช้งาน" };
  }

  // 6. Wait for processing alert, navigation to /reel/, or dialog close
  for (let i = 0; i < 20; i += 1) {
    const alertText = (document.querySelector('[role="alert"]')?.innerText || "").trim();
    if (/กำลังประมวลผลคลิป Reels|processing your reel/i.test(alertText) || /\/reel\//i.test(location.href) || !document.querySelector('[role="dialog"]')) {
      return { ok: true };
    }
    await sleep(500);
  }
  return { ok: true };
}

/**
 * Post one video file to Facebook Reels via browser DOM automation.
 */
export async function postReelViaBrowser({ videoBlob, fileName = "reel.mp4", caption = "", aiLabel = true, onStep, signal }) {
  if (!videoBlob) throw new Error("ไม่พบไฟล์วิดีโอ");
  onStep?.("กำลังเตรียมไฟล์วิดีโอ…");
  const buffer = await videoBlob.arrayBuffer();
  const videoB64 = arrayBufferToBase64(buffer);

  if (signal?.aborted) throw new Error("ถูกยกเลิก");
  onStep?.("กำลังเปิดหน้าสร้างคลิป Reels บน Facebook…");
  const tab = await chrome.tabs.create({ url: "https://web.facebook.com/reels/create", active: true });
  const tabId = tab.id;

  const onAbort = () => {
    if (tabId) chrome.tabs.remove(tabId).catch(() => {});
  };
  signal?.addEventListener("abort", onAbort, { once: true });

  try {
    await waitForTabComplete(tabId, signal);
    await new Promise((r) => setTimeout(r, 1500));
    if (signal?.aborted) throw new Error("ถูกยกเลิก");

    onStep?.("กำลังอัปโหลดคลิป ใส่แคปชั่น และเปิดป้าย AI…");
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: runWebFacebookReelsAutomation,
      args: [{ videoB64, videoFile: fileName, caption, aiLabel: aiLabel !== false }],
    });

    if (signal?.aborted) throw new Error("ถูกยกเลิก");
    const out = results?.[0]?.result || { ok: false, error: "ไม่ได้รับผลลัพธ์จากหน้า Facebook" };
    if (!out.ok) throw new Error(out.error || "โพสต์ไม่สำเร็จ");

    setTimeout(() => chrome.tabs.remove(tabId).catch(() => {}), 4000);
    return { ok: true };
  } finally {
    signal?.removeEventListener("abort", onAbort);
  }
}

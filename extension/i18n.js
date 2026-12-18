(() => {
  const STORAGE_KEY = 'vsoai_ext_ui_lang';

  const DICT = {
    'เข้าสู่ระบบ Flow2Face': 'Sign in to Flow2Face',
    'กรอกโค้ดเข้าใช้งานเพื่อเปิดโปรแกรม (หรือกดไอคอน Flow2Face บนแถบเครื่องมือ)': 'Enter your access code to launch the extension',
    'โค้ดเข้าใช้งาน': 'Access Code',
    'เข้าสู่ระบบ': 'Sign In',
    'ข้ามไปเนื้อหาหลัก': 'Skip to main content',
    'คลังคลิป': 'Clip Library',
    'ตั้งค่าเพจ': 'Page Settings',
    'ประวัติ': 'History',
    'ตั้งค่า': 'Settings',
    'กำลังตรวจแท็บ Flow…': 'Checking Flow tab…',
    'เปิดแท็บ Flow': 'Open Flow Tab',
    'กำลังตรวจแท็บ Meta AI…': 'Checking Meta AI tab…',
    'เปิดแท็บ Meta AI': 'Open Meta AI Tab',
    'ลิงก์สินค้า Shopee': 'Shopee Product Links',
    'เริ่มทันที': 'Auto-Start',
    '🔗 แปลงลิงก์': '🔗 Convert Links',
    '＋ เพิ่มเข้าคิว': '+ Add to Queue',
    'กำลังทำตอนนี้': 'Active Queue',
    '⏸ หยุดคิว': '⏸ Pause Queue',
    '↻ ลองใหม่ที่ไม่สำเร็จ': '↻ Retry Failed',
    '▶ เริ่มทั้งหมด': '▶ Start All',
    'ยังไม่มีงาน': 'No jobs in queue',
    'วางลิงก์สินค้า Shopee ด้านบน แล้วกด "เพิ่มเข้าคิว"': 'Paste Shopee product links above and click "Add to Queue"',
    'เลือก 0 งาน': '0 selected',
    'ลบ': 'Delete',
    'ยกเลิกเลือก': 'Clear Selection',
    '▶ เริ่มที่เลือก': '▶ Start Selected',
    'สินค้า': 'Product',
    'สถานะ': 'Status',
    'ความคืบหน้า': 'Progress',
    'อัปเดต': 'Updated',
    'จัดการ': 'Actions',
    'อนุญาตเข้าถึงโฟลเดอร์': 'Grant Folder Access',
    '⬆ อัปโหลดวิดีโอ (เข้าคลัง)': '⬆ Upload Videos to Library',
    '🚀 เปิด Slide-bar โพสต์วิดีโอ': '🚀 Open Post Sidebar',
    'คลิปที่โพสต์แล้วย้ายไป trash/ และลบเองหลัง 24 ชม.': 'Published clips move to trash/ and auto-delete after 24h',
    '📦 คลังวิดีโอ': '📦 Video Library',
    '🚀 โพสต์หลายเพจพร้อมกัน': '🚀 Multi-Page Post',
    '🎲 ส่งเข้าเพจอัตโนมัติ': '🎲 Auto-Assign Pages',
    'เลือกทั้งหมด': 'Select All',
    'ยังไม่มีคลิปในหมวดนี้': 'No clips in this category',
    'เลือกโฟลเดอร์ด้านบน เมื่อสร้างวิดีโอเสร็จ ระบบจะเซฟ .mp4 + .json พร้อมแคปชั่นมาที่นี่อัตโนมัติ': 'Select an output folder above; generated .mp4 + .json clips appear here automatically.',
    'ตารางโพสต์': 'Post Schedule',
    'เลือก 0 คลิป': '0 clips selected',
    '📌 ส่งเข้าเพจนี้': '📌 Assign to This Page',
    'หรือ': 'or',
    '🎲 สุ่มเข้าทุกเพจ': '🎲 Distribute Randomly',
    'โพสต์เลย ทยอยลง': 'Post Now (Staggered)',
    'ตั้งเวลาเริ่ม': 'Schedule Start',
    'ห่าง': 'Interval',
    'นาที': 'min',
    '🚀 โพสต์': '🚀 Post',
    '↩ ส่งกลับคลัง': '↩ Move to Library',
    '✨ คิดแคปชั่นใหม่': '✨ Regenerate Caption',
    '🗑 ลบ': '🗑 Delete',
    'ตัวอย่างวิดีโอ': 'Video Preview',
    '＋ เพิ่มเพจ Facebook': '+ Add Facebook Page',
    '＋ เพิ่มเพจ': '+ Add Page',
    'ทดสอบ Token': 'Test Token',
    'เพจที่เชื่อมอยู่': 'Connected Pages',
    'ปิดใช้งานชั่วคราว = ระบบจะไม่ส่งคลิปเข้าเพจนี้ ไม่โพสต์ลงเพจนี้ และเพจนี้จะไม่แสดงในหน้ารอโพสต์ คลิปเดิมของเพจยังอยู่ เปิดอีกครั้งก็กลับมาเหมือนเดิม': 'Paused pages are excluded from auto-assignment and publishing while keeping existing clips intact.',
    'การโพสต์': 'Posting Settings',
    'ระยะห่างระหว่างคลิปในเพจเดียวกัน (นาที)': 'Interval Between Posts per Page (minutes)',
    'ต่ำสุด 1 นาที (Facebook จำกัดไม่ให้เพจเดียวโพสต์ 10 คลิปใน 5 นาที) · แนะนำ 15–30 นาที เพื่อลดโอกาสโดนจำกัดการมองเห็น': 'Minimum 1 min; 15–30 min recommended to avoid reach throttling.',
    'จัดการไฟล์วิดีโอหลังโพสต์สำเร็จ': 'Post-Publish File Handling',
    'ย้ายลงถังขยะ (ลบเองหลัง 24 ชม.)': 'Move to trash (auto-delete after 24h)',
    'ลบทิ้งทันทีหลังโพสต์': 'Delete immediately after posting',
    'บันทึกการตั้งค่าโพสต์': 'Save Posting Settings',
    'การสร้างวิดีโอ': 'Video Generation',
    'AI คิดแคปชั่น': 'AI Captioning',
    'โฟลเดอร์เก็บคลิป': 'Output Folder',
    'Prompt แต่ละฉาก': 'Scene Prompts',
    'สำรอง / ย้ายเครื่อง': 'Backup / Restore',
    'โมเดลวิดีโอและจำนวนงานที่ทำพร้อมกัน — ใช้กับงานที่ยังไม่เริ่มสร้างคลิป': 'Video model and concurrency (applies to queued jobs)',
    'โมเดลวิดีโอ': 'Video Model',
    'จำนวนงานที่รันพร้อมกัน': 'Concurrency',
    'ทุกงานใช้แท็บ Flow เดียวกัน': 'All jobs share the active Flow tab',
    'ใส่รายละเอียดสินค้าต่อท้าย prompt อัตโนมัติ': 'Append product details to prompt automatically',
    'เจนรูปคนรีวิวสินค้าก่อนสร้างวิดีโอ (ใช้รูปที่ได้ไปเจนคลิปแทนรูปสินค้าตรงๆ)': 'Generate presenter/product photo first before video',
    'ใช้ Selection & Prompt แบบ AI_Spite (กำหนดสไตล์/ตัวละคร/ฉาก/เสียง/ข้อความได้)': 'Use AI_Spite style/character/scene prompts',
    'โหมดข้อความบนภาพ/คลิป': 'Text Overlay Mode',
    'คำสั่งเพิ่มเติม (Extra Prompt — ไม่บังคับ)': 'Extra Prompt (Optional)',
    'ค่าที่บันทึกจะจำไว้ใน extension และใช้กับงานที่ยังไม่ได้เริ่มสร้างคลิป': 'Saved settings persist in extension storage for upcoming jobs.',
    'บันทึก': 'Save',
    'เลือกผู้ให้บริการ AI แล้วใส่ API Key ของเจ้านั้น — ถ้าเว้นว่างไว้ ระบบจะใช้เทมเพลตแคปชั่นสำรองจากข้อมูลสินค้าแทน': 'Choose an AI provider and enter your API Key (falls back to built-in templates if blank).',
    'โมเดล Gemini': 'Gemini Model',
    'หากโมเดลที่เลือกติดโควตาหรือล่ม ระบบจะสลับไปใช้โมเดล Gemini สำรองให้อัตโนมัติ': 'Automatically falls back to backup Gemini models on quota/transient errors.',
    'โมเดล OpenAI': 'OpenAI Model',
    'พิมพ์ชื่อโมเดลอื่นที่บัญชีใช้ได้ก็ได้': 'You can enter any model supported by your account.',
    'โมเดล OpenRouter': 'OpenRouter Model',
    'ตัวอย่างแคปชั่นที่ต้องการ (AI จะคิดแคปชั่นตามรูปแบบนี้)': 'Sample Caption Style (AI mimics this format)',
    'ค่าเริ่มต้น': 'Default',
    'วางตัวอย่างแคปชั่นสไตล์ที่ชอบได้เลย — หากไม่ได้ใส่ API Key ระบบจะใช้แคปชั่น Default ปัจจุบันแทน': 'Paste a sample caption style (uses default template if no API Key is set).',
    'ทดสอบสร้างแคปชั่น': 'Test Caption Generation',
    'คืนค่าตัวอย่างเริ่มต้น': 'Restore Default Sample',
    '📁 เลือกโฟลเดอร์ปลายทาง': '📁 Choose Output Folder',
    '🗑️ เคลียร์แคช (0)': '🗑️ Clear Cache (0)',
    'ยังไม่ได้เลือกโฟลเดอร์': 'No folder selected',
    'รูปคนรีวิว = เจนรูปคนถือสินค้าจากรูป Shopee ก่อน · ฉาก 1 = คลิปแรก · ฉาก 2 = คลิปต่อจากคลิปแรก': 'Presenter photo = generated before video · Scene 1 = clip 1 · Scene 2 = continuation clip',
    'จำนวนงาน Meta AI ที่รันพร้อมกัน (1–10 ช่อง)': 'Concurrent Meta AI jobs (1–10)',
    '1. Prompt วางแผน (ส่งพร้อมรูปสินค้า)': '1. Planning Prompt (with Product Image)',
    '2. Prompt ฉาก 1': '2. Scene 1 Prompt',
    '3. Prompt ฉาก 2': '3. Scene 2 Prompt',
    'คืนค่าเริ่มต้น (ตาม HAR)': 'Reset Defaults',
    '📂 ดึงค่าจากโฟลเดอร์เดิม': '📂 Import from Folder',
    'บันทึกค่าเป็น .json': 'Export Settings (.json)',
    'โหลดค่าจาก .json': 'Import Settings (.json)',
    'ข้อความการทำงานและ error ล่าสุด': 'Recent Activity & Error Logs',
    'ล้าง Log': 'Clear Log',
    'ล้างประวัติ': 'Clear History',
    'ทุกออเดอร์ที่เคยกดเริ่มทำ เรียงจากล่าสุด — ยังอยู่แม้ลบงานออกจากคิวแล้ว': 'All started orders sorted newest first (retained even if removed from queue).',
    'เลขออเดอร์': 'Order ID',
    'ชื่อสินค้า': 'Product Name',
    'เวลาเริ่มงาน': 'Started At',
    'ยังไม่มีประวัติ — งานจะขึ้นที่นี่เมื่อกดเริ่ม': 'No history yet — jobs appear here once started.',
    'แคปชั่น': 'Caption',
    'ชื่อคลิป': 'Clip Title',
    'คัดลอก': 'Copy',
    '✨ คิดใหม่ด้วย AI': '✨ Rewrite with AI',
    'ปิด': 'Close',
    '✏️ แก้ไข': '✏️ Edit',
    'ยกเลิก': 'Cancel',
    '⚠️ API ไม่ตอบสนองหรือเงินหมด': '⚠️ API Unreachable or Out of Credits',
    'API ไม่ตอบสนองหรือ เงินหมด ต้องการใช้แบบไม่ใช้ API หรือไม่': 'API is unreachable or out of credits. Switch to offline template mode?',
    'หยุดเพื่อตรวจสอบ API': 'Stop & Check API',
    'ใช้แบบไม่ใช้ API (เทมเพลตสำรอง)': 'Use Offline Template Fallback',
    'ต้องมีสิทธิ์': 'Requires permission',
    'และ': 'and',
    'ใช้ Selection & Prompt แบบ AI_Spite (กำหนดสไตล์/ตัวละคร/ฉาก/เสียง/ข้อความได้)': 'Use AI_Spite-style Selection & Prompt (customize style, character, scene, voice, and text)',
    'openrouter.ai · รวมหลายโมเดล': 'openrouter.ai · Multi-Model Hub',
    'gemini-2.5-flash (แนะนำ — เร็วและประหยัด)': 'gemini-2.5-flash (Recommended — Fast & Cost-effective)',
    'gemini-2.5-flash-lite (เบาและเร็วสุด)': 'gemini-2.5-flash-lite (Lightweight & Fastest)',
    'gemini-3.5-flash-lite (รุ่นใหม่ — เร็วและประหยัด)': 'gemini-3.5-flash-lite (New — Fast & Cost-effective)',
    'ใช้ชื่อแบบ': 'Use format',
    'ผู้ให้บริการ/โมเดล': 'provider/model',
    'ตามหน้า openrouter.ai/models': 'as listed on openrouter.ai/models',
    'เลือกโฟลเดอร์บนเครื่องเพื่อให้ระบบเซฟวิดีโอคู่กับไฟล์': 'Select a local folder to save videos alongside metadata files',
    '(เก็บแคปชั่นและลิงก์สินค้า) และดึงมาแสดงในหน้า': '(storing captions & product links) and display them in',
    'รอโพสต์': 'Ready to Post',
    '· คลิปที่โพสต์แล้วจะย้ายไปโฟลเดอร์': '· Posted clips move to folder',
    'และลบอัตโนมัติหลัง 24 ชม.': 'and auto-delete after 24 hrs.',
    'ใส่': 'Use',
    '{{ชื่อสินค้า}}': '{{product_name}}',
    'แทนตำแหน่งชื่อสินค้า': 'as placeholder for product name',
    '{{ลิงก์สินค้า}}': '{{product_link}}',
    'แทนตำแหน่งลิงก์สินค้า': 'as placeholder for product link',
    'แต่ละช่องจะเปิด/ใช้แท็บ': 'Each slot opens/reuses a separate',
    'แยกกันคนละแท็บอัตโนมัติ (พอได้ฉาก 2 แล้วปลดล็อกแท็บไปเริ่มงานถัดไปทันทีระหว่างรอรวมคลิป)': 'tab automatically (unlocking immediately after Scene 2 while merging)',
    'ระบบจะบันทึกไฟล์': 'Settings are automatically saved to',
    '(รวมโมเดล, Prompt, AI API, Facebook API) ลงในโฟลเดอร์ที่เลือกไว้ให้อัตโนมัติทุกครั้งที่กดบันทึก — หาก Extension มีปัญหาหรือลงใหม่ สามารถกดดึงค่าจากโฟลเดอร์เดิมกลับมาใช้ได้ทันที': '(models, prompts, AI API, Facebook API) in your chosen folder on every save so you can restore them anytime.',
    'ลิงก์สินค้า': 'Product Link',
  };

  const PLACEHOLDER_DICT = {
    'วางโค้ดที่ได้รับ': 'Paste your access code',
    'วางลิงก์ Shopee — วางหลายลิงก์ได้ ระบบแยกให้เอง': 'Paste Shopee URLs (multiple links supported)',
    'ค้นหาชื่อสินค้า / เลขออเดอร์': 'Search product name or order ID',
    'ค้นหาเลขออเดอร์ / ชื่อสินค้า / ลิงก์': 'Search order ID, product name, or link',
    'เช่น 102938475610293': 'e.g. 102938475610293',
    'เช่น เน้นโทนอบอุ่น หรือระบุจุดที่อยากให้พูดเพิ่ม...': 'e.g. Warm tone or specific highlights to mention...',
    'วางตัวอย่างแคปชั่นที่อยากให้ AI เขียนตาม...': 'Paste a sample caption for the AI to follow...',
    'วางแผนสร้างคลิป AI โฆษณาความยาว 20 วิ 2 ฉากต่อกัน ขนาดวิดีโอ 9:16 เสียงภาษาไทย ฉากแรกอย่าพึ่งมีป้ายขึ้น ให้ไปขึ้นท้ายฉาก 2\nสินค้า : {{ลิงก์สินค้า}}\n{{ชื่อสินค้า}}\n\nวางแผนเฉยๆ อย่าพึ่งทำคลิป': 'Plan a 20s 2-scene AI ad video (9:16, Thai audio). No text banner in Scene 1; show CTA banner at end of Scene 2.\nProduct: {{ลิงก์สินค้า}}\n{{ชื่อสินค้า}}\n\nPlan only, do not generate yet.',
    'สร้างวิดีโอฉาก 1 ตามแผนข้างบนได้เลย ขนาดวิดีโอ 9:16 เสียงพูดภาษาไทย ขอแบบสมเหตุสมผลกับสินค้าในรูป': 'Generate Scene 1 video following the plan above (9:16, Thai narration, realistic product usage).',
    'สร้างวิดีโอฉาก 2 ต่อจากฉาก 1 ตามแผนข้างบนได้เลย สินค้าตัวเดิม ฉากเดิม ตัวละครเดิม ขนาดวิดีโอ 9:16 เสียงพูดภาษาไทย วิดีโอสถานการณ์ควรต่อจากฉากที่ 1 ส่วนท้ายคลิปขึ้นป้ายข้อความตามแผน': 'Generate Scene 2 continuing from Scene 1 (same product, scene, character, 9:16, Thai narration, end with CTA banner).',
  };

  const origText = new WeakMap();
  const origPh = new WeakMap();
  let lang = localStorage.getItem(STORAGE_KEY) === 'th' ? 'th' : 'en';
  let applying = false;

  function translateTree(root) {
    applying = true;
    try {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const tag = node.parentElement?.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEXTAREA') continue;
        if (!origText.has(node)) origText.set(node, node.nodeValue);
        const raw = origText.get(node);
        const trimmed = raw.trim();
        if (!trimmed) continue;
        if (lang === 'en' && DICT[trimmed]) {
          node.nodeValue = raw.replace(trimmed, DICT[trimmed]);
        } else if (lang === 'th') {
          node.nodeValue = raw;
        }
      }
      root.querySelectorAll('input[placeholder], textarea[placeholder]').forEach((el) => {
        if (!origPh.has(el)) origPh.set(el, el.getAttribute('placeholder') || '');
        const rawPh = origPh.get(el);
        el.setAttribute('placeholder', lang === 'en' && PLACEHOLDER_DICT[rawPh] ? PLACEHOLDER_DICT[rawPh] : rawPh);
      });
    } finally {
      applying = false;
    }
  }

  function applyLang(next) {
    lang = next === 'th' ? 'th' : 'en';
    localStorage.setItem(STORAGE_KEY, lang);
    document.documentElement.lang = lang;
    translateTree(document.body);
    const th = document.getElementById('vso-lang-th');
    const en = document.getElementById('vso-lang-en');
    if (th && en) {
      th.style.background = lang === 'th' ? '#4f46e5' : 'transparent';
      th.style.color = lang === 'th' ? '#ffffff' : '#94a3b8';
      en.style.background = lang === 'en' ? '#4f46e5' : 'transparent';
      en.style.color = lang === 'en' ? '#ffffff' : '#94a3b8';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const bar = document.querySelector('.appbar');
    if (bar && !document.getElementById('vso-lang-toggle')) {
      const toggle = document.createElement('div');
      toggle.id = 'vso-lang-toggle';
      toggle.style.cssText = 'display:inline-flex;background:rgba(15,23,42,.5);border:1px solid rgba(148,163,184,.3);border-radius:8px;padding:2px;gap:2px;margin-left:auto;';
      toggle.innerHTML =
        '<button type="button" id="vso-lang-th" style="border:none;padding:4px 9px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">TH</button>' +
        '<button type="button" id="vso-lang-en" style="border:none;padding:4px 9px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">ENG</button>';
      bar.appendChild(toggle);
      document.getElementById('vso-lang-th').addEventListener('click', () => applyLang('th'));
      document.getElementById('vso-lang-en').addEventListener('click', () => applyLang('en'));
    }
    applyLang(lang);
    new MutationObserver(() => {
      if (!applying && lang === 'en') translateTree(document.body);
    }).observe(document.body, { childList: true, subtree: true });
  });
})();

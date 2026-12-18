(() => {
  const STORAGE_KEY = 'vsoai_web_ui_lang';

  const DICT = {
    'ข้ามไปเนื้อหาหลัก': 'Skip to main content',
    'ลิงก์ Shopee → คลิปรีวิว Google Flow 10+10 วิ': 'Shopee Link → 10+10s Google Flow Review Video',
    'สร้างวิดีโอ': 'Create Video',
    'ตั้งค่า': 'Settings',
    'กำลังตรวจ extension…': 'Checking extension…',
    'เปิดแท็บ Flow': 'Open Flow Tab',
    'ลิงก์สินค้า Shopee — วางได้หลายลิงก์ (บรรทัดละลิงก์ หรือข้อความแชร์จากแอป) ระบบดึงรายละเอียดให้ทันที แล้วกดเริ่มเมื่อพร้อม': 'Shopee Product Links — paste one or more URLs per line to fetch details and queue generation',
    '＋ เพิ่มเข้าคิว': '+ Add to Queue',
    'คิวงาน': 'Job Queue',
    '▶ เริ่มทั้งหมด': '▶ Start All',
    '↻ ลองใหม่ที่ไม่สำเร็จ': '↻ Retry Failed',
    'หยุดคิว': 'Pause Queue',
    'ยังไม่มีงาน': 'No jobs in queue',
    'วางลิงก์สินค้า Shopee ด้านบน แล้วกด "เพิ่มเข้าคิว"': 'Paste Shopee product links above and click "Add to Queue"',
    'เชื่อม Google Flow (extension)': 'Connected to Google Flow (extension)',
    'การทำงาน': 'Execution',
    'จำนวนงานที่รันพร้อมกัน': 'Concurrency',
    'ทุกงานใช้แท็บ Flow เดียวกัน': 'All jobs share the active Flow tab',
    'บันทึก': 'Save',
    'Prompt แต่ละฉาก': 'Scene Prompts',
    'ฉาก 1 = คลิปแรก 10 วิ (Omni Flash + รูปสินค้า) · ฉาก 2 = คลิปต่อ 10 วิ (ต่อจากคลิปแรก) — งานที่เริ่มสร้างคลิปไปแล้วจะใช้ prompt เดิมของมัน': 'Scene 1 = Initial 10s clip · Scene 2 = Continuation 10s clip (active jobs keep their original prompt)',
    'ล้าง Log': 'Clear Log',
    'VSO_ai สั่งงาน Flow ผ่าน extension': 'VSO_ai controls Google Flow via the extension',
    'ใน Chrome Profile ที่ล็อกอิน Flow ไว้ — ใช้กับ flow.google.com เท่านั้น ไม่ยุ่งกับ Shopee หรือเว็บอื่น': 'in the Chrome Profile signed into Flow — used only on flow.google.com, never touches Shopee or other sites',
    'เปิด Chrome ด้วย Profile ที่จะใช้ แล้วไปที่': 'Open Chrome with your target profile and go to',
    'เปิด': 'Enable',
    '(มุมขวาบน) แล้วกด': '(top right) then click',
    'เลือกโฟลเดอร์': 'Select Folder',
    'เปิด flow.google.com ใน Profile นั้นและล็อกอิน — สถานะมุมขวาบนจะเป็นสีเขียว': 'Open flow.google.com in that profile and sign in — the top-right status will turn green',
    'ถ้ามีการอัปเดตไฟล์ extension ให้กด Reload ที่การ์ด extension ใน': 'If the extension files are updated, click Reload on the extension card in',
    'ใส่รายละเอียดสินค้าต่อท้าย prompt อัตโนมัติ': 'Auto-append product details to prompt',
    '(ถ้า prompt มี': '(if prompt contains',
    'จะใส่ตรงนั้นแทน)': 'it will be inserted there instead)',
  };

  const origText = new WeakMap();
  let lang = localStorage.getItem(STORAGE_KEY) === 'th' ? 'th' : 'en';

  function translateTree(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const tag = node.parentElement?.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE') continue;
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
  }

  function applyLang(next) {
    lang = next === 'th' ? 'th' : 'en';
    localStorage.setItem(STORAGE_KEY, lang);
    document.documentElement.lang = lang;
    translateTree(document.body);
    const th = document.getElementById('vsoweb-lang-th');
    const en = document.getElementById('vsoweb-lang-en');
    if (th && en) {
      th.style.background = lang === 'th' ? '#4f46e5' : 'transparent';
      th.style.color = lang === 'th' ? '#ffffff' : '#94a3b8';
      en.style.background = lang === 'en' ? '#4f46e5' : 'transparent';
      en.style.color = lang === 'en' ? '#ffffff' : '#94a3b8';
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const bar = document.querySelector('.appbar');
    if (bar && !document.getElementById('vsoweb-lang-toggle')) {
      const toggle = document.createElement('div');
      toggle.id = 'vsoweb-lang-toggle';
      toggle.style.cssText = 'display:inline-flex;background:rgba(15,23,42,.5);border:1px solid rgba(148,163,184,.3);border-radius:8px;padding:2px;gap:2px;margin-left:auto;';
      toggle.innerHTML =
        '<button type="button" id="vsoweb-lang-th" style="border:none;padding:4px 9px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">TH</button>' +
        '<button type="button" id="vsoweb-lang-en" style="border:none;padding:4px 9px;border-radius:6px;font-size:11px;font-weight:700;cursor:pointer;">ENG</button>';
      bar.appendChild(toggle);
      document.getElementById('vsoweb-lang-th').addEventListener('click', () => applyLang('th'));
      document.getElementById('vsoweb-lang-en').addEventListener('click', () => applyLang('en'));
    }
    applyLang(lang);
  });
})();

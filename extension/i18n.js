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
    'อนุญาตเข้าถึงโฟลเดอร์': 'Grant Folder Access',
    '⬆ อัปโหลดวิดีโอ (เข้าคลัง)': '⬆ Upload Videos to Library',
    '🚀 เปิด Slide-bar โพสต์วิดีโอ': '🚀 Open Post Sidebar',
    '📦 คลังวิดีโอ': '📦 Video Library',
    '🚀 โพสต์หลายเพจพร้อมกัน': '🚀 Multi-Page Post',
    '🎲 ส่งเข้าเพจอัตโนมัติ': '🎲 Auto-Assign Pages',
    'เลือกทั้งหมด': 'Select All',
    'ยังไม่มีคลิปในหมวดนี้': 'No clips in this category',
    'ตารางโพสต์': 'Post Schedule',
    'เลือก 0 คลิป': '0 clips selected',
    '📌 ส่งเข้าเพจนี้': '📌 Assign to This Page',
    'หรือ': 'or',
    '🎲 สุ่มเข้าทุกเพจ': '🎲 Distribute Randomly',
    '🚀 โพสต์': '🚀 Post',
    '↩ ส่งกลับคลัง': '↩ Move to Library',
    '✨ คิดแคปชั่นใหม่': '✨ Regenerate Caption',
    '🗑 ลบ': '🗑 Delete',
    'ตัวอย่างวิดีโอ': 'Video Preview',
    '＋ เพิ่มเพจ Facebook': '+ Add Facebook Page',
    '＋ เพิ่มเพจ': '+ Add Page',
    'ทดสอบ Token': 'Test Token',
    'เพจที่เชื่อมอยู่': 'Connected Pages',
    'การโพสต์': 'Posting Settings',
    'ระยะห่างระหว่างคลิปในเพจเดียวกัน (นาที)': 'Interval Between Posts per Page (minutes)',
    'จัดการไฟล์วิดีโอหลังโพสต์สำเร็จ': 'Post-Publish File Handling',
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
    'แคปชั่น': 'Caption',
    'ชื่อคลิป': 'Clip Title',
    'คัดลอก': 'Copy',
    '✨ คิดใหม่ด้วย AI': '✨ Rewrite with AI',
    'ปิด': 'Close',
    '✏️ แก้ไข': '✏️ Edit',
    'ยกเลิก': 'Cancel',
  };

  const PLACEHOLDER_DICT = {
    'วางโค้ดที่ได้รับ': 'Paste your access code',
    'วางลิงก์ Shopee — วางหลายลิงก์ได้ ระบบแยกให้เอง': 'Paste Shopee URLs (multiple links supported)',
    'ค้นหาชื่อสินค้า / เลขออเดอร์': 'Search product name or order ID',
    'ค้นหาเลขออเดอร์ / ชื่อสินค้า / ลิงก์': 'Search order ID, product name, or link',
  };

  const origText = new WeakMap();
  const origPh = new WeakMap();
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
    root.querySelectorAll('input[placeholder], textarea[placeholder]').forEach((el) => {
      if (!origPh.has(el)) origPh.set(el, el.getAttribute('placeholder') || '');
      const rawPh = origPh.get(el);
      if (lang === 'en' && PLACEHOLDER_DICT[rawPh]) {
        el.setAttribute('placeholder', PLACEHOLDER_DICT[rawPh]);
      } else if (lang === 'th') {
        el.setAttribute('placeholder', rawPh);
      }
    });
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
  });
})();

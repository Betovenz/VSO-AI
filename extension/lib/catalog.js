// Creative direction & text mode catalog ported verbatim from AI_Spite (read-only ref).

export const TEXT_MODES = [
  { id: "withText", label: "มีข้อความ (AI คิดหัวข้อโฆษณา)" },
  { id: "noText", label: "ไม่มีข้อความ (สร้าง Storyboard ไม่มีข้อความ)" },
];
export const DEFAULT_TEXT_MODE = "withText";

export const STYLE_OPTIONS = {
  videoStyle: [
    ["default", "AI เลือกให้"],
    ["silent-product", "ถือสินค้า (ไม่พูด)"],
    ["factory-line", "โรงงานผลิต"],
    ["department-store", "ห้างสรรพสินค้า"],
    ["department-store-holding", "ถือสินค้าในห้างสรรพสินค้า"],
    ["warehouse", "โกดัง"],
    ["warehouse-holding", "ถือสินค้าในโกดัง"],
    ["dance", "เต้น"],
    ["beach", "ทะเล"],
    ["summer", "Summer"],
    ["songkran", "สงกรานต์"],
    ["sampheng", "ตลาดสำเพ็ง"],
    ["fancy", "ของลอย"],
    ["authentic", "ใช้งานจริง"],
    ["promotional", "โปรโมท"],
    ["bobblehead", "หัวโต"],
    ["review", "ถือสินค้า"],
    ["live-commerce", "ไลฟ์สด"],
    ["cgi-giant", "CGI สินค้ายักษ์"],
    ["cartoon-3d", "การ์ตูน 3D"],
    ["asmr", "ASMR"],
    ["luxury", "Luxury"],
    ["vlog", "Vlog"],
    ["reaction", "Reaction"],
    ["model", "นายแบบ"],
    ["influencer", "อินฟลูฯ"],
    ["macro", "เนื้อสัมผัส"],
    ["unboxing", "แกะกล่อง"],
    ["mirror-selfie", "หน้ากระจก"],
    ["fashion", "แฟชั่น"],
    ["beauty", "บิวตี้"],
    ["shoes", "รองเท้า"],
    ["furniture", "ของใหญ่"],
    ["tools", "เครื่องมือ"],
  ],
  character: [
    ["young-woman", "สาวสวยยิ้มแย้ม"],
    ["young-man", "หนุ่มหล่อมั่นใจ"],
    ["middle-woman", "ผู้หญิงวัยกลางคน"],
    ["middle-man", "ผู้ชายวัยกลางคน"],
    ["cheerful-girl", "เด็กสาวร่าเริง"],
    ["energetic-guy", "เด็กหนุ่มกระตือรือร้น"],
    ["professional-woman", "นักธุรกิจหญิง"],
    ["professional-man", "นักธุรกิจชาย"],
    ["friendly-mom", "แม่บ้านอบอุ่น"],
    ["cool-dad", "พ่อบ้านเท่ๆ"],
    ["trendy-teen-girl", "วัยรุ่นหญิงทันสมัย"],
    ["trendy-teen-boy", "วัยรุ่นชายทันสมัย"],
    ["elder-woman", "ผู้หญิงสูงวัย"],
    ["elder-man", "ผู้ชายสูงวัย"],
    ["influencer", "อินฟลูเอนเซอร์"],
  ],
  background: [
    ["living-room", "ห้องนั่งเล่นสบายๆ แสงธรรมชาติ"],
    ["garden", "สวนหลังบ้าน บรรยากาศร่มรื่น"],
    ["cafe", "ร้านกาแฟน่านั่ง"],
    ["bedroom", "ห้องนอนอบอุ่น"],
    ["balcony", "ระเบียงบ้าน วิวสวย"],
    ["kitchen", "ครัวสะอาด สว่าง"],
    ["office", "ออฟฟิศทันสมัย"],
    ["beach", "ริมชายหาด ฟ้าสวย"],
    ["park", "สวนสาธารณะ ท้องฟ้าใส"],
    ["shopping-mall", "ห้างสรรพสินค้า"],
    ["rooftop", "ดาดฟ้าวิวเมือง"],
    ["studio", "สตูดิโอถ่ายรูป"],
    ["restaurant", "ร้านอาหารหรูหรา"],
    ["gym", "ฟิตเนสสมัยใหม่"],
    ["library", "ห้องสมุดเงียบสงบ"],
    ["home-office-minimal", "โฮมออฟฟิศสไตล์มินิมอล"],
    ["modern-living", "ห้องรับแขกโมเดิร์น"],
    ["japanese-workspace", "ห้องทำงานสไตล์ญี่ปุ่น"],
    ["reading-corner", "มุมอ่านหนังสือริมหน้าต่าง"],
    ["vintage-cafe", "คาเฟ่วินเทจบรรยากาศดี"],
    ["loft-kitchen", "ห้องครัวโมเดิร์นสไตล์ลอฟท์"],
    ["minimal-bedroom", "ห้องนอนมินิมอลสีขาว"],
    ["poolside-resort", "ริมสระน้ำบรรยากาศรีสอร์ท"],
    ["white-sand-beach", "หาดทรายขาวน้ำทะเลใส"],
    ["mountain-view", "ภูเขาวิวสวย"],
    ["forest", "ป่าไม้บรรยากาศร่มรื่น"],
    ["flower-garden", "สวนดอกไม้สีสันสดใส"],
    ["showroom", "โชว์รูมสินค้าทันสมัย"],
    ["luxury-hotel", "โรงแรมหรูบรรยากาศดี"],
    ["spa", "สปาผ่อนคลาย"],
  ],
  speakingStyle: [
    ["Enthusiastic", "ตื่นเต้น"],
    ["Professional", "มืออาชีพ"],
    ["Friendly", "เป็นมิตร"],
    ["Energetic", "มีพลัง"],
    ["Calm", "สงบ"],
    ["Persuasive", "โน้มน้าว"],
    ["Humorous", "ตลกขบขัน"],
    ["Informative", "ให้ข้อมูล"],
    ["Dramatic", "ดราม่า"],
    ["Casual", "สบายๆ"],
    ["Rapper", "แร็พเปอร์"],
  ],
  voiceType: [
    ["male-teen", "ชายวัยรุ่น"],
    ["male-young", "ชายหนุ่ม"],
    ["male-adult", "ชายวัยกลางคน"],
    ["male-elder", "ชายสูงอายุ"],
    ["male-deep", "ชายเสียงทุ้ม"],
    ["male-high", "ชายเสียงสูง"],
    ["male-energetic", "ชายกระตือรือร้น"],
    ["male-calm", "ชายเสียงนุ่มสุขุม"],
    ["male-presenter", "พิธีกรชาย"],
    ["male-narrator", "นักพากย์ชาย"],
    ["female-teen", "หญิงวัยรุ่น"],
    ["female-young", "หญิงสาว"],
    ["female-adult", "หญิงวัยกลางคน"],
    ["female-elder", "หญิงสูงอายุ"],
    ["female-sweet", "หญิงเสียงหวาน"],
    ["female-clear", "หญิงเสียงใส"],
    ["female-energetic", "หญิงกระตือรือร้น"],
    ["female-soft", "หญิงเสียงนุ่มนวล"],
    ["female-presenter", "พิธีกรหญิง"],
    ["female-narrator", "นักพากย์หญิง"],
  ],
  speechContentStyle: [
    ["promo-explain", "สายบอกโปร"],
    ["decision-push", "เน้นการตัดสินใจ"],
    ["product-story", "เล่าสินค้า"],
    ["detailed", "พูดรายละเอียด"],
    ["isan", "พูดอีสาน"],
  ],
};

export const DIRECTION_FIELDS = [
  ["videoStyle", "Video Style"],
  ["character", "Character"],
  ["background", "Background"],
  ["speakingStyle", "Speaking Style"],
  ["voiceType", "ลักษณะเสียง"],
  ["speechContentStyle", "สไตล์บทพูด"],
];

export const DIR_BLANK = {
  videoStyle: "",
  character: "",
  background: "",
  speakingStyle: "",
  voiceType: "",
  speechContentStyle: "",
};

export const CUSTOM_PREFIX = "custom:";
export const MAX_CUSTOM_DIRECTION_LEN = 300;

export function isCustomValue(v) {
  return typeof v === "string" && v.startsWith(CUSTOM_PREFIX);
}

export function customValueText(v) {
  return isCustomValue(v) ? v.slice(CUSTOM_PREFIX.length).trim() : "";
}

export function styleLabel(field, id) {
  if (isCustomValue(id)) return customValueText(id);
  const hit = (STYLE_OPTIONS[field] || []).find(([key]) => key === id);
  return hit ? hit[1] : id;
}

export function directionOptions(field) {
  const opts = (STYLE_OPTIONS[field] || []).filter(([key]) => !(field === "videoStyle" && key === "default"));
  return [["", "AI เลือกให้"], ...opts, ["__custom__", "✎ กำหนดเอง…"]];
}

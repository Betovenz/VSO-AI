// Video models offered in Settings. Each model needs two things: a clip-1 model
// that takes the product image (R2V), and a way to continue clip 1 into clip 2.
//
//   continuation "edit"   jIps6 abra_edit on clip 1 frames 0..seconds*24
//                         (Flow 131169 Full Step.har — the guide's Omni Flash path)
//   continuation "extend" rqZuUc scene + fZytfe with Flow's Extend model
//                         (AI_Spite, extended2.har / extended3.har)

export const VIDEO_MODELS = [
  {
    id: "veo_3_1_r2v_lite_low_priority",
    label: "Veo 3.1 Lite 8s (ฟรี 0 เครดิต · รูปสินค้า)",
    clip1Model: "veo_3_1_r2v_lite_low_priority",
    seconds: 8,
    continuation: "r2v",
    clip2Model: "veo_3_1_r2v_lite_low_priority",
    note: "โมเดล 0 เครดิต (8+8 วิ — ใช้รูปสินค้าสร้างทั้ง 2 คลิปแล้วนำมาต่อกัน)",
  },
  {
    id: "veo_3_1_r2v_lite",
    label: "Veo 3.1 Lite 8s (ใช้เครดิต · รูปสินค้า)",
    clip1Model: "veo_3_1_r2v_lite",
    seconds: 8,
    continuation: "r2v",
    clip2Model: "veo_3_1_r2v_lite",
    note: "โมเดลใช้เครดิต (8+8 วิ — เร็วกว่า ใช้รูปสินค้าสร้างทั้ง 2 คลิปแล้วนำมาต่อกัน)",
  },
];

export const DEFAULT_VIDEO_MODEL = VIDEO_MODELS[0].id;

export function videoModel(id) {
  return VIDEO_MODELS.find((m) => m.id === id) || VIDEO_MODELS[0];
}

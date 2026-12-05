// Publish Facebook Page Reels via Meta Graph API v21.0 (3-phase upload).

const GRAPH_VERSION = "v21.0";

export async function testPageConnection({ pageId, pageToken }) {
  const id = String(pageId || "").trim();
  const token = String(pageToken || "").trim();
  if (!id || !token) throw new Error("กรุณากรอก Page ID และ Page Access Token");

  // Asking for access_token with a USER token returns this page's Page Access
  // Token. Posting videos needs the page token: a user token fails with
  // "(#200) Subject does not have permission to post videos on this target".
  const base = `https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(id)}`;
  let resp = await fetch(`${base}?fields=id,name,access_token&access_token=${encodeURIComponent(token)}`);
  let data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.error) {
    // A page token itself cannot read the access_token field on some setups: retry plainly.
    resp = await fetch(`${base}?fields=id,name&access_token=${encodeURIComponent(token)}`);
    data = await resp.json().catch(() => ({}));
  }
  if (!resp.ok || data.error) {
    throw new Error(data?.error?.message || `Facebook API HTTP ${resp.status}`);
  }
  const pageOnlyToken = String(data.access_token || "").trim() || token;
  const meResp = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/me?fields=id,name&access_token=${encodeURIComponent(pageOnlyToken)}`);
  const meData = await meResp.json().catch(() => ({}));
  if (meResp.ok && meData?.id && meData.id !== data.id) {
    throw new Error(`Token นี้เป็นของ "${meData.name || meData.id}" (${meData.id}) ไม่ตรงกับเพจ "${data.name || id}" (${id}) — ต้องใช้ Page Access Token ของเพจนี้โดยตรง หรือใช้ User Token`);
  }
  return { id: data.id, name: data.name || id, pageToken: pageOnlyToken, exchanged: pageOnlyToken !== token };
}

export async function publishReel({ pageId, pageToken, videoBlob, caption, scheduledUnixSec = null }) {
  const id = String(pageId || "").trim();
  const token = String(pageToken || "").trim();
  if (!id || !token) throw new Error("ยังไม่ได้ตั้งค่า Facebook Page ID หรือ Page Access Token");
  if (!videoBlob || !videoBlob.size) throw new Error("ไม่พบไฟล์วิดีโอสำหรับอัปโหลด");

  // 1. Start upload session
  const startForm = new URLSearchParams({
    upload_phase: "start",
    access_token: token,
  });
  const startResp = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(id)}/video_reels`, {
    method: "POST",
    body: startForm,
  });
  const startData = await startResp.json().catch(() => ({}));
  if (!startResp.ok || startData.error || !startData.video_id || !startData.upload_url) {
    throw new Error(startData?.error?.message || `เริ่มอัปโหลด Reel ไม่สำเร็จ (HTTP ${startResp.status})`);
  }

  // 2. Binary upload to rupload.facebook.com
  const uploadResp = await fetch(startData.upload_url, {
    method: "POST",
    headers: {
      Authorization: `OAuth ${token}`,
      offset: "0",
      file_size: String(videoBlob.size),
    },
    body: videoBlob,
  });
  const uploadData = await uploadResp.json().catch(() => ({}));
  if (!uploadResp.ok || uploadData.error || uploadData.success === false) {
    throw new Error(uploadData?.error?.message || `อัปโหลดไฟล์วิดีโอไม่สำเร็จ (HTTP ${uploadResp.status})`);
  }

  // 3. Finish & publish (or schedule on Meta servers)
  const finishParams = new URLSearchParams({
    upload_phase: "finish",
    video_id: startData.video_id,
    video_state: scheduledUnixSec ? "SCHEDULED" : "PUBLISHED",
    description: String(caption || ""),
    access_token: token,
  });
  if (scheduledUnixSec) {
    finishParams.set("scheduled_publish_time", String(Math.floor(scheduledUnixSec)));
  }

  const finishResp = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${encodeURIComponent(id)}/video_reels`, {
    method: "POST",
    body: finishParams,
  });
  const finishData = await finishResp.json().catch(() => ({}));
  if (!finishResp.ok || finishData.error || finishData.success === false) {
    throw new Error(finishData?.error?.message || `เผยแพร่ Reel ไม่สำเร็จ (HTTP ${finishResp.status})`);
  }

  return {
    videoId: startData.video_id,
    scheduledAt: scheduledUnixSec ? scheduledUnixSec * 1000 : null,
  };
}

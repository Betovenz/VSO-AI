// Spreading clips over Facebook pages. Pure functions, so they can be tested
// without the browser.

/** Clips still waiting in a page (posted clips leave the folder for trash/). */
export function pageLoads(items, pages) {
  const loads = new Map(pages.map((p) => [p.id, 0]));
  for (const it of items) {
    const id = it.fbPageId || "";
    if (loads.has(id)) loads.set(id, loads.get(id) + 1);
  }
  return loads;
}

/** The page with the fewest waiting clips; ties are broken at random. */
export function pickLeastLoaded(pages, loads, random = Math.random) {
  if (!pages.length) return null;
  const min = Math.min(...pages.map((p) => loads.get(p.id) || 0));
  const tied = pages.filter((p) => (loads.get(p.id) || 0) === min);
  return tied[Math.floor(random() * tied.length)] || tied[0];
}

/** One page per clip, keeping the pages as even as possible. `loads` is updated. */
export function assignBalanced(count, pages, loads, random = Math.random) {
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const page = pickLeastLoaded(pages, loads, random);
    if (!page) break;
    loads.set(page.id, (loads.get(page.id) || 0) + 1);
    out.push(page);
  }
  return out;
}

/** Library clips the auto mode may send: made on the create page and captioned.
 *  Clips uploaded from the computer are always sent by hand. */
export function isAutoAssignable(item) {
  return !item.fbPageId
    && item.source !== "uploaded"
    && (item.status || "ready") === "ready"
    && Boolean(String(item.caption || "").trim());
}

/** Ready clips of each chosen page, oldest first, at most `perPage` each. */
export function pickClipsForPages(items, pageIds, perPage) {
  const n = Math.max(1, Math.min(10, Math.round(Number(perPage)) || 1));
  const out = [];
  for (const id of pageIds) {
    const ready = items
      .filter((it) => (it.fbPageId || "") === id && (it.status || "ready") === "ready" && String(it.caption || "").trim())
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0))
      .slice(0, n);
    out.push(...ready);
  }
  return out;
}

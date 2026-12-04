// Build-time sparklines for Explore cards: the same headline series a featured card would show,
// from one page of the newest rows, at most 60 points rounded to 3 significant figures.
import { summarize } from "./insights.js";
import { roundSig } from "./discover.js";

/** rows -> { label, from, to, points } or { skip: reason }. Pure; exported for tests. */
export function sparkFrom(rows, { maxPoints = 60 } = {}) {
  if (!rows?.records?.length) return { skip: "no rows" };
  // Judge the rows we have (the newest page), and say so via from/to; never claims beyond them.
  const s = summarize({ ...rows, total: rows.records.length }, { maxPoints });
  if (!s) return { skip: "no chartable series" };
  if (s.kind !== "time") return { skip: `not a time series (${s.kind})` };
  const pts = s.points.filter((p) => Number.isFinite(p.y));
  if (pts.length < 3) return { skip: "fewer than 3 points" };
  return { label: s.seriesName || "", from: pts[0].label, to: pts.at(-1).label, points: pts.map((p) => roundSig(p.y)) };
}

/**
 * Cache from the previous build's sparks.json: reuse an entry (a sparkline or a recorded skip)
 * only when the dataset's catalogue lastUpdatedAt is unchanged. Failed fetches are never cached.
 * Returns { spark } | { skip } | null (fetch it). Pure; exported for tests.
 */
export function fromCache(prev, d) {
  if (!prev || !d.updated) return null;
  const s = prev.sparks?.[d.id];
  if (s?.updated && s.updated === d.updated && Array.isArray(s.points)) return { spark: s };
  const k = prev.skips?.[d.id];
  if (k?.updated && k.updated === d.updated) return { skip: k.skip };
  return null;
}

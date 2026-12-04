// Build-time sparklines for Explore cards: the same headline series a featured card would show,
// from one page of the newest rows, at most 60 points rounded to 3 significant figures.
import { summarize } from "./insights.js";
import { roundSig } from "./discover.js";
import { recordRoles, countOverTime } from "./recordstats.js";
import { detectWide } from "./parse.js";

/** rows -> { label, from, to, points } or { skip: reason }. Pure; exported for tests. */
export function sparkFrom(rows, { maxPoints = 60 } = {}) {
  if (!rows?.records?.length) return { skip: "no rows" };
  // Judge the rows we have (the newest page), and say so via from/to; never claims beyond them.
  const s = summarize({ ...rows, total: rows.records.length }, { maxPoints });
  if (!s || s.kind !== "time") return recordSpark(rows, { maxPoints }) || (s ? { skip: `not a time series (${s.kind})` } : { skip: "no chartable series" });
  const pts = s.points.filter((p) => Number.isFinite(p.y));
  if (pts.length < 3) return { skip: "fewer than 3 points" };
  return { label: s.seriesName || "", from: pts[0].label, to: pts.at(-1).label, points: pts.map((p) => roundSig(p.y)) };
}

/**
 * Record tables (no measure, but a date column): records per month/year counted from the page,
 * flagged `counted` so the card can say so. null if there's no date to count by.
 */
export function recordSpark(rows, { maxPoints = 60 } = {}) {
  if (detectWide(rows.fields)) return null;
  const roles = recordRoles(rows.records, rows.fields);
  const d = roles.dates[0];
  if (!d) return null;
  const c = countOverTime(rows.records, d.id, { colGrain: d.grain, grain: d.grain === "year" ? "year" : undefined });
  if (!c) return null;
  // Drop a partial newest bin: it would look like a collapse.
  const pts = (c.partialLast ? c.points.slice(0, -1) : c.points).slice(-maxPoints);
  if (pts.length < 3) return null;
  return { label: `Records per ${c.grain === "day" ? "day" : c.grain} (counted)`, from: pts[0].label, to: pts.at(-1).label, points: pts.map((p) => roundSig(p.y)), counted: true };
}
// Skip reasons from before record tables were counted: those datasets are tried again once.
const STALE_SKIP = /^(no chartable series|not a time series)/;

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
  if (k?.updated && k.updated === d.updated && !(STALE_SKIP.test(k.skip) && !k.v2)) return { skip: k.skip };
  return null;
}

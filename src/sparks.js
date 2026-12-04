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

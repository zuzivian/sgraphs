// Pure, tested helpers that turn loaded rows into a featured-card summary and a factual caption.
// Rule: a caption only states something the plotted numbers show; when in doubt, say less.
import { inferSpec, buildSeries, detectWide, wideToLong, guessUnit, humanize, formatNumber } from "./parse.js";

const HEADLINE = /^(total|all|overall)\b/i;

/**
 * Build a compact card summary from parsed rows ({records, fields, total}).
 * Returns null when the data can't honestly be summarised (no chartable spec, nothing plotted,
 * or only part of the dataset was loaded).
 */
export function summarize({ records, fields, total }, { maxPoints = 120, maxBars = 12 } = {}) {
  if (!records?.length || !fields?.length) return null;
  if (Number.isFinite(total) && total > records.length) return null; // partial data: no claims
  let recs = records, flds = fields, labelField = null;
  const wide = detectWide(fields);
  if (wide) { recs = wideToLong(records, wide); flds = ["period", "series", "value"]; labelField = wide.labelField; }
  const spec = inferSpec(recs, flds);
  if (!spec) return null;

  // One series per card: a headline row ("Total", "All …") if present, else the first one seen.
  let seriesName = "";
  if (spec.series) {
    const names = [];
    for (const r of recs) { const n = String(r[spec.series] ?? ""); if (!names.includes(n)) names.push(n); }
    seriesName = names.find((n) => HEADLINE.test(n.trim())) ?? names[0];
    recs = recs.filter((r) => String(r[spec.series] ?? "") === seriesName);
    spec.series = "";
  }
  const built = buildSeries(recs, spec, { maxSeries: 1, maxCategories: maxBars });
  const s = built.series[0];
  if (!s || s.points.length < 2) return null;
  let points = s.points.map((p) => ({ x: p.x, label: p.label, y: p.y }));
  if (points.length > maxPoints) points = downsample(points, maxPoints);
  return {
    kind: built.kind,
    grain: built.grain,
    xLabel: wide && spec.x === "period" ? "Period" : humanize(spec.x),
    yLabel: wide ? humanize(labelField) : humanize(spec.y),
    y: spec.y,
    agg: spec.agg,
    unit: wide ? guessUnit(seriesName) : guessUnit(spec.y),
    seriesName: wide || seriesName ? String(seriesName) : "",
    categories: built.kind === "category" ? s.points.length : undefined,
    points,
  };
}

/** Keep first/last and evenly spaced points, always including the max and min. */
export function downsample(points, n) {
  if (points.length <= n) return points.slice();
  const keep = new Set([0, points.length - 1]);
  let hi = 0, lo = 0;
  points.forEach((p, i) => { if (p.y > points[hi].y) hi = i; if (p.y < points[lo].y) lo = i; });
  keep.add(hi); keep.add(lo);
  const step = (points.length - 1) / (n - 1);
  for (let i = 0; keep.size < n && i < n; i++) keep.add(Math.round(i * step));
  return [...keep].sort((a, b) => a - b).map((i) => points[i]);
}

// ---------- caption maths ----------

/** Percentage change from the first to the last point; null on a zero/negative base. */
export function pctChange(points) {
  if (!points || points.length < 2) return null;
  const a = points[0], b = points[points.length - 1];
  if (!(a.y > 0) || !Number.isFinite(b.y)) return null;
  return { pct: ((b.y - a.y) / a.y) * 100, from: a, to: b };
}
export function extreme(points, which = "max") {
  if (!points?.length) return null;
  return points.reduce((best, p) => (which === "max" ? p.y > best.y : p.y < best.y) ? p : best);
}
const fmtPct = (p) => { const a = Math.abs(p); return a >= 10 ? Math.round(a).toString() : a.toFixed(1).replace(/\.0$/, ""); };
const fmtVal = (v, unit) => (unit === "%" ? `${formatNumber(v)}%` : unit === "S$" ? `S$${formatNumber(v)}` : formatNumber(v));
const RATE = /(rate|percent|pct|ratio|temperature|humidity|%)/i;

/**
 * Pick and render one caption. kind: auto | change | peak | low | latest | top.
 * Returns { kind, text } or null if the requested statement isn't supported by the points.
 */
export function caption(summary, kind = "auto") {
  if (!summary?.points?.length) return null;
  const { points, unit } = summary;
  if (summary.kind === "category") {
    if (kind !== "auto" && kind !== "top") return null;
    const top = extreme(points, "max");
    const n = summary.categories ?? points.length;
    return { kind: "top", text: `Highest of ${n} by ${summary.xLabel.toLowerCase()}: ${top.label} (${fmtVal(top.y, unit)})` };
  }
  if (kind === "auto") {
    const ch = pctChange(points);
    // "% change" of a rate or a temperature reads badly; describe its peak instead. Indices are fine.
    const rateLike = unit === "%" || RATE.test(`${summary.y} ${summary.seriesName}`);
    kind = !rateLike && ch && Math.abs(ch.pct) >= 1 ? "change" : "peak";
  }
  switch (kind) {
    case "change": {
      const ch = pctChange(points);
      if (!ch) return null;
      if (Math.abs(ch.pct) < 0.5) return { kind, text: `Little changed since ${ch.from.label}` };
      return { kind, text: `${ch.pct > 0 ? "Up" : "Down"} ${fmtPct(ch.pct)}% since ${ch.from.label}` };
    }
    case "peak": { const p = extreme(points, "max"); return { kind, text: `Peak: ${p.label} (${fmtVal(p.y, unit)})` }; }
    case "low": { const p = extreme(points, "min"); return { kind, text: `Low: ${p.label} (${fmtVal(p.y, unit)})` }; }
    case "latest": { const p = points[points.length - 1]; return { kind, text: `Latest: ${p.label} · ${fmtVal(p.y, unit)}` }; }
    default: return null;
  }
}

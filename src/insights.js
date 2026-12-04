// Pure, tested helpers that turn loaded rows into a featured-card summary and a factual caption.
// Rule: a caption only states something the plotted numbers show; when in doubt, say less.
import { inferSpec, buildSeries, detectWide, wideToLong, guessUnit, humanize, formatNumber, pickHeadline } from "./parse.js";


/**
 * Build a compact card summary from parsed rows ({records, fields, total}).
 * Returns null when the data can't honestly be summarised (no chartable spec, nothing plotted,
 * or only part of the dataset was loaded).
 */
export function summarize({ records, fields, total }, { maxPoints = 120, maxBars = 12, prefer } = {}) {
  if (!records?.length || !fields?.length) return null;
  if (Number.isFinite(total) && total > records.length) return null; // partial data: no claims
  let recs = records, flds = fields, labelField = null;
  const wide = detectWide(fields);
  if (wide) { recs = wideToLong(records, wide); flds = ["period", "series", "value"]; labelField = wide.labelField; }
  const spec = inferSpec(recs, flds, { prefer });
  if (!spec) return null;

  // One series per card. Measure columns are already narrowed to one value by inferSpec
  // (never sum births with fertility rates); a remaining split picks its headline row
  // ("Total", "All …"), a preferred match, or the first one seen.
  const picked = (spec.filters || []).map((f) => f.value);
  if (spec.series) {
    const names = [];
    for (const r of recs) { const n = String(r[spec.series] ?? ""); if (!names.includes(n)) names.push(n); }
    const name = pickHeadline(names, prefer);
    recs = recs.filter((r) => String(r[spec.series] ?? "") === name);
    picked.push(name);
    spec.series = "";
  }
  const seriesName = picked.join(" · ");
  const built = buildSeries(recs, spec, { maxSeries: 1, maxCategories: maxBars });
  const s = built.series[0];
  if (!s || s.points.length < 2) return null;
  let points = s.points.map((p) => ({ x: p.x, label: p.label, y: p.y }));
  // Yearly comparison needs every point, so compute it before thinning the sparkline.
  const annual = built.kind === "time" ? annualChange(points, built.grain) : null;
  if (points.length > maxPoints) points = downsample(points, maxPoints);
  return {
    kind: built.kind,
    grain: built.grain,
    xLabel: wide && spec.x === "period" ? "Period" : humanize(spec.x),
    yLabel: wide ? humanize(labelField) : humanize(spec.y),
    y: spec.y,
    agg: spec.agg,
    unit: guessUnit(seriesName) || (wide ? "" : guessUnit(spec.y)),
    seriesName,
    categories: built.kind === "category" ? s.points.length : undefined,
    annual,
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

/**
 * For sub-annual series (monthly, quarterly, ...), first vs last month is mostly season.
 * Compare the mean of the first and last COMPLETE calendar years instead.
 * Returns { pct, fromYear, toYear } or null if there aren't two complete years.
 */
export function annualChange(points, grain) {
  const per = { month: 12, quarter: 4, half: 2 }[grain];
  if (!per) return null;
  const years = new Map();
  for (const p of points) {
    const y = new Date(p.x).getUTCFullYear();
    if (!years.has(y)) years.set(y, []);
    years.get(y).push(p.y);
  }
  const full = [...years.entries()].filter(([, v]) => v.length === per).sort((a, b) => a[0] - b[0]);
  if (full.length < 2) return null;
  const mean = (v) => v.reduce((a, b) => a + b, 0) / v.length;
  const [y0, v0] = full[0], [y1, v1] = full[full.length - 1];
  const a = mean(v0), b = mean(v1);
  if (!(a > 0)) return null;
  return { pct: ((b - a) / a) * 100, fromYear: y0, toYear: y1 };
}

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
  const subAnnual = ["month", "quarter", "half"].includes(summary.grain);
  if (kind === "auto") {
    const ch = subAnnual ? summary.annual ?? annualChange(points, summary.grain) : pctChange(points);
    // "% change" of a rate or a temperature reads badly; describe its peak instead. Indices are fine.
    const rateLike = unit === "%" || RATE.test(`${summary.y} ${summary.seriesName}`);
    kind = !rateLike && ch && Math.abs(ch.pct) >= 1 ? "change" : "peak";
  }
  switch (kind) {
    case "change": {
      if (subAnnual) {
        // summary.annual was computed from every point before the sparkline was thinned.
        const ch = summary.annual ?? annualChange(points, summary.grain);
        if (!ch) return null;
        if (Math.abs(ch.pct) < 0.5) return { kind, text: `Little changed, ${ch.fromYear} to ${ch.toYear} (yearly average)` };
        return { kind, text: `${ch.pct > 0 ? "Up" : "Down"} ${fmtPct(ch.pct)}%, ${ch.fromYear} to ${ch.toYear} (yearly average)` };
      }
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

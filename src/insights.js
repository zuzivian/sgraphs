// Pure, tested helpers that turn loaded rows into a featured-card summary and a factual caption.
// Rule: a caption only states something the plotted numbers show; when in doubt, say less.
import { inferSpec, buildSeries, detectWide, wideToLong, guessUnit, humanize, formatNumber, pickHeadline, toNumber, parsePeriod, sourceDecimals } from "./parse.js";

const NATIONAL = /^(all|total|overall|singapore|whole of singapore|national)\b/i;
const ESTIMATE = /\b(budget|estimates?|estimated|revised|preliminary|provisional|forecast|projected)\b/i;
const normLabel = (v) => String(v ?? "").trim().replace(/\s+/g, " ").toUpperCase();
const GEO_NAME = /(town|area|region|estate|district|zone|constituency|planning)/i;
const plural = (w) => (/(s|x|ch|sh)$/.test(w) ? w + "es" : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + "ies" : w + "s");


/**
 * Build a compact card summary from parsed rows ({records, fields, total}).
 * Returns null when the data can't honestly be summarised (no chartable spec, nothing plotted,
 * or only part of the dataset was loaded).
 */
export function summarize({ records, fields, total }, { maxPoints = 120, maxBars = 12, prefer, unit: unitHint } = {}) {
  if (!records?.length || !fields?.length) return null;
  if (Number.isFinite(total) && total > records.length) return null; // partial data: no claims
  let recs = records, flds = fields, labelField = null;
  const wide = detectWide(fields);
  if (wide) { recs = wideToLong(records, wide); flds = ["period", "series", "value"]; labelField = wide.labelField; }
  const spec = inferSpec(recs, flds, { prefer });
  if (!spec) return null;

  // One series per card. Measure columns are already narrowed to one value by inferSpec
  // (never sum births with fertility rates). A remaining split picks, in order: a preferred
  // match, a headline row ("Total", "All …"), then the first one seen, but skipping slices that
  // are mostly blank (HDB medians are "-"/"na" for small flat types in most quarters).
  const picked = (spec.filters || []).map((f) => f.value);
  // Which column to slice? A hint (prefer) picks the column whose values it matches; a column
  // with a national row ("Singapore", "All") is better summarised by that row, so slice the other.
  const catCols = flds.filter((f) => f !== spec.x && f !== spec.y && !(spec.filters || []).some((m) => m.col === f) &&
    recs.every((r) => toNumber(r[f]) == null) && new Set(recs.map((r) => r[f])).size > 1);
  const byPrefer = prefer && catCols.find((c) => recs.some((r) => prefer.test(String(r[c] ?? ""))));
  const withNational = catCols.find((c) => recs.some((r) => NATIONAL.test(String(r[c] ?? "").trim())));
  if (byPrefer) spec.series = byPrefer;
  else if (spec.series && spec.series === withNational) spec.series = catCols.find((c) => c !== withNational) || spec.series;
  // A geography column (town, area, region …) is summarised (national row or median across them)
  // rather than sliced to one place, unless a hint asked for a place.
  if (spec.series && GEO_NAME.test(spec.series) && spec.series !== byPrefer) spec.series = catCols.find((c) => c !== spec.series && !GEO_NAME.test(c)) || "";
  if (spec.series) {
    const counts = new Map();
    for (const r of recs) {
      const n = String(r[spec.series] ?? "");
      counts.set(n, (counts.get(n) || 0) + (toNumber(r[spec.y]) != null ? 1 : 0));
    }
    const names = [...counts.keys()];
    const most = Math.max(...counts.values());
    const usable = names.filter((n) => counts.get(n) >= most * 0.5);
    const name = pickHeadline(usable, prefer) ?? pickHeadline(names, prefer);
    recs = recs.filter((r) => String(r[spec.series] ?? "") === name);
    picked.push(name);
    spec.series = "";
  }
  // Still several rows per period (e.g. one per town)? Use a national row if the table has one,
  // otherwise the median across them, and say so on the card.
  const xk = (r) => (spec.xKind === "time" ? parsePeriod(r[spec.x])?.t : String(r[spec.x] ?? ""));
  const perX = new Map();
  for (const r of recs) { const k = xk(r); if (k != null) perX.set(k, (perX.get(k) || 0) + 1); }
  if ([...perX.values()].some((n) => n > 1)) {
    // Only for aggregate tables: (about) one row per (period, value) of the column, e.g. one median
    // per town per quarter. Raw transaction rows are left to the spec's own aggregation. Labels are
    // compared trimmed and upper-cased: HDB spells the same town differently across years
    // ("ANG MO KIO" / "Ang Mo Kio"), which otherwise double-counts towns.
    const dim = flds.find((f) => {
      if (f === spec.x || f === spec.y || (spec.filters || []).some((m) => m.col === f)) return false;
      if (new Set(recs.map((r) => normLabel(r[f]))).size < 2 || !recs.every((r) => toNumber(r[f]) == null)) return false;
      const keys = new Set(recs.map((r) => `${xk(r)}|${normLabel(r[f])}`)).size;
      return keys >= recs.length * 0.95;
    });
    if (dim) {
      const vals = [...new Set(recs.map((r) => normLabel(r[dim])))].filter(Boolean);
      const nat = vals.find((v) => NATIONAL.test(v));
      if (nat) { const raw = String(recs.find((r) => normLabel(r[dim]) === nat)[dim]).trim(); recs = recs.filter((r) => normLabel(r[dim]) === nat); picked.push(raw); }
      else { spec.agg = "median"; picked.push(`median across ${vals.length} ${plural(humanize(dim).toLowerCase())}`); }
    }
  }
  const seriesName = picked.join(" · ");
  // Is the latest period flagged as an estimate anywhere in its rows?
  const lastKey = [...perX.keys()].sort((a, b) => (a > b ? 1 : -1)).pop();
  const lastRows = recs.filter((r) => xk(r) === lastKey);
  const estimate = spec.xKind === "time" && lastRows.some((r) => flds.some((f) => f !== spec.y && ESTIMATE.test(String(r[f] ?? ""))))
    ? (lastRows.map((r) => flds.map((f) => String(r[f] ?? "").match(ESTIMATE)?.[1]).find(Boolean)).find(Boolean) || "estimate").toLowerCase()
    : "";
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
    unit: normUnit(unitHint || guessUnit(seriesName) || (wide ? "" : guessUnit(spec.y))) || unitFromWords(`${seriesName} ${spec.y}`),
    decimals: sourceDecimals(recs, spec.y),
    estimate,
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
/** Map unit words from labels ("Degree Celsius", "% Of GDP") to short display units. */
export function normUnit(u) {
  const t = String(u || "").trim();
  if (!t) return "";
  if (/^(%|per ?cent|percent)$/i.test(t)) return "%";
  if (/^%\s*of\s*gdp$/i.test(t)) return "% of GDP";
  if (/degree(s)? ?c(elsius)?/i.test(t)) return "°C";
  if (/^(mm|millimetres?|millimeters?)$/i.test(t)) return "mm";
  if (/^(hours?|hrs?)$/i.test(t)) return "h";
  return t === "S$" ? "S$" : t.length <= 12 ? t : "";
}
/** Unit implied by the measure's own name, for labels that carry none ("Air Temperature Means …"). */
export function unitFromWords(label) {
  const t = String(label || "");
  if (/temperature/i.test(t)) return "°C";
  if (/rainfall|precipitation/i.test(t) && !/days?\b/i.test(t)) return "mm";
  if (/relative humidity/i.test(t)) return "%";
  if (/sunshine/i.test(t) && /hours?|duration/i.test(t)) return "h";
  return "";
}
/** Values keep the precision the source publishes for small numbers ("1.0", not "1"). */
export function fmtVal(v, unit, decimals = 0) {
  const n = Math.abs(v) < 1e6 && decimals > 0
    ? v.toLocaleString("en-SG", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })
    : formatNumber(v);
  if (unit === "S$") return `S$${n}`;
  if (unit === "°C" || unit.startsWith("%")) return `${n}${unit}`;
  return unit ? `${n} ${unit}` : n;
}
const RATE = /(rate|percent|pct|ratio|temperature|humidity|%|gdp)/i;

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
    return { kind: "top", text: `Highest of ${n} by ${summary.xLabel.toLowerCase()}: ${top.label} (${fmtVal(top.y, unit, summary.decimals)})` };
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
    case "peak": { const p = extreme(points, "max"); return { kind, text: `Peak: ${p.label} (${fmtVal(p.y, unit, summary.decimals)})` }; }
    case "low": { const p = extreme(points, "min"); return { kind, text: `Low: ${p.label} (${fmtVal(p.y, unit, summary.decimals)})` }; }
    case "latest": {
      const p = points[points.length - 1];
      // Say so when the source marks the latest period as a budget/estimate/preliminary figure.
      return { kind, text: `Latest: ${p.label}${summary.estimate ? ` (${summary.estimate})` : ""} · ${fmtVal(p.y, unit, summary.decimals)}` };
    }
    default: return null;
  }
}

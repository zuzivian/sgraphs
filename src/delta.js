// Computed comparisons in neutral words, shared by Poke the chart and Compare two moments.
// Pure; exported for tests.
import { formatNumber } from "./parse.js";

export const isPct = (unit) => /%/.test(String(unit || ""));
/** A ratio as people say it: 1.1×, 3.4×, 12×. */
export const ratioText = (r) => `${r >= 9.95 ? formatNumber(Math.round(r)) : r.toFixed(1)}×`;
/** A value with its unit, for the detail card. */
export function valueText(v, unit) {
  if (v == null || !Number.isFinite(v)) return "no figure";
  const u = String(unit || "");
  if (u === "S$") return `S$${formatNumber(Math.round(v))}`;
  if (/^S\$ ?bn$/.test(u)) return `S$${v < 10 ? v.toFixed(1) : formatNumber(Math.round(v))}bn`;
  if (u.startsWith("S$,")) return `S$${formatNumber(Math.round(v))} (${u.slice(3).trim()})`;
  if (u.startsWith("S$ ")) return `S$${v < 10 ? v.toFixed(1) : formatNumber(Math.round(v))} ${u.slice(3)}`;
  if (u.startsWith("%")) return `${v.toFixed(1)}${u}`;
  const n = Math.abs(v) >= 100 ? formatNumber(Math.round(v)) : formatNumber(Math.round(v * 10) / 10);
  return u ? `${n} ${u}` : n;
}
/**
 * Now against then, in neutral words: a ratio ("1.1× its 2009 Q1 level") for positive amounts,
 * a difference in points for percentages ("+4.2 points since 2011"). Null when not meaningful.
 */
export function sinceText(v, base, unit, since) {
  if (v == null || base == null || !Number.isFinite(v) || !Number.isFinite(base)) return null;
  if (isPct(unit)) { const d = v - base; return `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} points since ${since}`; }
  if (!(base > 0) || !(v > 0)) return null;
  const r = v / base;
  // Under a tenth, "0.0×" says nothing: say it as a share instead ("1% of its Jan 2008 level").
  return r < 0.095 ? `${pctOf(r)} of its ${since} level` : `${ratioText(r)} its ${since} level`;
}
const pctOf = (r) => (r < 0.01 ? "under 1%" : `${Math.round(r * 100)}%`);
/**
 * Two pinned marks at the same period, larger first: "Bishan is 1.7× Punggol", or for
 * percentages "A is 2.1 points above B".
 */
export function pairText(a, va, b, vb, unit) {
  if (va == null || vb == null) return null;
  if (isPct(unit)) { const d = va - vb; return `${a} is ${Math.abs(d).toFixed(1)} points ${d >= 0 ? "above" : "below"} ${b}`; }
  if (!(va > 0) || !(vb > 0)) return null;
  const [hi, vh, lo, vl] = va >= vb ? [a, va, b, vb] : [b, vb, a, va];
  return `${hi} is ${ratioText(vh / vl)} ${lo}`;
}
/**
 * From moment A to moment B: "S$335,800 → S$405,100 (+21%)", "9.3% → 15.0% (+5.7 points)",
 * "3,360 → 325,800 (97×)" (see changeText). fmt formats a
 * value; without one, valueText(unit). Null when either is missing.
 */
export function deltaText(va, vb, unit, fmt = (v) => valueText(v, unit)) {
  if (va == null || vb == null || !Number.isFinite(va) || !Number.isFinite(vb)) return null;
  const pair = `${fmt(va)} → ${fmt(vb)}`;
  if (isPct(unit)) { const d = vb - va; return `${pair} (${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} points)`; }
  if (!(va > 0) || !(vb > 0)) return pair;
  return `${pair} (${changeText(vb / va)})`;
}
/**
 * A change as a ratio B/A, as people say it: "3.4×" from double up, "+21%" below that, "−70%"
 * for falls (one decimal under 1%), "under 1% of A" for near-total falls, "no change" only
 * when equal. Pure.
 */
export function changeText(r) {
  if (r >= 2) return ratioText(r);
  if (r < 0.01) return "under 1% of A";
  if (r === 1) return "no change";
  const d = (r - 1) * 100, pct = Math.abs(d) < 1 ? Math.abs(d).toFixed(1) : String(Math.round(Math.abs(d)));
  return `${d > 0 ? "+" : "−"}${pct}%`;
}

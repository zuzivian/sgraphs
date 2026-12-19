// Higher or lower? A quick game on the home page: two towns, countries or industries from a story,
// one period, and the reader picks which was higher. The reveal gives both figures and the computed
// comparison in neutral words, with a link to that moment in the story. Streak and best stay on
// this device. Pure round logic plus two tiny storage helpers.
import { valueText, pairText, isPct } from "./delta.js";

/** Stories with several entities on one measure, in play order. */
export const HOL_STORIES = ["hdb-towns", "visitors-recovery", "trade-partners", "industries", "area-ageing", "prices"];
const KEY = "sgraphs.hol";

/** The story's default measure: { label, unit, get(e, i) } or null. */
export function holMeasure(d) {
  if (!d?.entities?.length) return null;
  if ((d.kind || "bubble") === "bubble") return { label: d.x.label, unit: d.x.unit, get: (e, i) => e.values[i]?.[0] ?? null };
  if (d.kind === "barrace") {
    if (Array.isArray(d.views)) { const v = d.views[0]; return { label: v.label, unit: v.unit, get: (e, i) => e.v?.[v.id]?.[i] ?? null }; }
    return { label: d.value?.label || "", unit: d.value?.unit || "", get: (e, i) => e.values[i] ?? null };
  }
  return null;
}

/** Rows a bar race shows in its default view (barrace.js: the view's top, else 12). */
export const raceRows = (d) => (Array.isArray(d.views) ? d.views[0]?.top : null) ?? 12;

/** Far enough apart to be a fair question: 5% apart (or 1 point for rates). */
export function distinct(va, vb, unit) {
  if (va == null || vb == null || !Number.isFinite(va) || !Number.isFinite(vb) || va === vb) return false;
  if (isPct(unit)) return Math.abs(va - vb) >= 1;
  const lo = Math.min(Math.abs(va), Math.abs(vb)), hi = Math.max(Math.abs(va), Math.abs(vb));
  return Math.sign(va) !== Math.sign(vb) || hi >= lo * 1.05;
}

/**
 * One round from a story: { slug, i, period, question, a, b, higher, link } with a/b as
 * { id, label, value, text }. rng() returns [0, 1). Prefers the latest few years so the answers are
 * recent; null if no fair pair exists.
 */
export function makeRound(slug, d, rng = Math.random) {
  const m = holMeasure(d);
  if (!m) return null;
  const N = d.periods.length;
  // Recent periods (the last ~quarter of the story), newest first, then the rest.
  const recent = Math.max(1, Math.round(N / 4));
  const order = [...Array(N).keys()].reverse();
  const pick = (xs) => xs[Math.floor(rng() * xs.length)];
  for (let tries = 0; tries < 40; tries++) {
    const i = tries < 30 ? order[Math.floor(rng() * recent)] : pick(order);
    let have = d.entities.filter((e) => m.get(e, i) != null);
    // A bar race draws only its top rows, so both answers must be among them to show in the story.
    if (d.kind === "barrace") have = have.sort((x, y) => m.get(y, i) - m.get(x, i)).slice(0, raceRows(d));
    if (have.length < 2) continue;
    const ea = pick(have), eb = pick(have.filter((e) => e !== ea));
    const va = m.get(ea, i), vb = m.get(eb, i);
    if (!distinct(va, vb, m.unit)) continue;
    const side = (e, v) => ({ id: e.id, label: e.label, value: v, text: valueText(v, m.unit) });
    const a = side(ea, va), b = side(eb, vb);
    const period = d.periods[i];
    const pinParam = d.kind === "barrace" ? `pin=${encodeURIComponent(`${ea.id},${eb.id}`)}` : `hl=${encodeURIComponent(`${String(ea.id).toLowerCase()},${String(eb.id).toLowerCase()}`)}`;
    return {
      slug, i, period, label: m.label, unit: m.unit,
      question: `In ${period}, which was higher?`,
      a, b, higher: va > vb ? "a" : "b",
      // Higher first: "Pasir Ris is 1.1× Tampines", "Outram is 25.0 points above Punggol".
      compare: (va > vb ? pairText(a.label, va, b.label, vb, m.unit) : pairText(b.label, vb, a.label, va, m.unit)) || `${va > vb ? a.label : b.label} was higher`,
      link: `#/story/${slug}?at=${encodeURIComponent(period)}&${pinParam}`,
    };
  }
  return null;
}

/** Bar widths for the reveal, 0–100, on one scale from zero (so lengths are honest). Negative values get 0. */
export function barWidths(va, vb) {
  const hi = Math.max(va, vb, 0);
  const w = (v) => (hi > 0 ? Math.max(0, (v / hi) * 100) : 0);
  return [w(va), w(vb)];
}

/** Streak bookkeeping: returns the new { streak, best, played }. */
export function score(prev, correct) {
  const s = { streak: 0, best: 0, played: 0, ...prev };
  const streak = correct ? s.streak + 1 : 0;
  return { streak, best: Math.max(s.best, streak), played: s.played + 1 };
}

export function loadScore() {
  try { const v = JSON.parse(localStorage.getItem(KEY) || "null"); return v && typeof v === "object" ? { streak: v.streak | 0, best: v.best | 0, played: v.played | 0 } : { streak: 0, best: 0, played: 0 }; } catch { return { streak: 0, best: 0, played: 0 }; }
}
export function saveScore(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* storage blocked: this visit only */ } }

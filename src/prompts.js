// Guided exploring: a few computed "Try" prompts on each story page ("Who changed most since
// 2008 Q1?", "Compare Oct 2026 with Oct 2025", "Compare 2020 with now"). Each one drives the
// features the chart already has: pin the answer, set Compare's moment A, and ease the chart to B.
// Wording is neutral; every answer comes from the story's own data. Pure; exported for tests.
import { biggestRise } from "./poke.js";
import { isPct } from "./delta.js";

const kindOf = (d) => d.kind || "bubble";
/** How far back "the same period earlier" is, by grain: a year for months/quarters, ten years for years. */
function lookback(periods) {
  const p = String(periods[0] ?? "");
  if (/^\d{4}$/.test(p)) return { n: 10, word: "ten years earlier" };
  if (/Q\d/.test(p)) return { n: 4, word: "a year earlier" };
  return { n: 12, word: "a year earlier" };
}
/** The measure the chart shows by default, for "who changed most": { entities, get(e, i), unit } or null. */
function measureOf(d) {
  if (kindOf(d) === "bubble") return { entities: d.entities, get: (e, i) => e.values[i]?.[0] ?? null, unit: d.x.unit };
  if (kindOf(d) === "barrace") {
    if (!Array.isArray(d.views)) return { entities: d.entities, get: (e, i) => e.values[i] ?? null, unit: d.value?.unit || "" };
    const v = d.views[0];
    return { entities: d.entities, get: (e, i) => e.v?.[v.id]?.[i] ?? null, unit: v.unit };
  }
  return null;
}

/**
 * Up to four prompts: [{ id, label, a, to, pin? }] with a and to as indices into d.periods.
 * None for kinds without Compare (the calendar heatmap).
 */
export function storyPrompts(d, moments = []) {
  const N = d?.periods?.length || 0;
  if (N < 3 || kindOf(d) === "heatmap") return [];
  const last = N - 1, P = d.periods, out = [], usedA = new Set();
  const add = (p) => { if (p.a >= 0 && p.a < last && !usedA.has(p.a) && out.length < 4) { usedA.add(p.a); out.push(p); } };
  // Who changed most: from the first period most entities have, to the latest.
  const m = measureOf(d);
  if (m && !isPct(m.unit)) {
    const has = (i) => m.entities.filter((e) => m.get(e, i) != null).length;
    let a = 0;
    while (a < last && has(a) < m.entities.length / 2) a++;
    const pool = m.entities.filter((e) => m.get(e, a) != null && m.get(e, last) != null);
    const r = biggestRise(pool, (e, i) => (i === 0 ? m.get(e, a) : m.get(e, last)), 2, m.unit);
    if (r) add({ id: "most", label: `Who changed most since ${P[a]}?`, a, to: last, pin: [r.e.id] });
  }
  // The latest period against the same one a year (or ten years) earlier.
  const lb = lookback(P);
  if (last - lb.n >= 0) add({ id: "year", label: `Compare ${P[last]} with ${lb.word}`, a: last - lb.n, to: last });
  // The story's own moments against now (latest first, so the freshest contrast leads).
  // Only moments older than the year-earlier comparison, and at least that far apart, so each
  // prompt shows a different stretch of the story.
  for (const mo of [...moments].sort((x, y) => y.index - x.index)) {
    if (mo.index > last - lb.n || [...usedA].some((u) => Math.abs(u - mo.index) < lb.n)) continue;
    add({ id: `moment-${mo.index}`, label: `Compare ${mo.at} with now`, a: mo.index, to: last });
  }
  // Short stories: the first period against now.
  if (![...usedA].some((u) => u < lb.n)) add({ id: "first", label: `Compare ${P[0]} with now`, a: 0, to: last });
  return out;
}

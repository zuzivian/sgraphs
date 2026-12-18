// "Find your cohort" on the age pyramids: given a birth year, which age band you were in each year,
// and computed facts about that band. The birth year stays on this device (localStorage), never in
// the URL or anywhere else. Pure functions plus two tiny storage helpers.
import { formatNumber } from "./parse.js";

const KEY = "sgraphs.birthyear";

/** [lo, hi] ages for a band label: "35–39" -> [35, 39]; "85+" / "85 & over" / "70 and over" -> [85, Infinity]. null if unreadable. */
export function bandRange(label) {
  const s = String(label ?? "").trim();
  let m = s.match(/^(\d+)\s*[–—-]\s*(\d+)$/);
  if (m) return [Number(m[1]), Number(m[2])];
  m = s.match(/^(\d+)\s*(\+|&\s*over|and\s*over|&\s*above|and\s*above|years?\s*&\s*over)$/i);
  if (m) return [Number(m[1]), Infinity];
  return null;
}

/** Index of the band holding `age`, or -1 (younger than the first band, or labels unreadable). */
export function bandIndex(bands, age) {
  for (let k = 0; k < bands.length; k++) {
    const r = bandRange(bands[k]);
    if (r && age >= r[0] && age <= r[1]) return k;
  }
  return -1;
}

/** Birth years the input accepts for a story: 100 years before its first period up to its last. */
export function birthRange(periods) {
  const first = Number(periods[0]), last = Number(periods.at(-1));
  return { min: first - 100, max: last };
}

export function validBirthYear(y, periods) {
  const n = Number(y), r = birthRange(periods);
  return Number.isInteger(n) && n >= r.min && n <= r.max ? n : null;
}

/**
 * Where a person born in `birth` sits in period i: { year, age, k, band, status } with status
 * "unborn" (born after this year), "young" (younger than the first band, e.g. under 15 in a
 * labour-force table), "in" (in band k).
 */
export function cohortAt(data, i, birth) {
  const year = Number(data.periods[i]);
  const age = year - birth;
  if (age < 0) return { year, age, k: -1, band: null, status: "unborn" };
  const k = bandIndex(data.bands, age);
  if (k < 0) return { year, age, k, band: null, status: "young" };
  return { year, age, k, band: data.bands[k], status: "in" };
}

/** Plain-text readout for the cohort in period i. Counts: band size and share in older bands; rates: men's and women's rate. */
export function cohortText(data, i, birth) {
  const c = cohortAt(data, i, birth);
  const lead = `Born ${birth}`;
  if (c.status === "unborn") return `${lead}: not born yet in ${c.year}.`;
  if (c.status === "young") return `${lead}: in ${c.year} you were about ${c.age}, younger than the youngest band here (${data.bands[0]}).`;
  const row = data.values[i];
  const pct = data.value?.unit === "%";
  if (pct) {
    return `${lead}: in ${c.year} you were about ${c.age}, ages ${c.band}. ${data.value.label}: men ${row.M[c.k].toFixed(1)}%, women ${row.F[c.k].toFixed(1)}%.`;
  }
  const both = row.M.map((m, k) => m + row.F[k]);
  const total = both.reduce((a, b) => a + b, 0);
  const older = both.slice(c.k + 1).reduce((a, b) => a + b, 0);
  const olderPct = total ? (older / total) * 100 : 0;
  const olderText = c.k === both.length - 1 ? "the oldest band" : `${olderPct.toFixed(1)}% of residents were in older bands`;
  return `${lead}: in ${c.year} you were about ${c.age}, ages ${c.band}, with ${formatNumber(Math.round(both[c.k]))} residents (${formatNumber(Math.round(row.M[c.k]))} men, ${formatNumber(Math.round(row.F[c.k]))} women); ${olderText}.`;
}

export function loadBirthYear() {
  try { const v = Number(localStorage.getItem(KEY)); return Number.isInteger(v) && v > 0 ? v : null; } catch { return null; }
}
export function saveBirthYear(y) {
  try { if (y == null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, String(y)); } catch { /* storage blocked: works for this visit only */ }
}

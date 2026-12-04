// Pure data shaping for stories. Runs at build time (scripts/build.mjs) on live data and in
// tests on fixtures; the browser only reads the resulting dist/stories/<slug>.json.
// Rule: everything a story says is computed here from the numbers it draws.
import { parsePeriod, formatPeriod, toNumber } from "./parse.js";

const norm = (v) => String(v ?? "").trim().replace(/\s+/g, " ").toUpperCase();
const pretty = (v) => norm(v).toLowerCase().replace(/(^|[\s/-])\w/g, (c) => c.toUpperCase());
const median = (a) => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

/** Find the column whose name matches `re` (first match), else null. */
const col = (fields, re) => fields.find((f) => re.test(f)) || null;

/**
 * Index an HDB "median … by town and flat type" table: Map(quarterT -> Map(TOWN -> value)) for
 * one flat type. Rows that are "-"/"na" are skipped (not zero).
 */
export function indexTownQuarter({ records, fields }, { flat = /\b4.?(room|rm)\b/i, value } = {}) {
  const q = col(fields, /quarter|period|month/i), town = col(fields, /town/i), ft = col(fields, /flat.?type/i);
  const v = value ? col(fields, value) : fields.find((f) => ![q, town, ft].includes(f) && records.some((r) => toNumber(r[f]) != null));
  if (!q || !town || !v) throw new Error(`unexpected columns: ${fields.join(",")}`);
  const out = new Map();
  let used = 0;
  for (const r of records) {
    if (ft && !flat.test(String(r[ft] ?? ""))) continue;
    const p = parsePeriod(r[q]); const n = toNumber(r[v]);
    if (!p || n == null) continue;
    if (!out.has(p.t)) out.set(p.t, new Map());
    out.get(p.t).set(norm(r[town]), n);
    used++;
  }
  return { index: out, used, valueField: v };
}

/**
 * Story 1, "HDB towns": one bubble per town per quarter.
 * x = median 4-room resale price (S$), y = median 4-room monthly rent (S$), size constant.
 * Only (town, quarter) pairs with BOTH values are drawn; nothing is interpolated.
 */
export function buildHdbTowns(resale, rent, { from = 2008, minQuarters = 8 } = {}) {
  const R = indexTownQuarter(resale, { value: /price/i });
  const L = indexTownQuarter(rent, { value: /rent/i });
  const fromT = Date.UTC(from, 0, 1);
  const quarters = [...R.index.keys()].filter((t) => t >= fromT && L.index.has(t)).sort((a, b) => a - b);
  const towns = new Set();
  for (const t of quarters) for (const k of R.index.get(t).keys()) if (L.index.get(t).has(k)) towns.add(k);
  const entities = [];
  const dropped = [];
  for (const k of [...towns].sort()) {
    const values = quarters.map((t) => {
      const x = R.index.get(t).get(k), y = L.index.get(t).get(k);
      return x != null && y != null ? [x, y] : null;
    });
    const n = values.filter(Boolean).length;
    if (n < minQuarters) { dropped.push({ town: pretty(k), reason: `only ${n} quarters with both values` }); continue; }
    const gaps = values.length - n;
    entities.push({ id: k, label: pretty(k), values, ...(gaps ? { gaps } : {}) });
  }
  const periods = quarters.map((t) => formatPeriod(t, "quarter"));
  return {
    slug: "hdb-towns",
    kind: "bubble",
    periods,
    entities,
    x: { label: "Median 4-room resale price", unit: "S$", scale: "linear" },
    y: { label: "Median 4-room rent per month", unit: "S$", scale: "linear" },
    size: { constant: true, note: "Every bubble is the same size: transaction counts per town are not in these tables." },
    guides: [0.03, 0.04, 0.05].map((g) => ({ kind: "yield", value: g, label: `${Math.round(g * 100)}% gross yield` })),
    facts: hdbFacts(periods, entities),
    stats: { periods: periods.length, entities: entities.length, rowsUsed: { resale: R.used, rent: L.used }, dropped },
  };
}

/** Gross yield = rent × 12 / price. */
export const grossYield = (price, rent) => (price > 0 ? (rent * 12) / price : null);

/** Numbers the story text quotes, all computed from the drawn values. */
export function hdbFacts(periods, entities) {
  if (!periods.length || !entities.length) return null;
  const at = (i) => entities.map((e) => e.values[i]).filter(Boolean);
  const first = 0, last = periods.length - 1;
  const p0 = at(first), p1 = at(last);
  const mx0 = median(p0.map((v) => v[0])), mx1 = median(p1.map((v) => v[0]));
  const my0 = median(p0.map((v) => v[1])), my1 = median(p1.map((v) => v[1]));
  const yields = entities.map((e) => ({ label: e.label, v: e.values[last] })).filter((e) => e.v).map((e) => ({ label: e.label, y: grossYield(e.v[0], e.v[1]) }));
  yields.sort((a, b) => a.y - b.y);
  return {
    from: periods[first], to: periods[last],
    townsFrom: p0.length, townsTo: p1.length,
    medianPrice: [mx0, mx1], medianRent: [my0, my1],
    priceChangePct: mx0 ? ((mx1 - mx0) / mx0) * 100 : null,
    rentChangePct: my0 ? ((my1 - my0) / my0) * 100 : null,
    yieldRange: yields.length ? { low: yields[0], high: yields[yields.length - 1] } : null,
  };
}

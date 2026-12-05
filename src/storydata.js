// Pure data shaping for stories. Runs at build time (scripts/build.mjs) on live data and in
// tests on fixtures; the browser only reads the resulting dist/stories/<slug>.json.
// Rule: everything a story says is computed here from the numbers it draws.
import { parsePeriod, formatPeriod, toNumber, detectWide } from "./parse.js";

const norm = (v) => String(v ?? "").trim().replace(/\s+/g, " ").toUpperCase();
const pretty = (v) => norm(v).toLowerCase().replace(/(^|[\s/-])\w/g, (c) => c.toUpperCase());
/**
 * Join key for HDB town names across tables and eras: letters and digits only, upper case, with
 * HDB's two names for the city centre treated as one ("CENTRAL AREA" = "CENTRAL").
 * "KALLANG/WHAMPOA", "Kallang / Whampoa" and "KALLANG WHAMPOA" all give "KALLANGWHAMPOA".
 */
export const townKey = (v) => {
  const k = norm(v).replace(/[^A-Z0-9]/g, "");
  return k === "CENTRALAREA" ? "CENTRAL" : k;
};
/** Display label for a town key: the tidiest spelling seen, with "/" spaced consistently. */
const townLabel = (spellings) => pretty([...spellings].sort((a, b) => b.length - a.length)[0].replace(/\s*\/\s*/g, "/"));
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
  const spellings = new Map(); // townKey -> Set(raw spellings), for every town in the table
  const withValue = new Set(); // townKeys with at least one figure for this flat type
  let used = 0;
  for (const r of records) {
    const k = townKey(r[town]);
    if (!k) continue;
    if (!spellings.has(k)) spellings.set(k, new Set());
    spellings.get(k).add(norm(r[town]));
    if (ft && !flat.test(String(r[ft] ?? ""))) continue;
    const p = parsePeriod(r[q]); const n = toNumber(r[v]);
    if (!p || n == null) continue;
    if (!out.has(p.t)) out.set(p.t, new Map());
    out.get(p.t).set(k, n);
    withValue.add(k);
    used++;
  }
  return { index: out, used, valueField: v, spellings, withValue };
}

/**
 * Story 1, "HDB towns": one bubble per town per quarter.
 * x = median 4-room resale price (S$), y = median 4-room monthly rent (S$).
 * Size = 4-room resale transactions in the quarter when `counts` covers every quarter drawn,
 * otherwise constant (never a mix of the two).
 * Only (town, quarter) pairs with BOTH values are drawn; nothing is interpolated. Towns with
 * figures in fewer than `minCoverage` of the quarters are left out (and named in a footnote) so
 * they don't blink in and out of the animation.
 */
export function buildHdbTowns(resale, rent, { from = 2008, minQuarters = 8, minCoverage = 0.5, counts = null, groups = null } = {}) {
  const R = indexTownQuarter(resale, { value: /price/i });
  const L = indexTownQuarter(rent, { value: /rent/i });
  const fromT = Date.UTC(from, 0, 1);
  const quarters = [...R.index.keys()].filter((t) => t >= fromT && L.index.has(t)).sort((a, b) => a - b);
  const allKeys = new Set([...R.spellings.keys(), ...L.spellings.keys()]);
  const label = (k) => townLabel(new Set([...(R.spellings.get(k) || []), ...(L.spellings.get(k) || [])]));
  // Every town in either table is either drawn or listed here with the reason.
  const dropped = [];
  const merged = [];
  const out = new Set();
  for (const k of [...allKeys].sort()) {
    const sp = new Set([...(R.spellings.get(k) || []), ...(L.spellings.get(k) || [])]);
    if (sp.size > 1) merged.push({ town: label(k), spellings: [...sp].sort() });
    const reason = !R.spellings.has(k) ? "not in the resale-price table"
      : !L.spellings.has(k) ? "not in the rent table"
      : !R.withValue.has(k) ? "no 4-room resale price in any quarter"
      : !L.withValue.has(k) ? "no 4-room rent in any quarter" : "";
    if (reason) { dropped.push({ town: label(k), reason }); out.add(k); }
  }
  const candidates = [...allKeys].filter((k) => !out.has(k)).sort();
  const sizeOk = Boolean(counts) && quarters.every((t) => counts.has(t));
  const entities = [];
  const footnotes = [];
  for (const k of candidates) {
    const values = quarters.map((t) => {
      const x = R.index.get(t).get(k), y = L.index.get(t).get(k);
      if (x == null || y == null) return null;
      if (!sizeOk) return [x, y];
      const n = counts.get(t)?.get(k);
      return [x, y, n == null ? null : n];
    });
    const n = values.filter(Boolean).length;
    if (n < minQuarters) { dropped.push({ town: label(k), reason: `only ${n} quarters with both values` }); continue; }
    if (n < quarters.length * minCoverage) {
      dropped.push({ town: label(k), reason: `both figures in only ${n} of ${quarters.length} quarters (under ${Math.round(minCoverage * 100)}%)` });
      footnotes.push(`${label(k)} is left out: HDB publishes both a 4-room price and a 4-room rent for it in only ${n} of ${quarters.length} quarters.`);
      continue;
    }
    const gaps = values.length - n;
    const group = groups?.of.get(k);
    entities.push({ id: k, label: label(k), values, ...(gaps ? { gaps } : {}), ...(group ? { group } : {}) });
  }
  dropped.sort((a, b) => a.town.localeCompare(b.town));
  const periods = quarters.map((t) => formatPeriod(t, "quarter"));
  const size = sizeOk
    ? { constant: false, label: "4-room resale transactions in the quarter", unit: "flats", max: Math.max(1, ...entities.flatMap((e) => e.values.filter((v) => v && v[2] != null).map((v) => v[2]))), note: "Bubble area shows how many 4-room flats in the town were resold that quarter." }
    : { constant: true, note: "Every bubble is the same size: transaction counts for every quarter weren't available to this build." };
  return {
    slug: "hdb-towns",
    kind: "bubble",
    periods,
    entities,
    x: { label: "Median 4-room resale price", unit: "S$", scale: "linear" },
    y: { label: "Median 4-room rent per month", unit: "S$", scale: "linear" },
    size,
    guides: [0.03, 0.04, 0.05].map((g) => ({ kind: "yield", value: g, label: `${Math.round(g * 100)}% gross yield` })),
    footnotes,
    // Colour category: only the groups actually drawn, in their fixed order (colour follows the
    // group, never the rank). No groups -> one colour, and the legend says so.
    groups: groups ? { label: groups.label, items: groups.items.filter((g) => entities.some((e) => e.group === g.id)), ...(entities.some((e) => !e.group) ? { unmapped: entities.filter((e) => !e.group).map((e) => e.label) } : {}) } : null,
    facts: hdbFacts(periods, entities),
    stats: { periods: periods.length, entities: entities.length, townsSeen: allKeys.size, rowsUsed: { resale: R.used, rent: L.used }, dropped, merged, sized: sizeOk },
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
  // Price/rent change across the SAME towns (those drawn in both the first and last quarter).
  const both = entities.filter((e) => e.values[first] && e.values[last]);
  const b0 = both.map((e) => e.values[first]), b1 = both.map((e) => e.values[last]);
  const mx0 = median(b0.map((v) => v[0])), mx1 = median(b1.map((v) => v[0]));
  const my0 = median(b0.map((v) => v[1])), my1 = median(b1.map((v) => v[1]));
  const yields = entities.map((e) => ({ label: e.label, v: e.values[last] })).filter((e) => e.v).map((e) => ({ label: e.label, y: grossYield(e.v[0], e.v[1]) }));
  yields.sort((a, b) => a.y - b.y);
  return {
    from: periods[first], to: periods[last],
    townsFrom: p0.length, townsTo: p1.length, townsBoth: both.length,
    medianPrice: [mx0, mx1], medianRent: [my0, my1],
    priceChangePct: mx0 ? ((mx1 - mx0) / mx0) * 100 : null,
    rentChangePct: my0 ? ((my1 - my0) / my0) * 100 : null,
    yieldRange: yields.length ? { low: yields[0], high: yields[yields.length - 1] } : null,
  };
}

// ---------- shared: any SingStat-style table -> labelled time series ----------

/**
 * Read a table into { series: Map(label -> Map(t -> value)), grain }. Handles both shapes
 * data.gov.sg serves: wide (DataSeries | 2026Mar | 2026Feb ...) and long (month | level_1 | value).
 * Blank / "na" cells are skipped, never zero.
 */
export function seriesTable({ records, fields }) {
  const series = new Map();
  let grain = null;
  const put = (label, pv, raw) => {
    const p = parsePeriod(pv), n = toNumber(raw);
    if (!p || n == null || label === "") return;
    grain ??= p.grain;
    if (!series.has(label)) series.set(label, new Map());
    series.get(label).set(p.t, n);
  };
  const wide = detectWide(fields.filter((f) => f !== "_id"));
  if (wide) {
    for (const r of records) for (const pf of wide.periodFields) put(String(r[wide.labelField] ?? "").trim().replace(/\s+/g, " "), pf, r[pf]);
    return { series, grain, shape: "wide", labelField: wide.labelField };
  }
  const cols = fields.filter((f) => f !== "_id");
  const sample = records.slice(0, 500);
  const share = (f, test) => sample.filter((r) => test(r[f])).length / (sample.length || 1);
  const period = cols.find((f) => share(f, (v) => parsePeriod(v)) > 0.9);
  const numeric = cols.filter((f) => f !== period && share(f, (v) => toNumber(v) != null) > 0.6);
  const value = numeric.find((f) => /value|^v$/i.test(f)) || numeric.at(-1);
  const labels = cols.filter((f) => f !== period && f !== value && !numeric.includes(f));
  if (!period || !value) throw new Error(`no period/value columns in: ${fields.join(",")}`);
  for (const r of records) put(labels.map((f) => String(r[f] ?? "").trim().replace(/\s+/g, " ")).filter(Boolean).join(" · ") || value, r[period], r[value]);
  return { series, grain, shape: "long", labelFields: labels, valueField: value };
}

// ---------- story 2: visitor arrivals by country of residence ----------
const REGIONS = new Set(["asia", "southeast asia", "south east asia", "greater china", "north asia", "south asia", "west asia", "middle east",
  "americas", "north america", "latin america", "europe", "western europe", "eastern europe", "northern europe", "southern europe", "scandinavia",
  "oceania", "africa", "asean"]);
/**
 * Classify a visitor-arrivals series label. Regions and totals are subtotals of the country rows,
 * so only "country" rows are ever ranked against each other (no double counting).
 */
export function classifyMarket(label) {
  const l = String(label).toLowerCase().replace(/\s*\(.*?\)\s*/g, " ").replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
  // The headline row is "Total …" or names the table's subject, e.g. "International Visitor
  // Arrivals By Place Of Residence, (Air)".
  if (/\btotal\b/.test(l) || /^all$/.test(l) || /visitor arrivals?/.test(l)) return "total";
  if (REGIONS.has(l) || REGIONS.has(l.replace(/^total /, ""))) return "region";
  if (/^others?\b|\bother markets?\b|\bnot stated\b|\bunknown\b|\bothers$/.test(l)) return "remainder";
  return "country";
}
const ym = (t) => { const d = new Date(t); return [d.getUTCFullYear(), d.getUTCMonth()]; };
/**
 * "Who came back first": monthly arrivals per country of residence, 2008 onwards.
 * Each entity carries its 12 same-month 2019 values (`base2019`) so the chart can show recovery as
 * % of the same month in 2019 (which removes seasonality) without a second copy of the data.
 */
export function buildVisitors(rows, { from = 2008, minBase = 100000, threshold = 0.5 } = {}) {
  const { series, grain } = seriesTable(rows);
  if (grain !== "month") throw new Error(`expected monthly series, got ${grain}`);
  const classes = [...series.keys()].map((label) => ({ label, kind: classifyMarket(label) }));
  const totals = classes.filter((c) => c.kind === "total");
  const total = totals.sort((a, b) => a.label.length - b.label.length)[0];
  if (!total) throw new Error(`no total row among: ${[...series.keys()].join(" | ")}`);
  const countries = classes.filter((c) => c.kind === "country");
  const fromT = Date.UTC(from, 0, 1);
  const months = [...series.get(total.label).keys()].filter((t) => t >= fromT).sort((a, b) => a - b);
  const periods = months.map((t) => formatPeriod(t, "month"));
  const base = (s) => Array.from({ length: 12 }, (_, m) => s.get(Date.UTC(2019, m, 1)) ?? null);
  // World region of each country = the region row it sits under (the table lists each region,
  // then its countries). Used for colour only; regions are never ranked.
  const regionOf = new Map(); let cur = null;
  for (const c of classes) { if (c.kind === "region") cur = c.label; else if (c.kind === "country" && cur) regionOf.set(c.label, cur); }
  const slug = (l) => l.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const entities = countries.map(({ label }) => {
    const s = series.get(label);
    return { id: label, label, values: months.map((t) => s.get(t) ?? null), base2019: base(s), ...(regionOf.has(label) ? { group: slug(regionOf.get(label)) } : {}) };
  }).filter((e) => e.values.some((v) => v != null));
  let regionItems = classes.filter((c) => c.kind === "region" && entities.some((e) => e.group === slug(c.label))).map((c) => ({ id: slug(c.label), label: c.label }));
  // At most 7 hues (plus a neutral "Other"): the smallest regions by 2019 arrivals are folded.
  if (regionItems.length > 7) {
    const size = (id) => entities.filter((e) => e.group === id).reduce((a, e) => a + e.base2019.reduce((x, v) => x + (v || 0), 0), 0);
    const keep = new Set(regionItems.map((r) => r.id).sort((a, b) => size(b) - size(a)).slice(0, 6));
    for (const e of entities) if (e.group && !keep.has(e.group)) e.group = "other";
    regionItems = [...regionItems.filter((r) => keep.has(r.id)), { id: "other", label: "Other regions" }];
  }
  const totalValues = months.map((t) => series.get(total.label).get(t) ?? null);
  // Sanity: regions should add up to the total; countries can't exceed it.
  const regions = classes.filter((c) => c.kind === "region");
  let regionGap = null;
  if (regions.length) {
    const t2019 = months.filter((t) => ym(t)[0] === 2019);
    const gaps = t2019.map((t) => { const tot = series.get(total.label).get(t); const sum = regions.reduce((a, r) => a + (series.get(r.label).get(t) || 0), 0); return tot ? Math.abs(sum - tot) / tot : 0; });
    regionGap = gaps.length ? Math.max(...gaps) : null;
  }
  const facts = visitorFacts(months, totalValues, entities, { minBase, threshold, base2019Total: base(series.get(total.label)) });
  return {
    slug: "visitors-recovery", kind: "barrace", periods, entities,
    total: { label: total.label, values: totalValues, base2019: base(series.get(total.label)) },
    value: { label: "Visitor arrivals in the month", unit: "visitors" },
    groups: regionItems.length ? { label: "World region (as grouped in the table)", items: regionItems } : null,
    recovery: { label: "Arrivals as % of the same month in 2019", unit: "%", threshold },
    facts,
    stats: { periods: periods.length, entities: entities.length, classes, regionGap },
  };
}
const monthIndexOf = (months, y, m) => months.findIndex((t) => { const [a, b] = ym(t); return a === y && b === m; });
export function visitorFacts(months, totalValues, entities, { minBase = 100000, threshold = 0.5, base2019Total }) {
  const pct = (a, b) => (a != null && b ? (a / b) * 100 : null);
  const iApr20 = monthIndexOf(months, 2020, 3), iApr19 = monthIndexOf(months, 2019, 3);
  const last = months.length - 1;
  const [ly, lm] = ym(months[last]);
  const annual2019 = (e) => e.base2019.reduce((a, v) => a + (v || 0), 0);
  const big = entities.filter((e) => annual2019(e) >= minBase && e.base2019.every((v) => v != null));
  const start = monthIndexOf(months, 2020, 3);
  const order = big.map((e) => {
    let hit = null;
    if (start >= 0) for (let i = start; i <= last; i++) {
      const v = e.values[i], b = e.base2019[ym(months[i])[1]];
      if (v != null && b && v / b >= threshold) { hit = i; break; }
    }
    return { label: e.label, at: hit == null ? null : formatPeriod(months[hit], "month"), i: hit, annual2019: annual2019(e) };
  });
  const back = order.filter((o) => o.i != null).sort((a, b) => a.i - b.i || b.annual2019 - a.annual2019);
  const notYet = order.filter((o) => o.i == null).sort((a, b) => b.annual2019 - a.annual2019).map((o) => o.label);
  const top2019 = big.slice().sort((a, b) => annual2019(b) - annual2019(a)).slice(0, 5).map((e) => ({ label: e.label, arrivals: annual2019(e) }));
  return {
    from: formatPeriod(months[0], "month"), to: formatPeriod(months[last], "month"),
    apr2020: iApr20 >= 0 ? { arrivals: totalValues[iApr20], apr2019: iApr19 >= 0 ? totalValues[iApr19] : null, pct: iApr19 >= 0 ? pct(totalValues[iApr20], totalValues[iApr19]) : null } : null,
    latest: { month: formatPeriod(months[last], "month"), arrivals: totalValues[last], pctOf2019: pct(totalValues[last], base2019Total?.[lm]), year: ly },
    threshold, minBase, countriesTracked: big.length,
    firstBack: back.slice(0, 5).map(({ label, at }) => ({ label, at })),
    lastBack: back.slice(-3).map(({ label, at }) => ({ label, at })),
    notYet: notYet.slice(0, 6),
    top2019,
  };
}
/** Recovery value for one entity at period i: % of the same calendar month in 2019 (null if unknown). */
export function recoveryAt(entity, i, periodMonth) {
  const v = entity.values[i], b = entity.base2019?.[periodMonth];
  return v == null || !b ? null : (v / b) * 100;
}

// ---------- story 3: resident population pyramid ----------
const ETHNIC = /\b(chinese|malays?|indians?|other ethnic|others)\b/;
/** Parse a population series label -> { sex: "M"|"F", lo, hi } or null (totals, ethnic rows, etc.). */
export function parseAgeSex(label) {
  const l = String(label).toLowerCase();
  if (ETHNIC.test(l)) return null;
  const sex = /\bfemales?\b/.test(l) ? "F" : /\bmales?\b/.test(l) ? "M" : null;
  if (!sex) return null;
  let m;
  if ((m = l.match(/(\d+)\s*(?:-|to)\s*(\d+)\s*years?/))) return { sex, lo: +m[1], hi: +m[2] };
  if ((m = l.match(/(\d+)\s*years?\s*(?:&|and)\s*(?:over|above)/)) || (m = l.match(/(\d+)\s*\+/))) return { sex, lo: +m[1], hi: Infinity };
  return null;
}
export const PYRAMID_BANDS = [...Array.from({ length: 17 }, (_, i) => [i * 5, i * 5 + 4]), [85, Infinity]];
export const bandLabel = ([lo, hi]) => (hi === Infinity ? `${lo}+` : `${lo}–${hi}`);
/**
 * "Singapore is getting older": residents by 5-year age band and sex, per year. The top band is
 * 85+ (from an "85 & over" row, or by adding the finer bands above 85 when a year has them).
 * Only years where every band exists for both sexes are drawn.
 */
/**
 * SingStat wide tables often list sections positionally: a header row ("Total Male Residents")
 * followed by bare age rows ("0 - 4 Years") that repeat in every section. Prefix each bare age row
 * with its section header so the labels are unique and carry sex. Pure; exported for tests.
 */
export function sectionLabels({ records, fields }) {
  const wide = detectWide(fields.filter((f) => f !== "_id"));
  if (!wide) return { records, fields, sections: [] };
  const ageOnly = (l) => /^\s*\d+\s*(-|to)\s*\d+\s*years?\s*$|^\s*\d+\s*years?\s*(&|and)\s*(over|above)\s*$/i.test(l);
  const rows = records.slice().sort((a, b) => (Number(a._id) || 0) - (Number(b._id) || 0));
  let header = "";
  const sections = [];
  const out = rows.map((r) => {
    const l = String(r[wide.labelField] ?? "").trim().replace(/\s+/g, " ");
    if (!ageOnly(l)) { header = l; sections.push(l); return r; }
    return { ...r, [wide.labelField]: header ? `${header} ${l}` : l };
  });
  return { records: out, fields, sections };
}
export function buildPyramid(rows) {
  const labelled = sectionLabels(rows);
  const { series, grain } = seriesTable(labelled);
  if (grain !== "year") throw new Error(`expected annual series, got ${grain}`);
  const parsed = new Map(); // "M|lo|hi" -> Map(t -> v)
  const used = [], dupes = [];
  for (const [label, s] of series) {
    const p = parseAgeSex(label);
    if (!p) continue;
    const k = `${p.sex}|${p.lo}|${p.hi}`;
    if (parsed.has(k)) { dupes.push(label); continue; }
    parsed.set(k, s); used.push(label);
  }
  if (!parsed.size || ![...parsed.keys()].some((k) => k.startsWith("M|")) || ![...parsed.keys()].some((k) => k.startsWith("F|")))
    throw new Error(`no male and female age rows among ${series.size} series; section headers: ${labelled.sections.join(" | ") || "none"}`);
  const years = [...new Set([...parsed.values()].flatMap((s) => [...s.keys()]))].sort((a, b) => a - b);
  const get = (sex, lo, hi, t) => parsed.get(`${sex}|${lo}|${hi}`)?.get(t);
  const top = (sex, t) => {
    const open = get(sex, 85, Infinity, t);
    if (open != null) return open;
    // add finer bands from 85 upwards until an open band closes the range
    let sum = 0, lo = 85;
    while (lo < 130) {
      const o = get(sex, lo, Infinity, t);
      if (o != null) return sum + o;
      const b = get(sex, lo, lo + 4, t);
      if (b == null) return null;
      sum += b; lo += 5;
    }
    return null;
  };
  const kept = [], skipped = [];
  const data = [];
  for (const t of years) {
    const row = { M: [], F: [] };
    let ok = true;
    for (const sex of ["M", "F"]) for (const [lo, hi] of PYRAMID_BANDS) {
      const v = hi === Infinity ? top(sex, t) : get(sex, lo, hi, t);
      if (v == null) { ok = false; break; }
      row[sex].push(v);
    }
    if (ok) { kept.push(t); data.push(row); } else skipped.push(new Date(t).getUTCFullYear());
  }
  if (!kept.length) throw new Error(`no year has every band 0–4 … 85+ for both sexes`);
  const periods = kept.map((t) => formatPeriod(t, "year"));
  return {
    slug: "ageing", kind: "pyramid", periods,
    bands: PYRAMID_BANDS.map(bandLabel),
    values: data, // [year] -> { M: [band counts], F: [...] }
    value: { label: "Residents", unit: "people" },
    facts: pyramidFacts(periods, data),
    stats: { periods: periods.length, entities: PYRAMID_BANDS.length, seriesUsed: used.length, sections: labelled.sections, duplicates: dupes, skippedYears: skipped },
  };
}
/** Median age estimated from 5-year bands (linear within the band holding the middle person). */
export function medianAge(counts) {
  const n = counts.reduce((a, b) => a + b, 0);
  let acc = 0;
  for (let i = 0; i < counts.length; i++) {
    const [lo, hi] = PYRAMID_BANDS[i];
    if (acc + counts[i] >= n / 2) return hi === Infinity ? null : lo + ((n / 2 - acc) / counts[i]) * 5;
    acc += counts[i];
  }
  return null;
}
export function pyramidFacts(periods, data) {
  const at = (i) => {
    const both = data[i].M.map((m, k) => m + data[i].F[k]);
    const total = both.reduce((a, b) => a + b, 0);
    const share = (from, to) => (both.slice(from, to).reduce((a, b) => a + b, 0) / total) * 100;
    return { year: periods[i], total, under15: share(0, 3), over65: share(13, 18), median: medianAge(both) };
  };
  const first = at(0), last = at(periods.length - 1);
  // First year in which residents aged 65+ outnumbered those under 15, if it happened.
  let crossover = null;
  for (let i = 0; i < periods.length; i++) { const a = at(i); if (a.over65 > a.under15) { crossover = periods[i]; break; } }
  const widest = (i) => { const both = data[i].M.map((m, k) => m + data[i].F[k]); return bandLabel(PYRAMID_BANDS[both.indexOf(Math.max(...both))]); };
  return { first: { ...first, widest: widest(0) }, last: { ...last, widest: widest(periods.length - 1) }, crossover };
}

// ---------- story 4: climate, month by month ----------
/** Pick the single numeric series of a monthly climate table (e.g. month | mean_temp). */
function monthlySeries(rows, prefer) {
  const { series, grain } = seriesTable(rows);
  if (grain !== "month") throw new Error(`expected monthly data, got ${grain}`);
  const keys = [...series.keys()];
  const k = keys.find((x) => prefer.test(x)) || keys[0];
  return { s: series.get(k), label: k };
}
/**
 * Calendar heatmaps (rows = years, columns = months) of monthly mean air temperature, shown as the
 * difference from that calendar month's 1991–2020 average, and monthly total rainfall.
 */
export function buildClimate(tempRows, rainRows, { baseline = [1991, 2020] } = {}) {
  const T = monthlySeries(tempRows, /mean|temp/i), R = monthlySeries(rainRows, /total|rain/i);
  const yearsOf = (s) => [...s.keys()].map((t) => new Date(t).getUTCFullYear());
  const y0 = Math.max(Math.min(...yearsOf(T.s)), Math.min(...yearsOf(R.s)));
  const y1 = Math.max(Math.max(...yearsOf(T.s)), Math.max(...yearsOf(R.s)));
  const years = Array.from({ length: y1 - y0 + 1 }, (_, i) => y0 + i);
  const grid = (s) => years.map((y) => Array.from({ length: 12 }, (_, m) => s.get(Date.UTC(y, m, 1)) ?? null));
  const temp = grid(T.s), rain = grid(R.s);
  // Baseline: each calendar month's mean over the baseline years (all of them must be present).
  const by = years.map((y, i) => [y, i]).filter(([y]) => y >= baseline[0] && y <= baseline[1]);
  const fullBaseline = by.length === baseline[1] - baseline[0] + 1 && by.every(([, i]) => temp[i].every((v) => v != null));
  const base = Array.from({ length: 12 }, (_, m) => { const v = by.map(([, i]) => temp[i][m]).filter((x) => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; });
  const anomaly = temp.map((row) => row.map((v, m) => (v == null || base[m] == null ? null : Math.round((v - base[m]) * 100) / 100)));
  const periods = years.map(String);
  return {
    slug: "climate", kind: "heatmap", periods, months: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
    panels: [
      { id: "temp", label: "Mean air temperature vs the 1991–2020 average for that month", unit: "°C", values: anomaly, raw: temp, scale: "diverging", baseline: { years: baseline, complete: fullBaseline, monthly: base.map((v) => (v == null ? null : Math.round(v * 100) / 100)) } },
      { id: "rain", label: "Total rainfall in the month", unit: "mm", values: rain, scale: "sequential" },
    ],
    facts: climateFacts(years, temp, rain, anomaly),
    stats: { periods: periods.length, entities: 2, series: { temp: T.label, rain: R.label }, baselineComplete: fullBaseline },
  };
}
export function climateFacts(years, temp, rain, anomaly) {
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const full = years.map((y, i) => ({ y, i })).filter(({ i }) => temp[i].every((v) => v != null) && rain[i].every((v) => v != null));
  const annT = full.map(({ y, i }) => ({ year: y, temp: mean(temp[i]), rain: rain[i].reduce((a, b) => a + b, 0) }));
  const by = (k, dir) => annT.slice().sort((a, b) => dir * (b[k] - a[k]))[0];
  let wettestMonth = null, driestMonth = null, hottestAnom = null;
  years.forEach((y, i) => rain[i].forEach((v, m) => {
    if (v == null) return;
    if (!wettestMonth || v > wettestMonth.mm) wettestMonth = { year: y, month: m, mm: v };
    if (!driestMonth || v < driestMonth.mm) driestMonth = { year: y, month: m, mm: v };
  }));
  years.forEach((y, i) => anomaly[i].forEach((v, m) => { if (v != null && (!hottestAnom || v > hottestAnom.c)) hottestAnom = { year: y, month: m, c: v }; }));
  const firstTen = annT.slice(0, 10), lastTen = annT.slice(-10);
  return {
    from: years[0], to: years.at(-1), fullYears: annT.length,
    warmestYear: by("temp", 1), coolestYear: by("temp", -1), wettestYear: by("rain", 1), driestYear: by("rain", -1),
    wettestMonth, driestMonth, hottestAnom,
    decades: annT.length >= 20 ? { first: [firstTen[0].year, firstTen.at(-1).year, mean(firstTen.map((a) => a.temp))], last: [lastTen[0].year, lastTen.at(-1).year, mean(lastTen.map((a) => a.temp))] } : null,
  };
}

// ---------- catalogue lookup for story sources ----------
/**
 * Find a dataset in the catalogue snapshot by title. `patterns` are tried in order; the first that
 * matches exactly one non-deprecated dataset wins. Throws with every near title when none does.
 */
export function findByTitle(datasets, patterns, { near = /./ } = {}) {
  const t = (d) => String(d.name || "").toLowerCase().replace(/[^a-z0-9&]+/g, " ").trim();
  const live = datasets.filter((d) => !(d.deprecated || d.isDeprecated));
  for (const re of patterns) {
    const m = live.filter((d) => re.test(t(d)));
    if (m.length === 1) return { id: m[0].id, name: m[0].name, agency: m[0].agency || m[0].managedBy || "" };
  }
  const close = live.filter((d) => near.test(t(d))).slice(0, 12).map((d) => `${d.id} "${d.name}"`);
  throw new Error(`no unique dataset for ${patterns.map(String).join(" / ")}; near titles: ${close.join(" | ") || "none"}`);
}

// ---------- story 5: COE premiums ----------
const monthKeyT = (t) => { const d = new Date(t); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1); };
function monthRange(ts) {
  const lo = Math.min(...ts), hi = Math.max(...ts), out = [];
  for (let d = new Date(lo); +d <= hi; d.setUTCMonth(d.getUTCMonth() + 1)) out.push(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));
  return out;
}
/**
 * "COE premiums": per category, the month's premium = mean of that month's bidding exercises;
 * quota = sum over the month's exercises and categories. Long table expected
 * (month | bidding_no | vehicle_class | quota | ... | premium).
 */
export function buildCoe(rows, { from = 2002 } = {}) {
  const f = rows.fields;
  const m = f.find((x) => /^month$/i.test(x)) || f.find((x) => /month|date/i.test(x));
  const cls = f.find((x) => /vehicle.?class|categ|class/i.test(x));
  const prem = f.find((x) => /premium/i.test(x)), quota = f.find((x) => /^quota$/i.test(x)) || f.find((x) => /quota/i.test(x));
  if (!m || !cls || !prem) throw new Error(`unexpected COE columns: ${f.join(",")}`);
  const byCat = new Map(), q = new Map();
  for (const r of rows.records) {
    const p = parsePeriod(r[m]), v = toNumber(r[prem]);
    if (!p || v == null) continue;
    const t = monthKeyT(p.t);
    if (t < Date.UTC(from, 0, 1)) continue;
    const c = String(r[cls]).trim().replace(/^cat(egory)?\s*/i, "Category ").replace(/\s+/g, " ");
    if (!byCat.has(c)) byCat.set(c, new Map());
    const cell = byCat.get(c).get(t) || [0, 0];
    cell[0] += v; cell[1]++; byCat.get(c).set(t, cell);
    const qv = quota ? toNumber(r[quota]) : null;
    if (qv != null) q.set(t, (q.get(t) || 0) + qv);
  }
  const cats = [...byCat.keys()].filter((c) => /^Category [A-E]$/.test(c)).sort();
  if (!cats.length) throw new Error(`no Category A–E rows (classes seen: ${[...byCat.keys()].join(", ")})`);
  const months = monthRange([...byCat.values()].flatMap((mm) => [...mm.keys()]));
  const series = cats.map((c) => ({ id: c.slice(-1).toLowerCase(), label: c.replace("Category ", "Cat "), values: months.map((t) => { const x = byCat.get(c).get(t); return x ? Math.round(x[0] / x[1]) : null; }) }));
  const periods = months.map((t) => formatPeriod(t, "month"));
  const panels = [{ id: "premium", label: "COE premium, average of the month's bidding exercises", unit: "S$", series }];
  if (q.size) panels.push({ id: "quota", label: "COE quota, all categories, sum of the month's exercises", unit: "certificates", series: [{ id: "quota", label: "Quota", values: months.map((t) => q.get(t) ?? null) }] });
  const facts = {
    from: periods[0], to: periods.at(-1),
    cats: series.map((s) => {
      const idx = s.values.map((v, i) => [v, i]).filter(([v]) => v != null);
      const peak = idx.reduce((a, b) => (b[0] > a[0] ? b : a)), low = idx.reduce((a, b) => (b[0] < a[0] ? b : a));
      return { label: s.label, first: idx[0][0], firstAt: periods[idx[0][1]], last: idx.at(-1)[0], lastAt: periods[idx.at(-1)[1]], peak: peak[0], peakAt: periods[peak[1]], low: low[0], lowAt: periods[low[1]] };
    }),
    quota: q.size ? (() => { const v = [...q.values()]; return { min: Math.min(...v), max: Math.max(...v) }; })() : null,
  };
  return { slug: "coe", kind: "lines", periods, panels, facts, stats: { periods: periods.length, entities: series.length, rowsUsed: rows.records.length, classes: [...byCat.keys()] } };
}

// ---------- story 6: port and airport throughput ----------
const unitIn = (label) => (String(label).match(/\(([^)]+)\)\s*$/) || [])[1] || "";
/**
 * Unit of measure from a dataset's metadata (v2 /metadata): any "unit…" field under
 * columnMetadata (e.g. metaMapping.<col>.unitOfMeasure), else a unit stated in the description.
 * Returns "" when the metadata says nothing. Pure; exported for tests.
 */
export function unitFromMeta(json) {
  const d = json?.data || json || {};
  const found = [];
  const walk = (o, depth) => {
    if (!o || typeof o !== "object" || depth > 5) return;
    for (const [k, v] of Object.entries(o)) {
      if (typeof v === "string" && /unit/i.test(k) && v.trim() && !/^(na|n\/a|-|none)$/i.test(v.trim())) found.push(v.trim());
      else if (typeof v === "object") walk(v, depth + 1);
    }
  };
  walk(d.columnMetadata, 0);
  if (found.length) return found.sort((a, b) => b.length - a.length)[0];
  const m = String(d.description || "").match(/\b(?:in|unit(?:s)?(?: of measure)?:?)\s+((?:thousand|'000|million)\s+[\w-]+(?:\s+[\w-]+){0,3})/i);
  return m ? m[1] : "";
}
/**
 * Container throughput unit: the series label, then the metadata; if neither states one and the
 * monthly values are in the thousands (Singapore handles tens of millions of TEU a year, so a
 * monthly figure near 3,000 can only be thousands), "'000 TEU", flagged as inferred.
 */
export function containerUnit(label, metaUnit, values) {
  const norm = (u) => (/thousand|'000|000s/i.test(u) && /teu|twenty/i.test(u) ? "'000 TEU" : /million/i.test(u) && /teu|twenty/i.test(u) ? "million TEU" : u);
  const stated = unitIn(label) || metaUnit;
  if (stated) return { unit: norm(stated), inferred: false, stated };
  const v = values.filter((x) => x != null).sort((a, b) => a - b), med = v[Math.floor(v.length / 2)] ?? 0;
  return med > 0 && med < 1e5 ? { unit: "'000 TEU", inferred: true, stated: "" } : { unit: "TEU", inferred: false, stated: "" };
}
/** Pick one series from a SingStat-style table: first label matching each pattern in turn. */
export function pickSeries(table, patterns) {
  const keys = [...table.series.keys()];
  for (const re of patterns) { const k = keys.find((x) => re.test(x)); if (k) return { label: k, s: table.series.get(k) }; }
  return { label: keys[0], s: table.series.get(keys[0]) };
}
/**
 * "Ships and planes": container throughput and Changi passenger movements, monthly, as two
 * small-multiple panels with their own axes (never one axis), 2000 onwards.
 */
export function buildThroughput(portRows, airRows, { from = 2000, meta = {} } = {}) {
  const P = seriesTable(portRows), A = seriesTable(airRows);
  if (P.grain !== "month" || A.grain !== "month") throw new Error(`expected monthly series (got ${P.grain}, ${A.grain})`);
  const port = pickSeries(P, [/total.*container/i, /container.*throughput/i, /container/i]);
  const air = pickSeries(A, [/total.*passenger/i, /passenger/i]);
  const fromT = Date.UTC(from, 0, 1);
  const months = monthRange([...port.s.keys(), ...air.s.keys()].filter((t) => t >= fromT));
  const periods = months.map((t) => formatPeriod(t, "month"));
  const mk = (x) => months.map((t) => x.s.get(t) ?? null);
  const pv = mk(port), av = mk(air);
  const pu = containerUnit(port.label, meta.port || "", pv);
  const portUnit = pu.unit, airUnit = unitIn(air.label) || meta.air || "passengers";
  const yr = (i) => new Date(months[i]).getUTCFullYear();
  const factsFor = (vals) => {
    const idx = vals.map((v, i) => [v, i]).filter(([v]) => v != null);
    const y2019 = idx.filter(([, i]) => yr(i) === 2019).map(([v]) => v);
    const avg2019 = y2019.length ? y2019.reduce((a, b) => a + b, 0) / y2019.length : null;
    const covid = idx.filter(([, i]) => yr(i) >= 2020 && yr(i) <= 2022);
    const trough = covid.length ? covid.reduce((a, b) => (b[0] < a[0] ? b : a)) : null;
    const peak = idx.reduce((a, b) => (b[0] > a[0] ? b : a));
    const last = idx.at(-1);
    return { avg2019, trough: trough && { at: periods[trough[1]], v: trough[0], pctOf2019: avg2019 ? (trough[0] / avg2019) * 100 : null }, peak: { at: periods[peak[1]], v: peak[0] }, latest: { at: periods[last[1]], v: last[0], pctOf2019: avg2019 ? (last[0] / avg2019) * 100 : null } };
  };
  return {
    slug: "throughput", kind: "lines", periods,
    panels: [
      { id: "port", label: "Container throughput, Port of Singapore, per month", unit: portUnit, series: [{ id: "port", label: "Containers", values: pv }] },
      { id: "air", label: "Passengers through Changi Airport, per month", unit: airUnit, series: [{ id: "air", label: "Passengers", values: av }] },
    ],
    facts: { from: periods[0], to: periods.at(-1), port: factsFor(pv), air: factsFor(av), units: { port: portUnit, air: airUnit, portInferred: pu.inferred, portStated: pu.stated } },
    stats: { periods: periods.length, entities: 2, series: { port: port.label, air: air.label } },
  };
}

// ---------- story 7: labour-force participation by age and sex ----------
/** Years between the first and last kept year that have no frame (no survey, or a band missing). */
export function missingYears(kept) {
  const ys = kept.map((t) => new Date(t).getUTCFullYear()), have = new Set(ys), out = [];
  for (let y = ys[0]; y <= ys.at(-1); y++) if (!have.has(y)) out.push(y);
  return out;
}
/** "Women at work": resident labour-force participation rate by age band and sex, per year. */
export function buildLfpr(rows) {
  const { series, grain } = seriesTable(rows);
  if (grain !== "year") throw new Error(`expected annual series, got ${grain}`);
  const parsed = new Map(), overall = { M: null, F: null }, used = [];
  for (const [label, s] of series) {
    const l = label.toLowerCase();
    const sex = /\b(females?|women)\b/.test(l) ? "F" : /\b(males?|men)\b/.test(l) ? "M" : null;
    if (!sex) continue;
    // Overall rate rows: "15 & Over", "15 Years And Over", "Total", "All Ages".
    if (/\b(total|all ages|overall)\b/.test(l) && !/\d+\s*(?:-|to)\s*\d+/.test(l)) { overall[sex] ??= s; continue; }
    let m, lo, hi;
    if ((m = l.match(/(\d+)\s*(?:-|to)\s*(\d+)/))) { lo = +m[1]; hi = +m[2]; }
    else if ((m = l.match(/(\d+)\s*(?:years?\s*)?(?:&|and)\s*(?:over|above)|(\d+)\s*\+/))) { lo = +(m[1] || m[2]); hi = Infinity; }
    else continue;
    if (lo <= 15 && hi === Infinity) { overall[sex] = s; continue; } // "15 & over" is the overall rate
    parsed.set(`${sex}|${lo}|${hi}`, s); used.push(label);
  }
  const bands = [...new Set([...parsed.keys()].map((k) => k.split("|").slice(1).join("|")))].map((k) => k.split("|").map(Number)).sort((a, b) => a[0] - b[0]);
  if (!bands.length) throw new Error(`no "<sex> <age band>" series among ${series.size} (e.g. ${[...series.keys()].slice(0, 4).join(" | ")})`);
  const years = [...new Set([...parsed.values()].flatMap((s) => [...s.keys()]))].sort((a, b) => a - b);
  const kept = [], values = [], skipped = [];
  for (const t of years) {
    const row = { M: [], F: [] }; let ok = true;
    for (const sex of ["M", "F"]) for (const [lo, hi] of bands) { const v = parsed.get(`${sex}|${lo}|${hi}`)?.get(t); if (v == null) { ok = false; break; } row[sex].push(v); }
    if (ok) { kept.push(t); values.push(row); } else skipped.push(new Date(t).getUTCFullYear());
  }
  if (!kept.length) throw new Error("no year has every age band for both sexes");
  const periods = kept.map((t) => formatPeriod(t, "year"));
  const bandLabels = bands.map(([lo, hi]) => (hi === Infinity ? `${lo}+` : `${lo}–${hi}`));
  const at = (k, i) => ({ year: periods[i], women: values[i].F[k], men: values[i].M[k] });
  const last = values.length - 1;
  const change = bandLabels.map((b, k) => ({ band: b, women: values[last].F[k] - values[0].F[k] })).sort((a, b) => b.women - a.women);
  const ov = (sex, i) => overall[sex]?.get(kept[i]) ?? null;
  return {
    slug: "women-at-work", kind: "pyramid", periods, bands: bandLabels, values,
    value: { label: "Labour-force participation rate", unit: "%" },
    facts: { first: periods[0], last: periods[last], missingYears: missingYears(kept), biggestRise: change[0], overall: { women: [ov("F", 0), ov("F", last)], men: [ov("M", 0), ov("M", last)] }, band2529: bandLabels.indexOf("25–29") >= 0 ? [at(bandLabels.indexOf("25–29"), 0), at(bandLabels.indexOf("25–29"), last)] : null },
    stats: { periods: periods.length, entities: bandLabels.length, seriesUsed: used.length, skippedYears: skipped, seriesNames: [...series.keys()], overallFound: { women: Boolean(overall.F), men: Boolean(overall.M) } },
  };
}

// ---------- household income by decile + Gini ----------
/**
 * Series from a table in any of the three layouts: SingStat wide (a label column + period
 * columns), long (period + label columns + one value), or one row per period with a column per
 * measure (each numeric column becomes a series named after it). Pure.
 */
export function columnSeries(rows) {
  const fields = rows.fields.filter((f) => f !== "_id");
  if (detectWide(fields)) return seriesTable(rows);
  const sample = rows.records.slice(0, 200);
  const share = (f, test) => sample.filter((r) => test(r[f])).length / (sample.length || 1);
  const period = fields.find((f) => share(f, (v) => parsePeriod(v)) >= 0.6);
  const nums = fields.filter((f) => f !== period && share(f, (v) => toNumber(v) != null) >= 0.6);
  const texts = fields.filter((f) => f !== period && !nums.includes(f));
  if (!period || nums.length < 2 || texts.length) return seriesTable(rows);
  const series = new Map();
  let grain = null;
  for (const r of rows.records) {
    const p = parsePeriod(r[period]); if (!p) continue; grain ??= p.grain;
    for (const f of nums) { const n = toNumber(r[f]); if (n == null) continue; if (!series.has(f)) series.set(f, new Map()); series.get(f).set(p.t, n); }
  }
  return { series, grain, shape: "columns", periodField: period };
}
const ORD = (n) => `${n}${n === 1 ? "st" : n === 2 ? "nd" : n === 3 ? "rd" : "th"}`;
/**
 * Decile number (1-10) named by a row label, else null. Accepts "1st", "1st Decile", "Decile 1",
 * "1st - 10th" / "91st-100th" (percentile ranges), "Lowest 10%" and "Highest 10%". Pure.
 */
export function decileOf(label) {
  // "1st (Lowest)", "10th (Highest)": the note in brackets is dropped before matching.
  const l = String(label ?? "").toLowerCase().trim().replace(/\s*\([^)]*\)\s*$/, "").trim();
  let m;
  if ((m = l.match(/(\d+)(?:st|nd|rd|th)?\s*(?:-|–|to)\s*(\d+)(?:st|nd|rd|th)?/))) {
    const lo = +m[1], hi = +m[2];
    return hi % 10 === 0 && hi <= 100 && lo === hi - 9 ? hi / 10 : null;
  }
  if ((m = l.match(/decile\s*(\d{1,2})\b/)) && +m[1] >= 1 && +m[1] <= 10) return +m[1];
  if ((m = l.match(/^(\d{1,2})(?:st|nd|rd|th)(?:\s*decile)?$/)) && +m[1] >= 1 && +m[1] <= 10) return +m[1];
  if (/^(lowest|bottom)\s*10\s*(%|per ?cent)/.test(l)) return 1;
  if (/^(highest|top)\s*10\s*(%|per ?cent)/.test(l)) return 10;
  return null;
}
/**
 * Decile series grouped by section: a wide SingStat table lists a header row ("Including Employer
 * CPF Contributions") and then its deciles; a long table carries the section in other columns.
 * Returns { grain, sections: Map(section -> Map(decile -> Map(t -> value))), others: [labels] }.
 */
/**
 * Decile named by a column id, e.g. "IncomeDecile1_1st_10thPercentile2" -> 1,
 * "IncomeDecile1_91st_100thPercentile" -> 10, "decile_3" -> 3. Pure.
 */
export function decileOfColumn(id) {
  const l = String(id ?? "").toLowerCase();
  let m;
  if ((m = l.match(/(\d+)(?:st|nd|rd|th)[_\s-]+(\d+)(?:st|nd|rd|th)/))) { const lo = +m[1], hi = +m[2]; return hi % 10 === 0 && hi <= 100 && lo === hi - 9 ? hi / 10 : null; }
  if ((m = l.match(/decile[_\s-]*(\d{1,2})$/)) && +m[1] >= 1 && +m[1] <= 10) return +m[1];
  return decileOf(l.replace(/_/g, " "));
}
export function decileSections(rows) {
  const sections = new Map(), others = [];
  let grain = null;
  const put = (sec, d, s) => { if (!sections.has(sec)) sections.set(sec, new Map()); if (!sections.get(sec).has(d)) sections.get(sec).set(d, s); };
  // Deciles as columns, one row per year (data.gov.sg's own CSV layout for some SingStat tables):
  // the period is whichever other column holds years; any remaining text columns name a section.
  const fields = rows.fields.filter((f) => f !== "_id");
  const decCols = fields.map((f) => [f, decileOfColumn(f)]).filter(([, d]) => d != null);
  if (new Set(decCols.map(([, d]) => d)).size === 10) {
    const rest = fields.filter((f) => !decCols.some(([c]) => c === f));
    const sample = rows.records.slice(0, 200);
    const share = (f, test) => sample.filter((r) => test(r[f])).length / (sample.length || 1);
    const period = rest.find((f) => share(f, (v) => parsePeriod(v)) >= 0.6);
    if (!period) throw new Error(`deciles are columns but no column holds periods (columns: ${fields.join(",")}; first row: ${JSON.stringify(rows.records[0] || {}).slice(0, 300)})`);
    const label = rest.filter((f) => f !== period && share(f, (v) => v != null && v !== "" && toNumber(v) == null && !parsePeriod(v)) >= 0.8);
    others.push(...rest.filter((f) => f !== period && !label.includes(f)).map((f) => `column ${f} (not a decile; ignored)`));
    for (const r of rows.records) {
      const p = parsePeriod(r[period]);
      if (!p) continue;
      grain ??= p.grain;
      const sec = label.map((f) => String(r[f]).trim()).join(" · ");
      for (const [c, d] of decCols) {
        const n = toNumber(r[c]);
        if (n == null) continue;
        if (!sections.has(sec)) sections.set(sec, new Map());
        const m = sections.get(sec);
        if (!m.has(d)) m.set(d, new Map());
        m.get(d).set(p.t, n);
      }
    }
    return { grain, sections, others, layout: `deciles as columns, period in "${period}"${label.length ? `, sections from ${label.join(", ")}` : ""}` };
  }
  const wide = detectWide(fields);
  if (wide) {
    const recs = rows.records.slice().sort((a, b) => (Number(a._id) || 0) - (Number(b._id) || 0));
    let header = "";
    for (const r of recs) {
      const l = String(r[wide.labelField] ?? "").trim().replace(/\s+/g, " ");
      const d = decileOfColumn(l); // also reads "IncomeDecile1_1st_10thPercentile2"-style labels
      if (d == null) { header = l; others.push(l); continue; }
      const s = new Map();
      for (const pf of wide.periodFields) { const p = parsePeriod(pf), n = toNumber(r[pf]); if (p && n != null) { grain ??= p.grain; s.set(p.t, n); } }
      put(header, d, s);
    }
  } else {
    const t = seriesTable(rows);
    grain = t.grain;
    for (const [label, s] of t.series) {
      const parts = label.split(" · "), k = parts.findIndex((x) => decileOfColumn(x) != null);
      if (k < 0) { others.push(label); continue; }
      put(parts.filter((_, i) => i !== k).join(" · "), decileOfColumn(parts[k]), s);
    }
  }
  return { grain, sections, others };
}
/** What a household-income table measures, read from its title and section. Pure. */
export function incomeMeasure(title, section = "") {
  const t = `${title} ${section}`.toLowerCase();
  const base = (t.match(/(?:at|in)\s*(\d{4})\s*(?:prices|dollars)/) || t.match(/(\d{4})\s*=\s*100/) || [])[1] || null;
  return {
    real: /\breal\b|constant|(?:at|in)\s*\d{4}\s*(?:prices|dollars)|inflation.adjusted|cpi.adjusted/.test(t),
    base,
    perMember: /per\s*(household\s*)?member|per\s*capita/.test(t),
    cpf: /exclud\w*\s*employer\s*cpf/.test(t) ? "excluding" : /includ\w*\s*employer\s*cpf/.test(t) ? "including" : null,
    fromWork: /from work|employment income/.test(t),
  };
}
const DRAWN_DECILES = [1, 3, 5, 7, 9, 10];
/**
 * Household income by decile (lines, one per drawn decile) with the Gini coefficient on its own
 * small panel. income: { rows, title }, gini: { rows, title } | null. Every year from the first
 * to the last with income data is a period; missing years are null (lines break, not bridge).
 */
export function buildIncome(income, gini = null) {
  const { grain, sections, others, layout = "deciles as rows" } = decileSections(income.rows);
  if (grain !== "year") throw new Error(`expected annual series, got ${grain}`);
  const full = [...sections].filter(([, m]) => m.size === 10);
  if (!full.length) throw new Error(`no section with all 10 deciles (sections: ${[...sections].map(([k, m]) => `"${k}" ${m.size}`).join(", ") || "none"}; other rows: ${others.slice(0, 4).join(" | ")})`);
  // Prefer the section including employer CPF (SingStat's headline basis), then the longest.
  const score = ([k]) => (/includ/i.test(k) ? 2 : /exclud/i.test(k) ? 0 : 1);
  const len = ([, m]) => Math.max(...[...m.values()].map((s) => s.size));
  const [section, dec] = full.sort((a, b) => score(b) - score(a) || len(b) - len(a))[0];
  const measure = incomeMeasure(income.title, section);
  const ts = [...new Set([...dec.values()].flatMap((s) => [...s.keys()]))].sort((a, b) => a - b);
  const y0 = new Date(ts[0]).getUTCFullYear(), y1 = new Date(ts.at(-1)).getUTCFullYear();
  const years = []; for (let y = y0; y <= y1; y++) years.push(Date.UTC(y, 0, 1));
  const periods = years.map((t) => formatPeriod(t, "year"));
  const vals = (s) => years.map((t) => s.get(t) ?? null);
  const all = new Map([...dec].map(([d, s]) => [d, vals(s)]));
  const kept = years.filter((_, i) => [...all.values()].every((v) => v[i] != null));
  const fi = years.indexOf(kept[0]), li = years.indexOf(kept.at(-1));
  const deciles = [...all].sort((a, b) => a[0] - b[0]).map(([d, v]) => ({ d, first: v[fi], last: v[li], growthPct: (v[li] / v[fi] - 1) * 100 }));
  const byGrowth = deciles.slice().sort((a, b) => b.growthPct - a.growthPct);
  const r101 = (i) => all.get(10)[i] / all.get(1)[i];
  const panels = [{
    id: "income",
    label: `Average monthly income${measure.perMember ? " per member" : ""}, by decile`,
    unit: measure.real ? `S$${measure.base ? ` at ${measure.base} prices` : ", real terms"}` : "S$, nominal",
    money: true,
    series: DRAWN_DECILES.map((d) => ({ id: `d${d}`, label: ORD(d), values: all.get(d) })),
  }];
  const facts = {
    from: periods[fi], to: periods[li], section, measure, missingYears: missingYears(kept), drawn: DRAWN_DECILES,
    deciles, fastest: byGrowth[0], slowest: byGrowth.at(-1), ratio10to1: [r101(fi), r101(li)],
  };
  const stats = { periods: periods.length, entities: 10, layout, section, sections: [...sections].map(([k, m]) => `${k || "(no header)"}: ${m.size} deciles`), others, gini: null };
  if (gini) {
    const G = columnSeries(gini.rows);
    if (G.grain !== "year") throw new Error(`Gini: expected annual series, got ${G.grain}`);
    const keys = [...G.series.keys()];
    const plain = keys.filter((k) => !/oecd|equivalen/i.test(k));
    const pool = plain.length ? plain : keys;
    const after = pool.find((k) => /after/i.test(k));
    const before = pool.find((k) => k !== after && /original|before|from work/i.test(k)) || pool.find((k) => k !== after);
    const chosen = [before, after].filter(Boolean);
    const scale = Math.max(...chosen.flatMap((k) => [...G.series.get(k).values()])) > 1 ? 100 : 1;
    const series = chosen.map((k) => ({ id: k === after ? "after" : "before", label: k === after ? "After transfers" : "From work", values: years.map((t) => { const v = G.series.get(k).get(t); return v == null ? null : +(v / scale).toFixed(3); }) }));
    const gFacts = series.map((s) => {
      const idx = s.values.map((v, i) => [v, i]).filter(([v]) => v != null);
      if (!idx.length) return null;
      const peak = idx.reduce((a, b) => (b[0] > a[0] ? b : a)), low = idx.reduce((a, b) => (b[0] < a[0] ? b : a));
      return { id: s.id, label: s.label, first: { at: periods[idx[0][1]], v: idx[0][0] }, last: { at: periods[idx.at(-1)[1]], v: idx.at(-1)[0] }, peak: { at: periods[peak[1]], v: peak[0] }, low: { at: periods[low[1]], v: low[0] } };
    }).filter(Boolean);
    if (gFacts.length) {
      panels.push({ id: "gini", label: "Gini coefficient", unit: "0 = equal, 1 = unequal", digits: 3, zero: false, small: true, series });
      facts.gini = { series: gFacts, perMember: /per\s*(household\s*)?member/i.test(`${gini.title} ${chosen.join(" ")}`), scaled: scale !== 1 };
      stats.gini = { chosen, all: keys, dropped: keys.filter((k) => !chosen.includes(k)), yearsBefore: [...new Set(chosen.flatMap((k) => [...G.series.get(k).keys()]))].filter((t) => t < years[0]).length };
    }
  }
  return { slug: "household-income", kind: "lines", periods, panels, facts, stats };
}

// ---------- shared: annual series from any layout ----------
/**
 * Annual values from columnSeries output. Monthly or quarterly series are summed into calendar
 * years, keeping only complete years (12 months / 4 quarters). Returns { series, grain, from }.
 */
export function annualSeries(table, { sum = true } = {}) {
  if (table.grain === "year") return { series: table.series, grain: "year", from: "year" };
  const need = table.grain === "month" ? 12 : table.grain === "quarter" ? 4 : null;
  if (!need) throw new Error(`can't make annual series from ${table.grain}`);
  const out = new Map();
  for (const [label, s] of table.series) {
    const by = new Map();
    for (const [t, v] of s) { const y = new Date(t).getUTCFullYear(); const b = by.get(y) || { n: 0, v: 0 }; b.n++; b.v += v; by.set(y, b); }
    const m = new Map();
    for (const [y, b] of by) if (b.n === need) m.set(Date.UTC(y, 0, 1), sum ? b.v : b.v / b.n);
    out.set(label, m);
  }
  return { series: out, grain: "year", from: table.grain };
}
/** Multiplier to S$ from a label or title: "(Thousand Dollars)" -> 1e3, "S$ million" -> 1e6. */
export function moneyScale(text) {
  const t = String(text || "").toLowerCase();
  if (/billion/.test(t)) return 1e9;
  if (/million/.test(t)) return 1e6;
  if (/thousand|'000|\b000s?\b/.test(t)) return 1e3;
  return null;
}
/**
 * Scale for a money series whose latest yearly total should be plausible for Singapore (between
 * S$100 billion and S$10 trillion a year): 1, 1e3 or 1e6. null if none fits. Pure.
 */
export function inferMoneyScale(latestTotal, { lo = 1e11, hi = 1e13 } = {}) {
  for (const k of [1, 1e3, 1e6]) if (latestTotal * k >= lo && latestTotal * k <= hi) return k;
  return null;
}
const slugOf = (l) => String(l).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const yearsOf = (series) => [...new Set([...series.values()].flatMap((s) => [...s.keys()]))].sort((a, b) => a - b);

// ---------- trade partners ----------
const PARTNER_REGIONS = new Set(["asia", "america", "americas", "north america", "south america", "latin america", "central america", "europe", "european union", "eu", "oceania", "africa", "asean", "middle east", "west asia", "south asia", "north east asia", "northeast asia", "southeast asia", "south east asia", "east asia", "others in asia", "caribbean", "commonwealth of independent states", "cis"]);
/** "total" | "region" | "remainder" | "country" for a merchandise-trade market label. */
export function classifyPartner(label) {
  const l = String(label).toLowerCase().replace(/\s*\(.*?\)\s*/g, " ").replace(/[^a-z ]+/g, " ").replace(/\s+/g, " ").trim();
  if (/\btotal\b|\ball markets\b|\ball countries\b|^world$|merchandise (exports|imports|trade)/.test(l)) return "total";
  if (PARTNER_REGIONS.has(l)) return "region";
  if (/^others?\b|\bother (markets|countries)\b|\bnot (stated|specified)\b|\bunknown\b|\bunallocated\b|\bothers$/.test(l)) return "remainder";
  return "country";
}
/**
 * "Who Singapore trades with": one bubble per partner country and year. x = exports to it,
 * y = imports from it (S$ billion, nominal, both log), size = total trade. Colour = the region row
 * the country sits under in the table. exp/imp: { rows, title }. Top `top` partners by latest total.
 */
export function buildTrade(exp, imp, { from = 1976, top = 40, meta = {} } = {}) {
  const E = annualSeries(columnSeries(exp.rows)), I = annualSeries(columnSeries(imp.rows));
  // Unit: from the title or the total row's label, else the dataset metadata, else inferred from
  // the size of the total (and said so in a caveat).
  const inferred = {};
  const scaleOf = (side, T, title, metaUnit) => {
    const labels = [...T.series.keys()], tot = labels.find((l) => classifyPartner(l) === "total");
    const k = moneyScale(title) ?? moneyScale(tot) ?? moneyScale(metaUnit);
    if (k != null) return k;
    const s = tot && T.series.get(tot), latest = s && [...s].sort((a, b) => b[0] - a[0])[0]?.[1];
    const g = latest != null ? inferMoneyScale(latest) : null;
    if (g != null) inferred[side] = true;
    return g;
  };
  const eScale = scaleOf("exports", E, exp.title, meta.exports), iScale = scaleOf("imports", I, imp.title, meta.imports);
  const unitKnown = eScale != null && iScale != null;
  const toB = (v, k) => (v == null ? null : (v * (k ?? 1)) / (unitKnown ? 1e9 : 1));
  const clean = (l) => l.replace(/\s*\(.*?\)\s*$/, "").trim();
  const classes = [...E.series.keys()].map((label) => ({ label, kind: classifyPartner(label) }));
  const regionOf = new Map(); let cur = null;
  for (const c of classes) { if (c.kind === "region") cur = c.label; else if (c.kind === "country" && cur) regionOf.set(c.label, cur); }
  const iByName = new Map([...I.series].map(([k, v]) => [clean(k).toLowerCase(), v]));
  const years = yearsOf(E.series).filter((t) => t >= Date.UTC(from, 0, 1));
  const periods = years.map((t) => formatPeriod(t, "year"));
  let ents = classes.filter((c) => c.kind === "country" && iByName.has(clean(c.label).toLowerCase())).map(({ label }) => {
    const es = E.series.get(label), is = iByName.get(clean(label).toLowerCase());
    const values = years.map((t) => { const x = toB(es.get(t), eScale), y = toB(is.get(t), iScale); return x != null && y != null && x > 0 && y > 0 ? [x, y, x + y] : null; });
    return { id: slugOf(clean(label)), label: clean(label), values, ...(regionOf.has(label) ? { group: slugOf(regionOf.get(label)) } : {}) };
  }).filter((e) => e.values.some(Boolean));
  const unmatched = classes.filter((c) => c.kind === "country" && !iByName.has(clean(c.label).toLowerCase())).map((c) => c.label);
  const last = periods.length - 1;
  const latestTotal = (e) => { for (let i = last; i >= 0; i--) if (e.values[i]) return e.values[i][2]; return 0; };
  ents.sort((a, b) => latestTotal(b) - latestTotal(a));
  const dropped = ents.slice(top).map((e) => e.label);
  ents = ents.slice(0, top);
  // Groups: regions actually used, at most 7 hues, smallest folded into "Other regions".
  let items = classes.filter((c) => c.kind === "region" && ents.some((e) => e.group === slugOf(c.label))).map((c) => ({ id: slugOf(c.label), label: c.label }));
  if (items.length > 7) {
    const size = (id) => ents.filter((e) => e.group === id).reduce((a, e) => a + latestTotal(e), 0);
    const keep = new Set(items.map((r) => r.id).sort((a, b) => size(b) - size(a)).slice(0, 6));
    for (const e of ents) if (e.group && !keep.has(e.group)) e.group = "other";
    items = [...items.filter((r) => keep.has(r.id)), { id: "other", label: "Other regions" }];
  }
  // Biggest partner each year, and when that changed.
  const leaders = periods.map((p, i) => { const r = ents.filter((e) => e.values[i]).sort((a, b) => b.values[i][2] - a.values[i][2])[0]; return r ? { at: p, label: r.label } : null; });
  const changes = [];
  for (let i = 1; i < leaders.length; i++) if (leaders[i] && leaders[i - 1] && leaders[i].label !== leaders[i - 1].label) changes.push({ at: leaders[i].at, from: leaders[i - 1].label, to: leaders[i].label });
  const totAt = (i) => ents.reduce((a, e) => a + (e.values[i]?.[2] || 0), 0);
  const firstI = ents[0]?.values.findIndex(Boolean) ?? 0;
  const share = (e, i) => (e.values[i] ? (e.values[i][2] / totAt(i)) * 100 : null);
  const movers = ents.map((e) => ({ label: e.label, a: share(e, 0), b: share(e, last) })).filter((m) => m.a != null && m.b != null).map((m) => ({ ...m, d: m.b - m.a })).sort((p, q) => q.d - p.d);
  const unit = unitKnown ? "S$ billion" : "as published";
  return {
    slug: "trade-partners", kind: "bubble", periods, entities: ents,
    x: { label: "Exports to the partner", unit, scale: "log" },
    y: { label: "Imports from the partner", unit, scale: "log" },
    size: { constant: false, label: "Total trade", unit, max: Math.max(...ents.flatMap((e) => e.values.filter(Boolean).map((v) => v[2]))) },
    guides: [{ kind: "ratio", value: 1, label: "Balanced trade" }],
    groups: items.length ? { label: "Region (as grouped in the table)", items } : null,
    facts: {
      from: periods[0], to: periods[last], unitKnown, partners: ents.length, top5: ents.slice(0, 5).map((e) => ({ label: e.label, total: latestTotal(e) })),
      leaders: { first: leaders.find(Boolean), last: leaders[last], changes }, risers: movers.slice(0, 3), fallers: movers.slice(-3).reverse(),
      surplusWith: ents.filter((e) => e.values[last] && e.values[last][0] > e.values[last][1]).length, sharedYears: firstI,
      unitInferred: Boolean(inferred.exports || inferred.imports), dropped: dropped.length,
    },
    stats: { periods: periods.length, entities: ents.length, grains: { exports: E.from, imports: I.from }, scales: { exports: eScale, imports: iScale }, dropped, unmatched, classes: classes.map((c) => `${c.kind}:${c.label}`) },
  };
}

// ---------- GDP by industry ----------
/** "total" | "aggregate" | "adjustment" | "industry" for a GDP-by-industry row label. */
export function classifyIndustry(label) {
  const l = String(label).toLowerCase();
  if (/gross domestic product|^gdp\b|gross value added|^total\b/.test(l)) return "total";
  if (/goods.producing|services.producing|^(goods|services)( industries)?$/.test(l)) return "aggregate";
  if (/taxes on products|\badd\b|\bless\b|fisim|statistical discrepancy|subsidies/.test(l)) return "adjustment";
  return "industry";
}
const SHORT = [[/wholesale/i, "Retail & trade"], [/transport/i, "Transport"], [/accommodation|food services/i, "Hotels & food"], [/information|communication/i, "Info & comms"], [/financ|insurance/i, "Finance"], [/professional/i, "Professional"], [/administrative/i, "Admin support"], [/real estate/i, "Real estate"], [/other services/i, "Other services"], [/other goods/i, "Other goods"], [/ownership of dwellings/i, "Dwellings"], [/utilit|electricity/i, "Utilities"]];
const GOODS = /manufactur|construction|utilit|electricity|water supply|mining|quarrying|agricultur|fishing|other goods/i;
/**
 * "What Singapore makes": a bar race of industries' value added each year (S$ billion, nominal)
 * with a "% of GDP" view. rows: { rows, title }.
 */
export function buildIndustry({ rows, title }, { from = 1960, meta = "" } = {}) {
  const A = annualSeries(columnSeries(rows));
  const labels = [...A.series.keys()];
  const classes = labels.map((label) => ({ label, kind: classifyIndustry(label) }));
  const totals = classes.filter((c) => c.kind === "total");
  const gdp = totals.find((c) => /gross domestic product/i.test(c.label)) || totals[0];
  const inds = classes.filter((c) => c.kind === "industry");
  if (inds.length < 4) throw new Error(`only ${inds.length} industry rows among: ${labels.join(" | ")}`);
  let scale = moneyScale(title) ?? moneyScale(gdp?.label) ?? moneyScale(meta) ?? moneyScale(labels.join(" ")), unitInferred = false;
  if (scale == null && gdp) { const latest = [...A.series.get(gdp.label)].sort((a, b) => b[0] - a[0])[0]?.[1]; scale = latest != null ? inferMoneyScale(latest) : null; unitInferred = scale != null; }
  const toB = (v) => (v == null ? null : scale ? (v * scale) / 1e9 : v);
  const years = yearsOf(new Map(inds.map((c) => [c.label, A.series.get(c.label)]))).filter((t) => t >= Date.UTC(from, 0, 1));
  const periods = years.map((t) => formatPeriod(t, "year"));
  const gdpV = years.map((t, i) => toB(gdp ? A.series.get(gdp.label).get(t) : null) ?? inds.reduce((a, c) => a + (toB(A.series.get(c.label).get(t)) || 0), 0));
  const clean = (l) => l.replace(/\s*\(.*?\)\s*$/, "").trim();
  const entities = inds.map(({ label }) => {
    const s = A.series.get(label);
    const val = years.map((t) => toB(s.get(t) ?? null));
    return { id: slugOf(clean(label)), label: clean(label), short: SHORT.find(([re]) => re.test(label))?.[1], group: /ownership of dwellings/i.test(label) ? "other" : GOODS.test(label) ? "goods" : "services", v: { value: val, share: val.map((v, i) => (v == null || !gdpV[i] ? null : +((v / gdpV[i]) * 100).toFixed(2))) } };
  }).filter((e) => e.v.value.some((v) => v != null));
  const last = periods.length - 1;
  const leafSum = (i) => entities.reduce((a, e) => a + (e.v.value[i] || 0), 0);
  const nestRatio = gdpV[last] ? leafSum(last) / gdpV[last] : null;
  // Facts: share change first -> last for each industry present at both ends.
  const firstWith = (e) => e.v.share.findIndex((v) => v != null);
  const moves = entities.map((e) => { const i = firstWith(e); return i < 0 || e.v.share[last] == null ? null : { label: e.label, a: e.v.share[i], at: periods[i], b: e.v.share[last], d: e.v.share[last] - e.v.share[i] }; }).filter(Boolean).sort((p, q) => q.d - p.d);
  const topAt = (i) => entities.filter((e) => e.v.value[i] != null).sort((a, b) => b.v.value[i] - a.v.value[i])[0]?.label || null;
  let jump = null;
  for (const e of entities) for (let i = 1; i <= last; i++) { const a = e.v.share[i - 1], b = e.v.share[i]; if (a != null && b != null && (!jump || Math.abs(b - a) > Math.abs(jump.d))) jump = { label: e.label, at: periods[i], d: b - a, a, b }; }
  const unit = scale ? "S$ billion" : "as published";
  return {
    slug: "industries", kind: "barrace", periods, entities,
    views: [
      { id: "value", label: "Value added", axis: `Value added in the year (${unit}, nominal)`, unit: scale ? "S$bn" : "" },
      { id: "share", label: "% of GDP", axis: "Share of GDP at current prices (%)", unit: "%" },
    ],
    groups: { label: "Sector", items: [{ id: "goods", label: "Goods-producing" }, { id: "services", label: "Services-producing" }, { id: "other", label: "Ownership of dwellings" }].filter((g) => entities.some((e) => e.group === g.id)) },
    facts: { from: periods[0], to: periods[last], gdp: { first: gdpV[0], last: gdpV[last] }, unitKnown: Boolean(scale), risers: moves.slice(0, 2), fallers: moves.slice(-2).reverse(), top: { first: topAt(0), last: topAt(last) }, jump, nestRatio, unitInferred },
    stats: { periods: periods.length, entities: entities.length, grain: A.from, gdpRow: gdp?.label || null, classes: classes.map((c) => `${c.kind}:${c.label}`), nestRatio },
  };
}

// ---------- planning areas by age ----------
/** [lo, hi] years for an age-band label ("65 - 69", "65_to_69", "90_and_over", "85 & Over"); null for totals. */
export function ageBand(label) {
  const l = String(label ?? "").toLowerCase().replace(/_/g, " ");
  if (/total|all ages/.test(l)) return null;
  let m;
  if ((m = l.match(/(\d+)\s*(?:-|to|–)\s*(\d+)/)) || (m = l.match(/(?:^|\D)(\d+)\s+(\d+)$/))) return [+m[1], +m[2]];
  if ((m = l.match(/(\d+)\s*(?:and\s*)?over$/))) return [+m[1], Infinity];
  if ((m = l.match(/(\d+)\s*(?:years?\s*)?(?:&|and)?\s*(?:over|above|\+)/))) return [+m[1], Infinity];
  if ((m = l.match(/^(\d+)$/))) return [+m[1], +m[1]];
  return null;
}
/**
 * "Where Singapore is ageing": one bubble per planning area per year. x = share of residents aged
 * 65+, y = share aged under 15, size = residents. rows: a long table with year, planning area, age
 * (and optionally subzone, sex) columns and a count. regionOf(areaKey) -> region id for colour.
 */
/**
 * Census-style wide table: one row per planning area (label column, e.g. "Number"), one column
 * per age band (optionally per sex). Returns Map(area -> { total, o65, u15 }) for that year.
 * Subzone tables: rows named "<Area> - Total" are the planning areas; other rows are skipped.
 */
export function areaCellsWide(rows, { known = null } = {}) {
  const f = rows.fields.filter((x) => x !== "_id");
  const sample = rows.records.slice(0, 100);
  const label = f.find((x) => sample.filter((r) => r[x] != null && toNumber(r[x]) == null && String(r[x]).trim()).length >= sample.length * 0.8);
  if (!label) throw new Error(`no planning-area label column in: ${f.join(",")}`);
  const sexOf = (c) => (/^(total|both)/i.test(c) ? "T" : /^males?\b|^male_/i.test(c) ? "M" : /^females?\b|^female_/i.test(c) ? "F" : "");
  const bandOf = (c) => ageBand(c.replace(/^(total|both sexes|males?|females?)[_\s-]*/i, ""));
  const cols = f.filter((c) => c !== label).map((c) => ({ c, sex: sexOf(c), band: bandOf(c) })).filter((x) => x.band);
  const pickSex = cols.some((x) => x.sex === "T") ? ["T"] : cols.some((x) => x.sex === "") ? [""] : ["M", "F"];
  const use = cols.filter((x) => pickSex.includes(x.sex));
  if (use.length < 8) throw new Error(`too few age-band columns (${use.length}) in: ${f.join(",")}`);
  // Only planning areas become bubbles. With the URA list (`known`, keys of letters and digits) a
  // row counts if its label, or "<Area> - Total", is a planning area; subzones and totals are
  // dropped. Without it, a table with "- Total" rows or more than 60 rows is taken to list
  // subzones, and only its "- Total" rows are used.
  const key = (n) => n.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const names = rows.records.map((r) => String(r[label] ?? "").trim());
  const hasTotals = names.some((n) => /\s*-\s*total$/i.test(n));
  const subzoneTable = known ? names.some((n) => n && !/^total$/i.test(n) && !known.has(key(n.replace(/\s*-\s*total$/i, "")))) : hasTotals || names.length > 60;
  const out = new Map(), dropped = [];
  for (const r of rows.records) {
    let n = String(r[label] ?? "").trim();
    if (!n || /^total$/i.test(n)) continue;
    const isTot = /\s*-\s*total$/i.test(n);
    if (isTot) n = n.replace(/\s*-\s*total$/i, "");
    else if (!known && subzoneTable && hasTotals) continue;
    if (known && !known.has(key(n))) { dropped.push(n); continue; }
    if (!known && subzoneTable && !hasTotals) { dropped.push(n); continue; }
    const area = n.replace(/\s+/g, " ").toUpperCase();
    if (out.has(area)) continue; // an area named again (e.g. a subzone sharing its name): first row wins
    const c = { total: 0, o65: 0, u15: 0 };
    for (const { c: col, band } of use) { const v = toNumber(r[col]); if (v == null) continue; c.total += v; if (band[0] >= 65) c.o65 += v; if (band[1] <= 14) c.u15 += v; }
    if (c.total > 0) out.set(area, c);
  }
  return { cells: out, label, columns: use.map((x) => x.c), subzoneTable, dropped, totalsDropped: dropped.filter((n) => /total/i.test(n)) };
}
/** Year of a census or survey table from its title ("Census of Population 2020", "GHS 2015"). */
export const yearFromTitle = (t) => Number((String(t).match(/\b(19[5-9]\d|20[0-4]\d)\b(?!.*\b(19[5-9]\d|20[0-4]\d)\b)/) || [])[1]) || null;
/** Several census tables (one year each) as one planning-area ageing story. */
export function buildAreaAgeingCensus(tables, opts = {}) {
  const cells = new Map(), used = [];
  for (const { rows, title, year = yearFromTitle(title) } of tables) {
    if (!year) continue;
    const w = areaCellsWide(rows, { known: opts.known || null });
    if (w.cells.size < 3) { used.push({ year, title, areas: w.cells.size, skipped: true, dropped: w.dropped.length }); continue; }
    cells.set(Date.UTC(year, 0, 1), w.cells);
    used.push({ year, title, areas: w.cells.size, label: w.label, subzoneTable: w.subzoneTable, columns: w.columns.length, dropped: w.dropped.length, droppedSample: w.dropped.slice(0, 8), totalsDropped: w.totalsDropped });
  }
  // Guard: a year matching far fewer areas than the best year is a parsing slip, not a real
  // change; dropping it keeps bubbles from vanishing for one frame.
  const best = Math.max(0, ...[...cells.values()].map((m) => m.size));
  for (const [t, m] of [...cells]) if (m.size < best * 0.8) { cells.delete(t); const u = used.find((x) => x.year === new Date(t).getUTCFullYear()); if (u) Object.assign(u, { skipped: true, reason: `only ${m.size} areas vs ${best} in the best year (under 80%)` }); }
  const story = ageingFromCells(cells, opts);
  story.stats.columns = { layout: "census tables, wide", tables: used };
  story.facts.snapshots = story.periods.slice();
  return story;
}
export function buildAreaAgeing(rows, { regionOf = () => null, regions = [], minResidents = 1000 } = {}) {
  const f = rows.fields.filter((x) => x !== "_id");
  const pick = (re) => f.find((x) => re.test(x)) || null;
  const yearC = pick(/^(year|yr|time|period)$|year/i), areaC = pick(/planning.?area|^pa$|^pln_area/i), ageC = pick(/age/i);
  const subC = pick(/subzone|^sz$/i), sexC = pick(/^sex$|gender/i);
  const valC = f.filter((x) => ![yearC, areaC, ageC, subC, sexC].includes(x)).find((x) => rows.records.slice(0, 200).filter((r) => toNumber(r[x]) != null).length > 150);
  if (!yearC || !areaC || !ageC || !valC) throw new Error(`unexpected columns (need year, planning area, age and a count): ${f.join(",")}`);
  const isTotal = (v) => v == null || /^(total|all|-|)$/i.test(String(v).trim());
  const cells = new Map(); // year -> area -> { total, o65, u15, bands }
  let subTotalRows = 0, used = 0;
  const hasSubTotals = subC && rows.records.some((r) => isTotal(r[subC]));
  const hasSexTotals = sexC && rows.records.some((r) => isTotal(r[sexC]));
  for (const r of rows.records) {
    if (subC && (hasSubTotals ? !isTotal(r[subC]) : false)) continue;
    if (sexC && (hasSexTotals ? !isTotal(r[sexC]) : false)) continue;
    if (isTotal(r[areaC]) || /total/i.test(String(r[areaC]))) continue;
    const y = parsePeriod(r[yearC])?.t, v = toNumber(r[valC]);
    if (y == null || v == null) continue;
    const band = ageBand(r[ageC]);
    if (!band) { subTotalRows++; continue; } // age totals: recomputed from the bands
    const area = String(r[areaC]).trim().replace(/\s+/g, " ").toUpperCase();
    if (!cells.has(y)) cells.set(y, new Map());
    const c = cells.get(y).get(area) || { total: 0, o65: 0, u15: 0 };
    c.total += v; if (band[0] >= 65) c.o65 += v; if (band[1] <= 14) c.u15 += v;
    cells.get(y).set(area, c); used++;
  }
  const story = ageingFromCells(cells, { regionOf, regions, minResidents });
  story.stats = { ...story.stats, columns: { yearC, areaC, ageC, subC, sexC, valC }, used, ageTotalsSkipped: subTotalRows, hasSubTotals, hasSexTotals };
  return story;
}
/** cells: Map(yearT -> Map(AREA -> { total, o65, u15 })) -> the bubble story. */
function ageingFromCells(cells, { regionOf = () => null, regions = [], minResidents = 1000 } = {}) {
  const years = [...cells.keys()].sort((a, b) => a - b);
  if (years.length < 2) throw new Error(`fewer than 2 years with age bands (${years.length})`);
  const periods = years.map((t) => formatPeriod(t, "year"));
  const areas = [...new Set(years.flatMap((t) => [...cells.get(t).keys()]))].sort();
  const pretty = (a) => a.toLowerCase().replace(/(^|[\s/-])\w/g, (c) => c.toUpperCase());
  const dropped = [];
  const entities = areas.map((a) => {
    const values = years.map((t) => { const c = cells.get(t).get(a); return c && c.total >= minResidents ? [+((c.o65 / c.total) * 100).toFixed(2), +((c.u15 / c.total) * 100).toFixed(2), c.total] : null; });
    if (!values.some(Boolean)) { dropped.push(a); return null; }
    const key = a.replace(/[^A-Z0-9]/g, "");
    return { id: slugOf(a), label: pretty(a), values, group: regionOf(key) || "other" };
  }).filter(Boolean);
  const last = periods.length - 1;
  const at = (e, i) => e.values[i];
  const firstLast = entities.filter((e) => at(e, 0) && at(e, last));
  const oldest = (i) => entities.filter((e) => at(e, i)).sort((p, q) => at(q, i)[0] - at(p, i)[0])[0];
  const youngest = (i) => entities.filter((e) => at(e, i)).sort((p, q) => at(p, i)[0] - at(q, i)[0])[0];
  const fastest = firstLast.map((e) => ({ label: e.label, a: at(e, 0)[0], b: at(e, last)[0], d: at(e, last)[0] - at(e, 0)[0] })).sort((p, q) => q.d - p.d);
  const nat = (i) => { const t = entities.reduce((s, e) => s + (at(e, i)?.[2] || 0), 0), o = entities.reduce((s, e) => s + (at(e, i) ? (at(e, i)[0] / 100) * at(e, i)[2] : 0), 0); return t ? (o / t) * 100 : null; };
  // First year (if any) in which more areas had more 65+ than under-15 residents than not.
  let crossover = null;
  for (let i = 0; i <= last; i++) { const xs = entities.filter((e) => at(e, i)); if (xs.length && xs.filter((e) => at(e, i)[0] > at(e, i)[1]).length > xs.length / 2) { crossover = periods[i]; break; } }
  const used_ = new Set(entities.map((e) => e.group));
  const items = [...regions.filter((r) => used_.has(r.id)), ...(used_.has("other") ? [{ id: "other", label: "Not mapped" }] : [])];
  return {
    slug: "area-ageing", kind: "bubble", periods, entities,
    x: { label: "Residents aged 65 and over", unit: "% of residents", scale: "linear" },
    y: { label: "Residents aged under 15", unit: "% of residents", scale: "linear" },
    size: { constant: false, label: "Residents", unit: "", max: Math.max(...entities.flatMap((e) => e.values.filter(Boolean).map((v) => v[2]))) },
    guides: [{ kind: "ratio", value: 1, label: "65+ = under-15" }],
    groups: items.length ? { label: "URA planning region", items } : null,
    facts: { from: periods[0], to: periods[last], areas: entities.length, national: [nat(0), nat(last)], oldest: { first: oldest(0)?.label, last: oldest(last) && { label: oldest(last).label, v: at(oldest(last), last)[0] } }, youngest: youngest(last) && { label: youngest(last).label, v: at(youngest(last), last)[0] }, fastest: fastest.slice(0, 3), crossover },
    stats: { periods: periods.length, entities: entities.length, dropped },
  };
}

// ---------- consumer prices by category ----------
// CPI divisions (COICOP-style, as SingStat labels them); sub-items are left out so nothing is counted twice.
const CPI_DIVISIONS = [
  [/^all items$/i, "all"], [/^food$/i, "Food"], [/^clothing/i, "Clothing & footwear"], [/^housing|housing & utilities/i, "Housing & utilities"],
  [/^household (durables|furnishing)|^furnishings/i, "Household durables & services"], [/^health/i, "Health care"], [/^transport$/i, "Transport"],
  [/^communication|information & communication/i, "Communication"], [/^recreation/i, "Recreation & culture"], [/^education$/i, "Education"],
  [/^miscellaneous/i, "Miscellaneous goods & services"],
];
export function cpiDivision(label) {
  const l = String(label).trim().replace(/\s+/g, " ");
  for (const [re, name] of CPI_DIVISIONS) if (re.test(l)) return name;
  return null;
}
/**
 * "Sixty years of prices": a bar race of CPI divisions. Views: the index (base year = 100) and
 * the change from a year earlier (%). rows: { rows, title } (annual CPI by division, any layout).
 */
export function buildPrices({ rows, title }) {
  const A = annualSeries(columnSeries(rows), { sum: false });
  const labels = [...A.series.keys()];
  const div = new Map(), skipped = [];
  for (const l of labels) { const d = cpiDivision(l); if (d && !div.has(d)) div.set(d, l); else skipped.push(l); }
  if (div.size < 5) throw new Error(`only ${div.size} CPI divisions among: ${labels.slice(0, 20).join(" | ")}`);
  const allLabel = div.get("all"); div.delete("all");
  const base = (String(title).match(/(\d{4})\s*(?:as base|=\s*100|base year)/i) || labels.join(" ").match(/(\d{4})\s*=\s*100/) || [])[1] || null;
  // Start one year in: the first year has no "change from the year before" to draw.
  const allYears = yearsOf(new Map([...div.values()].map((l) => [l, A.series.get(l)])));
  const years = allYears.slice(1), prevYear = allYears[0];
  const periods = years.map((t) => formatPeriod(t, "year"));
  const yoy = (vals) => vals.map((v, i) => (i && v != null && vals[i - 1] ? +(((v / vals[i - 1]) - 1) * 100).toFixed(2) : null));
  const entities = [...div].map(([name, l]) => {
    const s0 = A.series.get(l), vals = years.map((t) => s0.get(t) ?? null);
    return { id: slugOf(name), label: name, short: { "Miscellaneous goods & services": "Miscellaneous", "Household durables & services": "Household durables", "Clothing & footwear": "Clothing", "Recreation & culture": "Recreation", "Housing & utilities": "Housing" }[name], group: /food/i.test(name) ? "food" : /housing|transport/i.test(name) ? "big" : "other", v: { index: vals, yoy: yoy([s0.get(prevYear) ?? null, ...vals]).slice(1) } };
  });
  const allVals = allLabel ? years.map((t) => A.series.get(allLabel).get(t) ?? null) : null;
  const allPrev = allLabel ? A.series.get(allLabel).get(prevYear) ?? null : null;
  const last = periods.length - 1;
  const firstWith = (vals) => vals.findIndex((v) => v != null);
  const growth = entities.map((e) => { const i = firstWith(e.v.index); const a = e.v.index[i], b = e.v.index[last]; return i < 0 || b == null ? null : { label: e.label, at: periods[i], a, b, cagr: ((b / a) ** (1 / Math.max(1, last - i)) - 1) * 100 }; }).filter(Boolean).sort((p, q) => q.cagr - p.cagr);
  const allYoy = allVals ? yoy([allPrev, ...allVals]).slice(1) : null;
  const peak = allYoy ? allYoy.map((v, i) => [v, i]).filter(([v]) => v != null).sort((a, b) => b[0] - a[0])[0] : null;
  const low = allYoy ? allYoy.map((v, i) => [v, i]).filter(([v]) => v != null).sort((a, b) => a[0] - b[0])[0] : null;
  return {
    slug: "prices", kind: "barrace", periods, entities,
    views: [
      { id: "yoy", label: "Change in a year", axis: "Change in prices from the year before (%)", unit: "%", top: 12 },
      { id: "index", label: "Index", axis: `Consumer price index (${base ? `${base} = 100` : "base year = 100"})`, unit: "", top: 12 },
    ],
    groups: { label: "Category", items: [{ id: "food", label: "Food" }, { id: "big", label: "Housing & transport" }, { id: "other", label: "Everything else" }] },
    facts: { from: periods[0], to: periods[last], base, growth: { fastest: growth.slice(0, 2), slowest: growth.slice(-2).reverse() }, all: allVals ? { first: allVals[firstWith(allVals)], last: allVals[last], peak: peak && { at: periods[peak[1]], v: peak[0] }, low: low && { at: periods[low[1]], v: low[0] } } : null },
    stats: { periods: periods.length, entities: entities.length, grain: A.from, allItems: allLabel || null, divisions: [...div].map(([n, l]) => `${n} <- ${l}`), skipped: skipped.slice(0, 40) },
  };
}

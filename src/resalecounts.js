// Counting HDB resale transactions per town per month, for bubble size in the HDB towns story.
// Pure functions: used by scripts/freeze-resale-history.mjs (once, for the frozen 2008-2016
// tables), by scripts/build.mjs (every build, for the live 2017+ table) and by tests.
import { parsePeriod, formatPeriod } from "./parse.js";
import { townKey } from "./storydata.js";

/** The historical resale tables, found by title in the catalogue snapshot (never by guessed id). */
export const HISTORICAL = [
  { key: "approval-2000-2012", basis: "approval", title: /resale flat prices.*approval date.*2000.*feb.*2012/, expect: ["2000-01", "2012-02"] },
  { key: "registration-2012-2014", basis: "registration", title: /resale flat prices.*registration date.*mar.*2012.*dec.*2014/, expect: ["2012-03", "2014-12"] },
  { key: "registration-2015-2016", basis: "registration", title: /resale flat prices.*registration date.*jan.*2015.*dec.*2016/, expect: ["2015-01", "2016-12"] },
];
export const LIVE = { key: "registration-2017-on", basis: "registration", title: /resale flat prices.*registration date.*jan.*2017.*onwards/, id: "d_8b84c4ee58e3cfc0ece0d773c8ca6abc" };
export const FROZEN_RANGE = ["2008-01", "2016-12"];

const normTitle = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/**
 * Find each historical table in the catalogue by title. Throws, listing every resale-price title
 * seen, unless each pattern matches exactly one dataset.
 */
export function findHistorical(datasets, specs = HISTORICAL) {
  const resale = datasets.filter((d) => /resale flat prices/.test(normTitle(d.name)));
  const found = specs.map((sp) => ({ ...sp, matches: resale.filter((d) => sp.title.test(normTitle(d.name))) }));
  const bad = found.filter((f) => f.matches.length !== 1);
  if (bad.length) {
    throw new Error(`historical resale tables not uniquely found (${bad.map((b) => `${b.key}: ${b.matches.length} matches`).join("; ")}). ` +
      `Resale titles in catalogue: ${resale.map((d) => `${d.id} "${d.name}"`).join(" | ") || "none"}`);
  }
  return found.map(({ matches, ...sp }) => ({ ...sp, id: matches[0].id, name: matches[0].name }));
}

const monthKey = (t) => new Date(t).toISOString().slice(0, 7);
/**
 * Count rows per month and town: Map("YYYY-MM" -> Map(townKey -> [fourRoom, allTypes])).
 * Expects the resale-flat-prices columns (month, town, flat_type).
 */
export function countByMonth({ records, fields }) {
  const m = fields.find((f) => /^month$/i.test(f)) || fields.find((f) => /month|date/i.test(f));
  const town = fields.find((f) => /^town$/i.test(f)), ft = fields.find((f) => /flat.?type/i.test(f));
  if (!m || !town || !ft) throw new Error(`unexpected resale columns: ${fields.join(",")}`);
  const out = new Map();
  let rows = 0;
  for (const r of records) {
    const p = parsePeriod(r[m]); const k = townKey(r[town]);
    if (!p || !k) continue;
    const mk = monthKey(p.t);
    if (!out.has(mk)) out.set(mk, new Map());
    const row = out.get(mk);
    const c = row.get(k) || [0, 0];
    if (/^4[\s-]?(room|rm)$/i.test(String(r[ft]).trim())) c[0]++;
    c[1]++;
    row.set(k, c);
    rows++;
  }
  return { months: out, rows };
}

/**
 * Combine sources month by month. Each month is taken from exactly ONE source (the first in
 * `sources` that has it), so overlapping tables are never double-counted; overlaps are reported.
 * sources: [{ id, basis, months: Map }]. Returns { months, monthSource, overlaps }.
 */
export function mergeMonths(sources, [from, to] = ["0000-00", "9999-99"]) {
  const months = new Map(), monthSource = new Map(), overlaps = [];
  for (const s of sources) for (const [mk, row] of s.months) {
    if (mk < from || mk > to) continue;
    if (monthSource.has(mk)) { overlaps.push({ month: mk, kept: monthSource.get(mk), skipped: s.id }); continue; }
    months.set(mk, row); monthSource.set(mk, s.id);
  }
  return { months: new Map([...months].sort()), monthSource: new Map([...monthSource].sort()), overlaps };
}

/**
 * Roll months up to quarters: Map(quarterT -> Map(townKey -> fourRoomCount)).
 * A quarter is flagged "partial" if any of its 3 months is missing (it is then left out, so no
 * bubble shows a two-month count as a quarter), and "mixed" if its months come from tables with
 * different date bases (approval vs registration; kept, and flagged in the log and caveats).
 */
export function toQuarters(months, monthSource, basisOf = () => "") {
  const byQ = new Map();
  for (const [mk, row] of months) {
    const p = parsePeriod(mk); const d = new Date(p.t);
    const qt = Date.UTC(d.getUTCFullYear(), Math.floor(d.getUTCMonth() / 3) * 3, 1);
    if (!byQ.has(qt)) byQ.set(qt, { months: [], rows: [] });
    byQ.get(qt).months.push(mk); byQ.get(qt).rows.push(row);
  }
  const quarters = new Map(), flags = [];
  for (const [qt, { months: ms, rows }] of [...byQ].sort((a, b) => a[0] - b[0])) {
    const label = formatPeriod(qt, "quarter");
    if (ms.length < 3) { flags.push({ quarter: label, flag: "partial", detail: `only ${ms.join(", ")}; left out` }); continue; }
    const bases = new Set(ms.map((mk) => basisOf(monthSource.get(mk))));
    if (bases.size > 1) flags.push({ quarter: label, flag: "mixed", detail: ms.map((mk) => `${mk}: ${basisOf(monthSource.get(mk))} date (${monthSource.get(mk)})`).join("; ") });
    const sum = new Map();
    for (const row of rows) for (const [k, c] of row) sum.set(k, (sum.get(k) || 0) + c[0]);
    quarters.set(qt, sum);
  }
  return { quarters, flags };
}

/** Frozen-file (de)serialisation: plain JSON with months as "YYYY-MM" keys. */
export function freezeToJson({ sources, months, monthSource, overlaps }, fetchedAt) {
  return {
    version: 1,
    about: "HDB resale transactions per town per month (4-room, all flat types), counted once from data.gov.sg's historical resale tables. Values are [4-room, all types].",
    fetchedAt,
    range: FROZEN_RANGE,
    sources: sources.map(({ id, name, basis, key, rows, first, last }) => ({ id, name, basis, key, rows, first, last })),
    overlaps,
    monthSource: Object.fromEntries(monthSource),
    months: Object.fromEntries([...months].map(([mk, row]) => [mk, Object.fromEntries([...row].sort())])),
  };
}
export function frozenFromJson(j) {
  if (!j || j.version !== 1 || !j.months) throw new Error("unrecognised frozen resale file");
  return {
    sources: j.sources,
    months: new Map(Object.entries(j.months).map(([mk, row]) => [mk, new Map(Object.entries(row))])),
    monthSource: new Map(Object.entries(j.monthSource)),
  };
}
/** True when the frozen months cover the whole frozen range with no hole. */
export function frozenComplete(months, [from, to] = FROZEN_RANGE) {
  const missing = [];
  let [y, m] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) {
    const mk = `${y}-${String(m).padStart(2, "0")}`;
    if (!months.has(mk)) missing.push(mk);
    if (++m > 12) { m = 1; y++; }
  }
  return { ok: !missing.length, missing };
}

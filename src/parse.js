// Pure data helpers: no DOM, no network. Everything here is unit-tested in tests/parse.test.mjs.

/** Normalise one page of GET /v2/public/api/datasets into { datasets, pages }. */
export function parseCatalogPage(json) {
  if (!json || json.code !== 0 || !json.data || !Array.isArray(json.data.datasets)) {
    const msg = json && (json.errorMsg || json.message);
    throw new Error(msg ? `Catalogue error: ${msg}` : "Unexpected catalogue response");
  }
  const datasets = json.data.datasets
    .filter((d) => d && d.datasetId && d.name)
    .map((d) => ({
      id: String(d.datasetId),
      name: String(d.name).trim(),
      agency: String(d.managedByAgencyName || "Unknown agency").trim(),
      format: String(d.format || "").toUpperCase(),
      updated: d.lastUpdatedAt || d.lastUpdated || null,
      coverageStart: d.coverageStart || null,
      coverageEnd: d.coverageEnd || null,
      ...(isDeprecatedRecord(d) ? { deprecated: true } : {}),
      // Optional list fields, kept only when the response has them (used by discovery facets).
      ...(Number(d.datasetSize) > 0 ? { size: Number(d.datasetSize) } : {}),
      ...(typeof d.frequency === "string" && d.frequency ? { frequency: d.frequency } : {}),
      ...(Array.isArray(d.collectionIds) && d.collectionIds.length ? { collections: d.collectionIds.map(String) } : {}),
    }));
  return { datasets, pages: Number(json.data.pages) || 1 };
}

/**
 * Normalise GET /v2/public/api/datasets/{id}/metadata. The response schema isn't fully documented,
 * so read the common field names defensively; returns null when nothing usable is present.
 */
export function parseDatasetMeta(json, id) {
  const d = json && json.code === 0 && json.data ? json.data : null;
  if (!d || typeof d !== "object") return null;
  const name = d.name || d.datasetName || d.title;
  if (!name) return null;
  const agency = d.managedByAgencyName || d.managedBy || d.agencyName || d.agency || (d.owner && d.owner.name) || "";
  return {
    id: String(d.datasetId || id),
    name: String(name).trim(),
    agency: String(typeof agency === "string" ? agency : "").trim() || "Unknown agency",
    format: String(d.format || "").toUpperCase(),
    updated: d.lastUpdatedAt || d.lastUpdated || null,
    coverageStart: d.coverageStart || null,
    coverageEnd: d.coverageEnd || null,
    description: typeof d.description === "string" ? d.description.trim() : "",
    size: Number.isFinite(Number(d.datasetSize)) && d.datasetSize !== null && d.datasetSize !== "" ? Number(d.datasetSize) : null,
    deprecated: isDeprecatedRecord(d),
  };
}

/** data.gov.sg marks retired datasets with isDeprecated (metadata) or a non-active status. */
export const isDeprecatedRecord = (d) => d?.isDeprecated === true || /^deprecated$/i.test(String(d?.status || ""));

/** Only tabular datasets can be charted. */
export const isChartable = (d) => d.format === "CSV" || d.format === "";

/**
 * Normalise a rows response. Supports the documented CKAN-style datastore_search
 * shape ({success, result:{records, fields, total}}) and the v2 list-rows shape
 * ({code:0, data:{rows, ...}}).
 */
export function parseRows(json) {
  let records, fields, total;
  if (json && json.success === true && json.result) {
    records = json.result.records || [];
    fields = (json.result.fields || []).map((f) => f.id).filter(Boolean);
    total = Number(json.result.total);
  } else if (json && json.code === 0 && json.data) {
    // v2 list-rows: schema isn't documented in detail, so accept objects or arrays + column names.
    const d = json.data;
    const raw = d.rows || d.records || [];
    const cols = (d.columns || d.fields || []).map((c) => (typeof c === "string" ? c : c && (c.id || c.name))).filter(Boolean);
    records = raw.map((r) => (Array.isArray(r) ? Object.fromEntries(cols.map((c, i) => [c, r[i]])) : r)).filter((r) => r && typeof r === "object");
    fields = cols;
    total = Number(d.total ?? d.totalRows ?? d.count);
  } else {
    const msg = json && (json.error?.message || json.errorMsg || json.message);
    throw new Error(msg ? `Data error: ${msg}` : "Unexpected data response");
  }
  if (!fields.length && records.length) {
    // Detect columns from the first rows (union, first-seen order).
    const seen = new Set();
    for (const r of records.slice(0, 50)) for (const k of Object.keys(r)) seen.add(k);
    fields = [...seen];
  }
  fields = fields.filter((f) => f !== "_id" && f !== "_full_count" && f !== "rank");
  return { records, fields, total: Number.isFinite(total) ? total : records.length };
}

// ---------- values ----------

const MISSING = new Set(["", "na", "n.a.", "n/a", "-", "--", "nil", "null", "s", "x", ".."]);

/** Parse a number from a cell; returns null for blanks/suppressed markers. */
export function toNumber(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (v == null) return null;
  const s = String(v).trim();
  if (MISSING.has(s.toLowerCase())) return null;
  const cleaned = s.replace(/[,\s$%]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(cleaned)) return null;
  return Number(cleaned);
}

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/**
 * Parse common data.gov.sg period strings into { t (ms UTC), grain }.
 * Handles: 2019, 2019-03, 2019-03-15, 2019-Q1, 2019Q1, 2019 1Q, 2019 Q1, 2019Mar, 2019 Mar, Mar-2019,
 * 2019-H1, 2019-W05 (approximate).
 */
export function parsePeriod(v) {
  if (v == null) return null;
  const s = String(v).trim();
  let m;
  if ((m = s.match(/^(\d{4})$/))) return per(+m[1], 0, 1, "year");
  if ((m = s.match(/^(\d{4})[-/](\d{1,2})$/)) && +m[2] >= 1 && +m[2] <= 12) return per(+m[1], +m[2] - 1, 1, "month");
  if ((m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T ].*)?$/))) return day(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/))) return day(+m[3], +m[2], +m[1]); // dd/mm/yyyy (SG)
  if ((m = s.match(/^(\d{4})\s*-?\s*Q([1-4])$/i)) || (m = s.match(/^(\d{4})\s*([1-4])Q$/i)))
    return per(+m[1], (+m[2] - 1) * 3, 1, "quarter");
  if ((m = s.match(/^(\d{4})\s*-?\s*H([12])$/i))) return per(+m[1], (+m[2] - 1) * 6, 1, "half");
  if ((m = s.match(/^(\d{4})\s*-?\s*([A-Za-z]{3})[a-z]*$/)) && MONTHS.includes(m[2].toLowerCase()))
    return per(+m[1], MONTHS.indexOf(m[2].toLowerCase()), 1, "month");
  if ((m = s.match(/^([A-Za-z]{3})[a-z]*[-\s](\d{4})$/)) && MONTHS.includes(m[1].toLowerCase()))
    return per(+m[2], MONTHS.indexOf(m[1].toLowerCase()), 1, "month");
  if ((m = s.match(/^(\d{4})-?W(\d{1,2})$/i))) return { t: Date.UTC(+m[1], 0, 1 + (+m[2] - 1) * 7), grain: "week" };
  return null;
}
function day(y, mo, d) {
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const p = per(y, mo - 1, d, "day");
  return p && new Date(p.t).getUTCDate() === d ? p : null;
}
function per(y, mo, d, grain) {
  if (y < 1800 || y > 2200) return null;
  const t = Date.UTC(y, mo, d);
  return Number.isNaN(t) ? null : { t, grain };
}

const GRAIN_RANK = { day: 0, week: 1, month: 2, quarter: 3, half: 4, year: 5 };

export function formatPeriod(t, grain) {
  const d = new Date(t);
  const y = d.getUTCFullYear();
  const mo = d.getUTCMonth();
  switch (grain) {
    case "year": return String(y);
    case "half": return `${y} H${mo < 6 ? 1 : 2}`;
    case "quarter": return `${y} Q${Math.floor(mo / 3) + 1}`;
    case "month": return `${MONTHS[mo][0].toUpperCase()}${MONTHS[mo].slice(1)} ${y}`;
    default: return d.toISOString().slice(0, 10);
  }
}

const compact = new Intl.NumberFormat("en-SG", { notation: "compact", maximumFractionDigits: 1 });
const full = [0, 1, 2, 3].map((d) => new Intl.NumberFormat("en-SG", { maximumFractionDigits: d }));
/** Format for display: big numbers lose decimals; "compact" shortens 10,000+ to 10K. */
/** "1.2 MB" style sizes for byte counts. */
export function formatBytes(n) {
  if (!Number.isFinite(n) || n < 0) return "";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
  return `${i ? n.toFixed(n < 10 ? 1 : 0) : n} ${u[i]}`;
}

export function formatNumber(n, mode = "full") {
  if (n == null || !Number.isFinite(n)) return "–";
  const a = Math.abs(n);
  if (mode === "compact" && a >= 10000) return compact.format(n);
  return full[a >= 1000 ? 0 : a >= 100 ? 1 : a >= 1 ? 2 : 3].format(n);
}

/** Human label for a column id: "resale_price" -> "Resale price". */
export function humanize(id) {
  const s = String(id).replace(/[_]+/g, " ").replace(/\s+/g, " ").trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Pull a unit out of a column name, e.g. "Price ($)" -> "$", "rate_percent" -> "%". */
export function guessUnit(id) {
  const s = String(id);
  const paren = s.match(/\(([^)]{1,24})\)\s*$/);
  if (paren) return paren[1];
  if (/(percent|pct|_rate$|percentage)/i.test(s)) return "%";
  if (/(price|_sgd|dollars?|revenue|income|expenditure|wage)/i.test(s)) return "S$";
  return "";
}

// ---------- inference ----------

const TIME_NAME = /^(year|month|quarter|date|period|week|day|financial_year|fy|time|half)$|(_year|_month|_date|_quarter|_period)$/i;
const VALUE_NAME = /(value|count|number|no_of|total|amount|price|rate|index|percent|volume|population|sales|qty|quantity)/i;
const MEAN_NAME = /(price|rate|index|percent|pct|average|avg|mean|median|per_|ratio|yield|temperature|score)/i;

/** Profile every column over a sample of records. */
export function profileColumns(records, fields, sampleSize = 2000) {
  const sample = records.slice(0, sampleSize);
  return fields.map((id) => {
    let num = 0, period = 0, nonEmpty = 0;
    const uniq = new Set();
    const grains = {};
    for (const r of sample) {
      const v = r[id];
      if (v == null || MISSING.has(String(v).trim().toLowerCase())) continue;
      nonEmpty++;
      if (uniq.size <= 500) uniq.add(String(v));
      const p = parsePeriod(v);
      if (p) { period++; grains[p.grain] = (grains[p.grain] || 0) + 1; }
      else if (toNumber(v) != null) num++;
    }
    const grain = Object.entries(grains).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    // A bare 4-digit year column counts as both numeric and a period.
    const yearLike = grain === "year";
    return {
      id,
      nonEmpty,
      unique: uniq.size,
      numericRatio: nonEmpty ? (num + (yearLike ? period : 0)) / nonEmpty : 0,
      periodRatio: nonEmpty ? period / nonEmpty : 0,
      grain,
    };
  });
}

/**
 * Detect "wide" tables (SingStat style): one label column plus many period-named columns,
 * e.g. DataSeries | 2023Q1 | 2023Q2 | ...  Returns { labelField, periodFields } or null.
 */
export function detectWide(fields) {
  const periodFields = fields.filter((f) => parsePeriod(f));
  if (periodFields.length < 3 || periodFields.length < fields.length * 0.5) return null;
  const labelField = fields.find((f) => !parsePeriod(f));
  if (!labelField) return null;
  return { labelField, periodFields };
}

/** Turn a wide table into long rows: { period, series, value }. */
export function wideToLong(records, wide) {
  const out = [];
  for (const r of records) {
    for (const pf of wide.periodFields) out.push({ period: pf, series: r[wide.labelField], value: r[pf] });
  }
  return out;
}

// ---------- measure columns ----------
// Long statistical tables (e.g. SingStat via data.gov.sg: year | level_1 | value) stack several
// different measures in one value column: births next to fertility rates, % of GDP lines next to
// each other. Summing or averaging across them produces nonsense, so such a "measure" column must
// be filtered to one value. A column counts as a measure column when there are several rows per
// period and its name is a known label column, its labels carry different units, or the typical
// values of its categories differ by 5x or more.
const MEASURE_NAME = /^(level_\d+|data_?series|indicator|measure|variable|statistic)$/i;
const HEADLINE_LABEL = /^(total|all|overall)\b/i;

const unitOf = (label) => (String(label).match(/\(([^)]+)\)\s*$/) || [])[1]?.toLowerCase() || "";
function median(a) { const s = a.slice().sort((x, y) => x - y); const n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : 0; }
const xKey = (r, x, xKind) => (xKind === "time" ? parsePeriod(r[x])?.t ?? null : String(r[x] ?? ""));

/** Pick the default value for a measure: a preferred match, else a "Total/All/Overall" label, else the first seen. */
export function pickHeadline(values, prefer) {
  return (prefer && values.find((v) => prefer.test(v))) ?? values.find((v) => HEADLINE_LABEL.test(String(v).trim())) ?? values[0];
}

/**
 * Detect measure columns that must be filtered for (x, y) to mean one thing.
 * Returns [{ col, values: [in first-seen order], value: default pick }], applied in order.
 */
export function measureFilters(records, fields, { x, y, xKind }, { prefer } = {}) {
  const filters = [];
  let recs = records;
  const used = new Set([x, y]);
  for (let guard = 0; guard < 3; guard++) {
    // Several rows per period/category?
    const seen = new Set(); let dup = false;
    for (const r of recs) { const k = xKey(r, x, xKind); if (k == null) continue; if (seen.has(k)) { dup = true; break; } seen.add(k); }
    if (!dup) break;
    let best = null;
    for (const col of fields) {
      if (used.has(col)) continue;
      const groups = new Map();
      for (const r of recs) {
        const v = r[col]; if (v == null || v === "") continue;
        const key = String(v);
        if (!groups.has(key)) groups.set(key, []);
        const n = toNumber(r[y]); if (n != null) groups.get(key).push(Math.abs(n));
      }
      if (groups.size < 2 || groups.size > 200) continue;
      const labels = [...groups.keys()];
      if (labels.every((l) => toNumber(l) != null || parsePeriod(l))) continue; // numeric/date column, not a label
      const units = new Set(labels.map(unitOf).filter(Boolean));
      const meds = [...groups.values()].map(median).filter((m) => m > 0);
      const ratio = meds.length > 1 ? Math.max(...meds) / Math.min(...meds) : 1;
      const score = (MEASURE_NAME.test(col) ? 3 : 0) + (units.size > 1 ? 2 : 0) + (ratio >= 5 ? 1 : 0);
      if (score && (!best || score > best.score)) best = { col, labels, score };
    }
    if (!best) break;
    const value = pickHeadline(best.labels, prefer);
    filters.push({ col: best.col, values: best.labels, value });
    used.add(best.col);
    recs = recs.filter((r) => String(r[best.col] ?? "") === value);
  }
  return filters;
}

/** Keep only the records matching every filter. */
export const applyFilters = (records, filters = []) =>
  filters.length ? records.filter((r) => filters.every((f) => String(r[f.col] ?? "") === f.value)) : records;

/**
 * Pick sensible defaults for a chart.
 * Returns { x, y, series, xKind: 'time'|'category', type: 'line'|'bar', agg: 'sum'|'mean' } or null.
 */
export function inferSpec(records, fields, { prefer } = {}) {
  if (!records.length || !fields.length) return null;
  const base = inferBase(records, fields);
  if (!base) return null;
  const filters = measureFilters(records, fields, base, { prefer });
  if (!filters.length) return { ...base, filters };
  // Re-choose the split among the columns that are not measures, on the filtered rows.
  const rest = applyFilters(records, filters);
  const again = inferBase(rest, fields.filter((f) => !filters.some((m) => m.col === f)), { x: base.x, y: base.y });
  return { ...(again || base), filters, series: again?.series || "" };
}

function inferBase(records, fields, fixed = {}) {
  if (!records.length || !fields.length) return null;
  const prof = profileColumns(records, fields);
  const by = Object.fromEntries(prof.map((p) => [p.id, p]));

  const timeCands = prof
    .filter((p) => p.periodRatio >= 0.9 && p.nonEmpty > 0)
    .sort((a, b) => (TIME_NAME.test(b.id) - TIME_NAME.test(a.id)) || (GRAIN_RANK[a.grain] - GRAIN_RANK[b.grain]));
  const x = fixed.x !== undefined ? (timeCands.some((t) => t.id === fixed.x) ? fixed.x : null) : timeCands[0]?.id || null;

  // Four-digit values (2100 mm of rain, 1990 visitors) also parse as years; once another column is
  // the time axis, a year-like column not named like a time column is a number, not a date.
  const numeric = prof.filter((p) => p.id !== x && p.numericRatio >= 0.8 && p.unique > 1 &&
    (p.periodRatio < 0.5 || (x && p.grain === "year" && !TIME_NAME.test(p.id))));
  const y = fixed.y && numeric.some((p) => p.id === fixed.y) ? fixed.y : (numeric.find((p) => VALUE_NAME.test(p.id)) || numeric[numeric.length - 1])?.id;
  if (!y) return null;

  const cats = prof.filter((p) => p.id !== x && p.id !== y && p.numericRatio < 0.5 && p.periodRatio < 0.5 && p.unique >= 2);

  if (x) {
    // Series: a low-cardinality text column (2..8), preferring the fewest distinct values >= 2.
    const s = cats.filter((p) => p.unique <= 8).sort((a, b) => a.unique - b.unique)[0];
    return { x, y, series: s?.id || "", xKind: "time", type: "line", agg: MEAN_NAME.test(y) ? "mean" : "sum", grain: by[x].grain };
  }
  // No time column: bar chart over the best category.
  const c = (fixed.x && cats.find((p) => p.id === fixed.x)) || cats.sort((a, b) => Math.abs(a.unique - 12) - Math.abs(b.unique - 12))[0];
  if (!c) return null;
  return { x: c.id, y, series: "", xKind: "category", type: "bar", agg: MEAN_NAME.test(y) ? "mean" : "sum", grain: null };
}

/**
 * Aggregate records into chart-ready series.
 * Returns { kind, grain, series: [{ name, points: [{x, label, y, n}] }] } sorted by x.
 * Category charts keep the top `maxCategories` by value.
 */
export function buildSeries(records, spec, { maxSeries = 6, maxCategories = 20 } = {}) {
  const { x, y, series: sField, xKind, agg } = spec;
  records = applyFilters(records, spec.filters);
  const groups = new Map(); // seriesName -> Map(xKey -> {sum, n, label, x})
  let grain = null;
  for (const r of records) {
    const val = toNumber(r[y]);
    if (val == null && agg !== "count") continue;
    let key, label, xv;
    if (xKind === "time") {
      const p = parsePeriod(r[x]);
      if (!p) continue;
      grain = grain || p.grain;
      key = p.t; xv = p.t;
    } else {
      label = r[x] == null || r[x] === "" ? "(blank)" : String(r[x]);
      key = label;
    }
    const sName = sField ? String(r[sField] ?? "(blank)") : "";
    if (!groups.has(sName)) groups.set(sName, new Map());
    const g = groups.get(sName);
    const cell = g.get(key) || { sum: 0, n: 0, x: xv, label, vals: agg === "median" ? [] : null };
    cell.sum += val ?? 0; cell.n++;
    if (cell.vals && val != null) cell.vals.push(val);
    g.set(key, cell);
  }
  const value = (c) => (agg === "mean" ? c.sum / c.n : agg === "count" ? c.n : agg === "median" ? medianOf(c.vals) : c.sum);
  let out = [...groups.entries()].map(([name, g]) => ({
    name,
    points: [...g.values()].map((c) => ({
      x: c.x,
      label: xKind === "time" ? formatPeriod(c.x, grain) : c.label,
      y: value(c),
      n: c.n,
    })),
  }));
  // Fold extra series by total magnitude; colour follows entity so sort by name after picking.
  if (out.length > maxSeries) {
    out.sort((a, b) => sumAbs(b) - sumAbs(a));
    out = out.slice(0, maxSeries);
  }
  out.sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  for (const s of out) {
    if (xKind === "time") s.points.sort((a, b) => a.x - b.x);
    else s.points.sort((a, b) => b.y - a.y);
  }
  let truncated = false;
  if (xKind === "category" && out[0] && out[0].points.length > maxCategories) {
    out[0].points = out[0].points.slice(0, maxCategories);
    truncated = true;
  }
  return { kind: xKind, grain, series: out, foldedSeries: groups.size - out.length, truncated };
}
const sumAbs = (s) => s.points.reduce((a, p) => a + Math.abs(p.y), 0);

function medianOf(v) {
  if (!v?.length) return NaN;
  const s = v.slice().sort((a, b) => a - b), n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

/** How many decimals the source writes for a column ("1.0" -> 1), capped at 3. */
export function sourceDecimals(records, field, sample = 500) {
  let d = 0;
  for (const r of records.slice(0, sample)) {
    const m = String(r[field] ?? "").trim().match(/\.(\d+)$/);
    if (m && toNumber(r[field]) != null) d = Math.max(d, m[1].length);
  }
  return Math.min(d, 3);
}

// ---------- search ----------

const norm = (s) => s.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, " ");

/** Build a lightweight search index over datasets. */
export function buildIndex(datasets) {
  return datasets.map((d) => ({ d, name: norm(d.name), agency: norm(d.agency) }));
}

/**
 * Multi-term AND search across name + agency, ranked: name prefix > word start > substring; agency matches weaker.
 */
export function search(index, query, limit = 60) {
  const terms = norm(query).split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  const scored = [];
  outer: for (const e of index) {
    let score = 0;
    for (const t of terms) {
      const s = termScore(e.name, t) * 3 + termScore(e.agency, t);
      if (!s) continue outer;
      score += s;
    }
    scored.push([score, e.d]);
  }
  scored.sort((a, b) => b[0] - a[0] || (b[1].updated || "").localeCompare(a[1].updated || ""));
  return scored.slice(0, limit).map((s) => s[1]);
}
function termScore(hay, t) {
  const i = hay.indexOf(t);
  if (i < 0) return 0;
  if (i === 0) return 3;
  return hay[i - 1] === " " ? 2 : 1;
}

/** Nice axis ticks. */
export function niceTicks(min, max, count = 5) {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [0, 1];
  if (min === max) { const pad = Math.abs(min) * 0.1 || 1; min -= pad; max += pad; }
  const step = niceStep((max - min) / count);
  const start = Math.floor(min / step) * step;
  const ticks = [];
  // Always end on a tick at or above the maximum, so no mark is drawn past the top gridline.
  for (let v = start, i = 0; i < 50; v += step, i++) {
    ticks.push(+v.toPrecision(12));
    if (v >= max - step * 1e-9) break;
  }
  return ticks;
}
function niceStep(raw) {
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const f = raw / p;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * p;
}

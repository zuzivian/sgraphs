// Charts for "record" tables: one row per thing (a petition, a licence, a bus stop) and no numeric
// measure to plot. Everything here is counted from the rows; nothing is estimated. Pure functions,
// shared by the dataset page (src/records.js), build-time sparklines and the tests.
import { parsePeriod, toNumber, formatPeriod } from "./parse.js";

const MISSING = new Set(["", "na", "n.a.", "n/a", "-", "null", "nil", "none", "--", "..", "x", "s"]);
const blank = (v) => v == null || MISSING.has(String(v).trim().toLowerCase());
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const DAY = 86400000;

/** A date in any form data.gov.sg uses, incl. "05-Mar-2021", "5 March 2021", "2021-03-05 10:00:00". */
export function recordDate(v) {
  if (blank(v)) return null;
  const s = String(v).trim();
  const p = parsePeriod(s);
  if (p) return p;
  let m;
  if ((m = s.match(/^(\d{1,2})[-\s/]([A-Za-z]{3})[a-z]*\.?[-\s/,]+(\d{4})(?:[T ,].*)?$/)) && MON.includes(m[2].toLowerCase())) {
    const t = Date.UTC(+m[3], MON.indexOf(m[2].toLowerCase()), +m[1]);
    return new Date(t).getUTCDate() === +m[1] ? { t, grain: "day" } : null;
  }
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) { const t = Date.UTC(+m[1], +m[2] - 1, +m[3]); return +m[2] >= 1 && +m[2] <= 12 && new Date(t).getUTCDate() === +m[3] ? { t, grain: "day" } : null; }
  return null;
}

// Columns whose values identify a person or a case: never shown, only counted.
const PRIVATE = /(^|_)(name|names|nric|fin|passport|uen|address|addr|contact|phone|tel|mobile|email|e_mail|bankrupt\w*_no|case_no|case_number|petition_no|ic|id_no)($|_)|name$/i;
const NRIC = /^[STFGM]\d{7}[A-Z]$/i;
const POSTAL_NAME = /postal|post_code|postcode|zip/i;
/** "S 018956" / "Singapore 018956" -> "018956". */
export const postalOf = (v) => String(v ?? "").trim().replace(/^(singapore|s)\s*\(?/i, "").replace(/\)$/, "");

/**
 * Column roles for a record table. Returns
 * { dates: [{ id, grain, ratio }], pairs: [[startId, endId]], cats: [{ id, unique }],
 *   geo: { lat, lon } | null, postal: id | null, text: [{ id, unique, private }], rows }.
 */
export function recordRoles(records, fields, { sample = 3000 } = {}) {
  const rows = records.slice(0, sample);
  const cols = fields.filter((f) => f !== "_id");
  const out = { dates: [], pairs: [], cats: [], geo: null, postal: null, text: [], rows: records.length };
  const info = cols.map((id) => {
    let n = 0, dates = 0, nums = 0, six = 0, nric = 0;
    const grains = {}, uniq = new Set(), numVals = [];
    for (const r of rows) {
      const v = r[id];
      if (blank(v)) continue;
      n++;
      const s = String(v).trim();
      if (uniq.size <= 200) uniq.add(s);
      const d = recordDate(s);
      if (d && !/^\d{1,6}$/.test(s)) { dates++; grains[d.grain] = (grains[d.grain] || 0) + 1; }
      else if (d && /^\d{4}$/.test(s)) { dates++; grains.year = (grains.year || 0) + 1; }
      const x = toNumber(s);
      if (x != null) { nums++; if (numVals.length < 500) numVals.push(x); }
      if (/^\d{6}$/.test(postalOf(s))) six++;
      if (NRIC.test(s)) nric++;
    }
    const grain = Object.entries(grains).sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    return { id, n, dateRatio: n ? dates / n : 0, numRatio: n ? nums / n : 0, sixRatio: n ? six / n : 0, nric: n && nric / n > 0.5, grain, unique: uniq.size, numVals };
  });
  const inRange = (vals, lo, hi) => vals.length && vals.filter((v) => v >= lo && v <= hi).length / vals.length > 0.95;
  const lat = info.find((c) => /(^|_)(lat|latitude)$/i.test(c.id) && c.numRatio > 0.9 && inRange(c.numVals, 1.1, 1.5));
  const lon = info.find((c) => /(^|_)(lon|lng|long|longitude)$/i.test(c.id) && c.numRatio > 0.9 && inRange(c.numVals, 103.5, 104.2));
  if (lat && lon) out.geo = { lat: lat.id, lon: lon.id };
  for (const c of info) {
    if (!c.n || c === lat || c === lon) continue;
    if (c.dateRatio >= 0.9 && c.grain && !(c.grain === "year" && !/year|yr|date|period/i.test(c.id))) { out.dates.push({ id: c.id, grain: c.grain, ratio: c.dateRatio }); continue; }
    if (!out.postal && c.sixRatio >= 0.9 && (POSTAL_NAME.test(c.id) || !c.unique || c.unique > 20)) { out.postal = c.id; continue; }
    const priv = PRIVATE.test(c.id) || c.nric;
    if (!priv && c.unique >= 2 && c.unique <= 60 && c.n / rows.length >= 0.5) { out.cats.push({ id: c.id, unique: c.unique }); continue; }
    if (c.numRatio > 0.9 && !priv && c.unique <= 60) continue; // small numeric codes: not a measure, not text
    out.text.push({ id: c.id, unique: c.unique > 200 ? null : c.unique, private: priv });
  }
  // Date pairs: start-like then end-like names, else the first two date columns in order.
  const ds = out.dates.map((d) => d.id);
  const start = ds.find((d) => /(start|from|begin|open|issue|file|filed|petition|commence|registr|apply|applied|admission|effective)/i.test(d));
  const end = ds.find((d) => d !== start && /(end|to$|until|close|expir|discharg|cancel|complet|annul|termin|release|cessation)/i.test(d));
  if (start && end) out.pairs.push([start, end]);
  else if (ds.length >= 2) out.pairs.push([ds[0], ds[1]]);
  out.cats.sort((a, b) => a.unique - b.unique);
  return out;
}

/** Bin size for a span of dates, never finer than the column itself. */
export function binFor(minT, maxT, colGrain = "day") {
  const days = (maxT - minT) / DAY;
  const want = days <= 120 ? "day" : days <= 366 * 15 ? "month" : "year";
  const rank = { day: 0, week: 1, month: 2, quarter: 3, half: 4, year: 5 };
  return (rank[colGrain] ?? 0) > rank[want] ? (colGrain === "week" ? "month" : colGrain) : want;
}
const binStart = (t, g) => { const d = new Date(t), y = d.getUTCFullYear(), m = d.getUTCMonth(); return g === "year" ? Date.UTC(y, 0, 1) : g === "quarter" ? Date.UTC(y, m - (m % 3), 1) : g === "half" ? Date.UTC(y, m < 6 ? 0 : 6, 1) : g === "month" ? Date.UTC(y, m, 1) : Date.UTC(y, m, d.getUTCDate()); };
const nextBin = (t, g) => { const d = new Date(t), y = d.getUTCFullYear(), m = d.getUTCMonth(); return g === "year" ? Date.UTC(y + 1, 0, 1) : g === "quarter" ? Date.UTC(y, m + 3, 1) : g === "half" ? Date.UTC(y, m + 6, 1) : g === "month" ? Date.UTC(y, m + 1, 1) : t + DAY; };

/**
 * Records per day/month/year from one date column, with empty bins filled with 0 (a quiet month is
 * a real zero, not a gap). Returns { grain, points: [{ x, label, y }], skipped, first, last,
 * partialLast } or null when no row has a date.
 */
export function countOverTime(records, col, { grain: forced, colGrain = "day" } = {}) {
  const ts = [];
  let skipped = 0;
  for (const r of records) { const d = recordDate(r[col]); if (d) ts.push(d.t); else skipped++; }
  if (!ts.length) return null;
  let lo = Infinity, hi = -Infinity;
  for (const t of ts) { if (t < lo) lo = t; if (t > hi) hi = t; }
  const grain = forced || binFor(lo, hi, colGrain);
  const counts = new Map();
  for (const t of ts) { const k = binStart(t, grain); counts.set(k, (counts.get(k) || 0) + 1); }
  const points = [];
  for (let k = binStart(lo, grain), guard = 0; k <= hi && guard < 20000; k = nextBin(k, grain), guard++) points.push({ x: k, label: formatPeriod(k, grain), y: counts.get(k) || 0 });
  // The newest bin is partial when the newest record falls before that bin's last day.
  const partialLast = grain !== "day" && colGrain === "day" && nextBin(binStart(hi, grain), grain) - hi > DAY;
  return { grain, points, skipped, first: lo, last: hi, partialLast };
}

/** Records per weekday (Mon..Sun) from a daily date column. */
export function countByWeekday(records, col) {
  const names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], c = [0, 0, 0, 0, 0, 0, 0];
  let n = 0;
  for (const r of records) { const d = recordDate(r[col]); if (d && d.grain === "day") { c[(new Date(d.t).getUTCDay() + 6) % 7]++; n++; } }
  return n ? names.map((label, i) => ({ label, y: c[i] })) : null;
}

/** Per-day counts for a calendar: the last `years` calendar years that have records. */
export function calendarDays(records, col, { years = 3 } = {}) {
  const counts = new Map();
  for (const r of records) { const d = recordDate(r[col]); if (d && d.grain === "day") counts.set(d.t, (counts.get(d.t) || 0) + 1); }
  if (!counts.size) return null;
  const ys = [...new Set([...counts.keys()].map((t) => new Date(t).getUTCFullYear()))].sort((a, b) => b - a).slice(0, years);
  const max = Math.max(...counts.values());
  return { years: ys, counts, max, first: Math.min(...counts.keys()), last: Math.max(...counts.keys()) };
}

/** Top-n categories by count, the rest folded into "Other", blanks counted separately. */
export function countByCategory(records, col, { top = 15 } = {}) {
  const c = new Map();
  let blanks = 0;
  for (const r of records) { const v = r[col]; if (blank(v)) { blanks++; continue; } const k = String(v).trim().replace(/\s+/g, " "); c.set(k, (c.get(k) || 0) + 1); }
  const all = [...c].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const points = all.slice(0, top).map(([label, y]) => ({ label, y }));
  const rest = all.slice(top);
  if (rest.length) points.push({ label: `Other (${rest.length} more)`, y: rest.reduce((a, [, y]) => a + y, 0), other: true });
  return { points, distinct: all.length, blanks };
}

/** Counts per period for the top categories: one series each (shared axis), the rest folded. */
export function categoryOverTime(records, cat, date, { top = 6, colGrain = "day" } = {}) {
  const tot = countByCategory(records, cat, { top });
  const keep = new Set(tot.points.filter((p) => !p.other).map((p) => p.label));
  const ts = records.map((r) => recordDate(r[date])).filter(Boolean).map((d) => d.t);
  if (!ts.length) return null;
  const lo = Math.min(...ts), hi = Math.max(...ts);
  const grain = binFor(lo, hi, colGrain) === "day" ? "month" : binFor(lo, hi, colGrain);
  const bins = [];
  for (let k = binStart(lo, grain); k <= hi; k = nextBin(k, grain)) bins.push(k);
  const series = new Map([...keep].map((k) => [k, new Map()]));
  if (tot.points.some((p) => p.other)) series.set("Other", new Map());
  for (const r of records) {
    const d = recordDate(r[date]); if (!d || blank(r[cat])) continue;
    const k = String(r[cat]).trim().replace(/\s+/g, " "), name = keep.has(k) ? k : "Other";
    const m = series.get(name), b = binStart(d.t, grain);
    m.set(b, (m.get(b) || 0) + 1);
  }
  return { grain, series: [...series].map(([name, m]) => ({ name, points: bins.map((x) => ({ x, label: formatPeriod(x, grain), y: m.get(x) || 0 })) })) };
}

const pctl = (sorted, q) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))))];
/**
 * Distribution of (end − start) in days. Bins cover 0..99th percentile with a final "or more" bin.
 * Returns { bins: [{ label, y, lo, hi }], n, median, p90, negative, missing, unit } or null.
 */
export function durations(records, a, b, { bins: nb = 16 } = {}) {
  const ds = [];
  let negative = 0, missing = 0;
  for (const r of records) {
    const x = recordDate(r[a]), y = recordDate(r[b]);
    if (!x || !y) { missing++; continue; }
    const d = Math.round((y.t - x.t) / DAY);
    if (d < 0) { negative++; continue; }
    ds.push(d);
  }
  if (ds.length < 5) return null;
  ds.sort((p, q) => p - q);
  const p99 = pctl(ds, 0.99), median = pctl(ds, 0.5), p90 = pctl(ds, 0.9);
  const unit = p99 > 3 * 365 ? "years" : p99 > 120 ? "months" : "days";
  const per = unit === "years" ? 365.25 : unit === "months" ? 30.44 : 1;
  const span = Math.max(1, p99 / per);
  const raw = span / nb, mag = 10 ** Math.floor(Math.log10(raw));
  const w = ([1, 2, 2.5, 5, 10].find((s) => s * mag >= raw) || 10) * mag;
  const out = [];
  for (let lo = 0; lo < span; lo += w) out.push({ lo, hi: lo + w, y: 0 });
  const last = { lo: out.length * w, hi: Infinity, y: 0 };
  for (const d of ds) { const v = d / per, i = Math.floor(v / w); (i < out.length ? out[i] : last).y++; }
  if (last.y) out.push(last);
  const f = (v) => String(+v.toFixed(2));
  for (const x of out) x.label = x.hi === Infinity ? `${f(x.lo)}+ ${unit}` : `${f(x.lo)}–${f(x.hi)} ${unit}`;
  return { bins: out, n: ds.length, median, p90, negative, missing, unit, per };
}

// Postal sector (first 2 digits) -> URA postal district.
export const DISTRICTS = [
  [1, "Raffles Place, Marina", [1, 2, 3, 4, 5, 6]], [2, "Tanjong Pagar, Chinatown", [7, 8]], [3, "Queenstown, Tiong Bahru", [14, 15, 16]],
  [4, "Telok Blangah, HarbourFront", [9, 10]], [5, "Pasir Panjang, Clementi", [11, 12, 13]], [6, "City Hall, Beach Road", [17]],
  [7, "Middle Road, Golden Mile", [18, 19]], [8, "Little India, Farrer Park", [20, 21]], [9, "Orchard, River Valley", [22, 23]],
  [10, "Bukit Timah, Holland", [24, 25, 26, 27]], [11, "Novena, Thomson", [28, 29, 30]], [12, "Balestier, Toa Payoh", [31, 32, 33]],
  [13, "MacPherson, Braddell", [34, 35, 36, 37]], [14, "Geylang, Eunos", [38, 39, 40, 41]], [15, "Katong, Joo Chiat", [42, 43, 44, 45]],
  [16, "Bedok, Upper East Coast", [46, 47, 48]], [17, "Loyang, Changi", [49, 50, 81]], [18, "Tampines, Pasir Ris", [51, 52]],
  [19, "Serangoon Garden, Hougang, Punggol", [53, 54, 55, 82]], [20, "Bishan, Ang Mo Kio", [56, 57]], [21, "Upper Bukit Timah, Clementi Park", [58, 59]],
  [22, "Jurong, Tuas", [60, 61, 62, 63, 64]], [23, "Bukit Batok, Bukit Panjang, Choa Chu Kang", [65, 66, 67, 68]], [24, "Lim Chu Kang, Tengah", [69, 70, 71]],
  [25, "Kranji, Woodlands", [72, 73]], [26, "Upper Thomson, Springleaf", [77, 78]], [27, "Yishun, Sembawang", [75, 76]], [28, "Seletar, Yio Chu Kang", [79, 80]],
];
const SECTOR = new Map(DISTRICTS.flatMap(([d, , ss]) => ss.map((s) => [s, d])));
/** Records per postal district (in district order, empty districts kept as 0). */
export function countByDistrict(records, col) {
  const c = new Map(DISTRICTS.map(([d]) => [d, 0]));
  let unknown = 0;
  for (const r of records) {
    const s = postalOf(r[col]);
    const d = /^\d{6}$/.test(s) ? SECTOR.get(+s.slice(0, 2)) : null;
    if (d) c.set(d, c.get(d) + 1); else unknown++;
  }
  return { points: DISTRICTS.map(([d, name]) => ({ label: `D${String(d).padStart(2, "0")} ${name}`, y: c.get(d) })), unknown };
}

/**
 * Hexagonal bins of lat/lon points (equirectangular, fine at 1.3°N). r is the hex radius in
 * degrees of longitude. Returns { hexes: [{ x, y, n }], points, outside, bounds }.
 */
export function hexbin(records, lat, lon, { r = 0.006 } = {}) {
  const k = Math.cos((1.35 * Math.PI) / 180);
  const w = r * Math.sqrt(3), h = r * 1.5;
  const cells = new Map();
  let points = 0, outside = 0;
  for (const rec of records) {
    const la = toNumber(rec[lat]), lo = toNumber(rec[lon]);
    if (la == null || lo == null || la < 1.1 || la > 1.5 || lo < 103.5 || lo > 104.2) { outside++; continue; }
    points++;
    const px = lo, py = la / k;
    let row = Math.round(py / h), col = Math.round((px - (row & 1 ? w / 2 : 0)) / w);
    // Check the neighbouring row too: the nearer centre wins.
    let best = null;
    for (const rr of [row - 1, row, row + 1]) {
      const cc = Math.round((px - (rr & 1 ? w / 2 : 0)) / w);
      const cx = cc * w + (rr & 1 ? w / 2 : 0), cy = rr * h, d = (cx - px) ** 2 + (cy - py) ** 2;
      if (!best || d < best.d) best = { rr, cc, cx, cy, d };
    }
    row = best.rr; col = best.cc;
    const key = `${row},${col}`;
    const c = cells.get(key) || { lon: best.cx, lat: best.cy * k, n: 0 };
    c.n++; cells.set(key, c);
  }
  return { hexes: [...cells.values()], points, outside, r, k };
}

/** Distinct count and (unless private) the most common values of a text or ID column. */
export function textSummary(records, col, { private: priv = false, top = 5 } = {}) {
  const c = new Map();
  let blanks = 0;
  for (const r of records) { const v = r[col]; if (blank(v)) { blanks++; continue; } const k = String(v).trim(); c.set(k, (c.get(k) || 0) + 1); }
  const repeats = [...c].filter(([, n]) => n > 1).sort((a, b) => b[1] - a[1]).slice(0, top);
  return { distinct: c.size, blanks, top: priv ? [] : repeats.map(([label, n]) => ({ label, n })), private: priv, allUnique: c.size === records.length - blanks };
}

/**
 * Which derived views a record table supports, in priority order:
 * time (count over time), calendar, category, cat-time, duration, place, text.
 */
export function recordViews(roles) {
  const v = [];
  const d = roles.dates[0];
  if (d) v.push({ id: "time", label: "Over time", date: d.id, grain: d.grain });
  if (d && roles.dates.some((x) => x.grain === "day")) v.push({ id: "calendar", label: "Calendar", date: roles.dates.find((x) => x.grain === "day").id });
  if (roles.cats.length) v.push({ id: "category", label: "By category", cats: roles.cats.map((c) => c.id) });
  if (roles.cats.length && d) v.push({ id: "cat-time", label: "Category over time", cats: roles.cats.map((c) => c.id), date: d.id, grain: d.grain });
  if (roles.pairs.length) v.push({ id: "duration", label: "How long", pair: roles.pairs[0] });
  if (roles.geo) v.push({ id: "map", label: "Map", geo: roles.geo });
  if (roles.postal) v.push({ id: "district", label: "By postal district", postal: roles.postal });
  if (roles.text.length) v.push({ id: "text", label: "Text columns", text: roles.text });
  return v;
}
/** A table with no numeric measure but something we can count. */
export const isRecordTable = (roles) => recordViews(roles).some((v) => v.id !== "text");

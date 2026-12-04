// Discovery: topics, facets, sorts and layouts over the catalogue snapshot. Pure functions, no
// network: everything here is derived from fields the catalogue already gives us (name, agency,
// format, coverage, update time, and size/frequency when the list response includes them).

/**
 * Topics, matched on dataset title words (strongest signal) and agency (weaker). Order is the
 * tie-break. A dataset matching nothing is "Other". Each topic has one fixed colour slot.
 */
export const TOPICS = [
  { id: "housing", label: "Housing & property", words: /\b(hdb|housing|resale|rent(al)?s?|flats?|dwellings?|property|properties|residential|condominium|landed|home ?owners?)\b/, agencies: /housing & development|urban redevelopment/ },
  { id: "transport", label: "Transport", words: /\b(bus(es)?|mrt|lrt|rail|taxis?|traffic|vehicles?|cars?|motor|road|cycling|bicycles?|coe|erp|carparks?|parking|ports?|shipping|vessels?|aircraft|air ?passengers?|airport|flights?|commut\w*|transport)\b/, agencies: /land transport|maritime|civil aviation/ },
  { id: "economy", label: "Economy & trade", words: /\b(gdp|gnp|gross domestic|economy|economic|trade|exports?|imports?|price index|consumer price|cpi|inflation|retail|wholesale|manufactur\w*|industr\w*|business(es)?|enterprises?|investments?|productivity|output|services? sector|food & beverage|exchange rate|interest rate|money supply|bank\w*)\b/, agencies: /trade & industry|monetary authority|enterprise singapore|economic development/ },
  { id: "labour", label: "Jobs & income", words: /\b(employ\w*|unemploy\w*|labou?r|wages?|salar\w*|income|earnings|workers?|workforce|jobs?|vacanc\w*|retrench\w*|occupations?)\b/, agencies: /ministry of manpower|central provident/ },
  { id: "population", label: "Population & households", words: /\b(population|residents?|citizens?|births?|deaths?|mortality|fertility|marriages?|divorces?|households?|ageing|elderly|life expectancy|ethnic|migration)\b/, agencies: /immigration|registry of births/ },
  { id: "health", label: "Health", words: /\b(health|hospitals?|clinics?|diseases?|dengue|medical|patients?|vaccin\w*|doctors?|nurses?|healthcare|illness|infectious|smok\w*|obes\w*)\b/, agencies: /ministry of health|health promotion|health sciences/ },
  { id: "education", label: "Education", words: /\b(schools?|education|students?|pupils?|enrol\w*|universit\w*|polytechnics?|ite|graduates?|teachers?|preschool|kindergartens?|tertiary)\b/, agencies: /ministry of education|skillsfuture|early childhood/ },
  { id: "environment", label: "Environment & climate", words: /\b(rainfall|temperature|weather|climate|humidity|air quality|psi|pollut\w*|waste|recycl\w*|energy|electricity|gas|water|reservoirs?|carbon|emissions?|greenhouse|solar|parks?|trees?|green|biodiversity|sunshine)\b/, agencies: /environment agency|public utilities|energy market|national parks|meteorolog/ },
  { id: "tourism", label: "Tourism & visitors", words: /\b(visitors?|touris\w*|hotels?|arrivals?|cruise|attractions?)\b/, agencies: /tourism board/ },
  { id: "safety", label: "Safety & justice", words: /\b(crimes?|police|fire|civil defence|prisons?|courts?|offences?|arrests?|accidents?|casualt\w*|emergency|ambulance|security)\b/, agencies: /police|civil defence|prisons|judiciary|courts|home affairs/ },
  { id: "government", label: "Government & finance", words: /\b(budget|revenue|expenditure|tax(es)?|fiscal|government|public sector|grants?|reserves?|elections?|parliament|public service)\b/, agencies: /ministry of finance|inland revenue|accountant-general|elections department|public service/ },
  { id: "community", label: "Culture & community", words: /\b(librar\w*|arts?|heritage|museums?|sports?|community|volunteer\w*|social|charit\w*|religio\w*|culture|cultural|youth|families|childcare)\b/, agencies: /national library|national arts|heritage board|sport singapore|social and family|culture, community/ },
];
export const OTHER = { id: "other", label: "Other" };
const topicById = new Map([...TOPICS, OTHER].map((t) => [t.id, t]));
export const topicLabel = (id) => topicById.get(id)?.label || id;

const low = (s) => String(s || "").toLowerCase();
/** Best topic for a dataset: most title-word hits (×2) plus an agency hit; ties keep list order. */
export function topicOf(d) {
  const name = low(d.name), agency = low(d.agency);
  let best = OTHER.id, score = 0;
  for (const t of TOPICS) {
    const hits = (name.match(new RegExp(t.words.source, "g")) || []).length;
    const s = hits * 2 + (t.agencies.test(agency) ? 1 : 0);
    if (s > score) { score = s; best = t.id; }
  }
  return best;
}

/** Frequency, from the catalogue's own field when present, else from title words; "" if unknown. */
export const FREQUENCIES = ["daily", "weekly", "monthly", "quarterly", "half-yearly", "annual"];
export function frequencyOf(d) {
  const f = low(d.frequency);
  const src = f || low(d.name);
  if (/\bdaily\b|\bper day\b/.test(src)) return "daily";
  if (/\bweekly\b|\bweek\b/.test(src)) return "weekly";
  if (/\bmonthly\b|\bmonth\b/.test(src)) return "monthly";
  if (/\bquarterly\b|\bquarter\b/.test(src)) return "quarterly";
  if (/\bhalf[- ]?yearly\b|\bsemi[- ]?annual\b/.test(src)) return "half-yearly";
  if (/\bannual(ly)?\b|\byearly\b|\bannum\b/.test(src)) return "annual";
  return "";
}

const year = (s) => { const m = String(s || "").match(/^(\d{4})/); return m ? +m[1] : null; };
/** Coverage as [startYear, endYear] (inclusive), or null when the catalogue has no usable range. */
export function spanOf(d) {
  const a = year(d.coverageStart), b = year(d.coverageEnd);
  if (a == null || b == null || b < a || a < 1800 || b > 2200) return null;
  return [a, b];
}
export const spanYears = (d) => { const s = spanOf(d); return s ? s[1] - s[0] + 1 : 0; };
/** "Time series" here = a CSV with a multi-year coverage range or a stated frequency. */
export const isTimeSeries = (d) => (d.format === "CSV" || d.format === "") && (spanYears(d) >= 2 || frequencyOf(d) !== "");

/** Annotate every dataset once: { ...d, topic, freq, span, years }. */
export function annotate(datasets) {
  return datasets.map((d) => ({ ...d, topic: topicOf(d), freq: frequencyOf(d), span: spanOf(d), years: spanYears(d) }));
}

export const SORTS = {
  span: { label: "Longest history", cmp: (a, b) => b.years - a.years || (b.updated || "").localeCompare(a.updated || "") },
  oldest: { label: "Earliest start", cmp: (a, b) => (a.span?.[0] ?? 9999) - (b.span?.[0] ?? 9999) || b.years - a.years },
  size: { label: "Biggest", cmp: (a, b) => (b.size || 0) - (a.size || 0), needs: (list) => list.some((d) => d.size > 0) },
  updated: { label: "Recently updated", cmp: (a, b) => (b.updated || "").localeCompare(a.updated || "") },
  name: { label: "A–Z", cmp: (a, b) => a.name.localeCompare(b.name) },
};

/**
 * Apply facet filters. f: { topic, agency, freq, series (bool), deprecated (bool), since (year) }.
 * Deprecated datasets are excluded unless f.deprecated.
 */
export function filterDatasets(list, f = {}) {
  return list.filter((d) =>
    (f.deprecated || !d.deprecated) &&
    (!f.topic || d.topic === f.topic) &&
    (!f.agency || d.agency === f.agency) &&
    (!f.freq || d.freq === f.freq) &&
    (!f.series || isTimeSeries(d)));
}

/** Counts per value of `key` for a facet list, sorted by count desc then label. */
export function facetCounts(list, key) {
  const m = new Map();
  for (const d of list) { const v = d[key] || ""; m.set(v, (m.get(v) || 0) + 1); }
  return [...m].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0])));
}

/**
 * Squarified treemap (Bruls et al.). items: [{ id, value }] (value > 0); returns
 * [{ id, value, x, y, w, h }] filling the rect [x, y, w, h]. Pure; exported for tests.
 */
export function squarify(items, x, y, w, h) {
  const data = items.filter((i) => i.value > 0).slice().sort((a, b) => b.value - a.value);
  const total = data.reduce((s, i) => s + i.value, 0);
  if (!total || w <= 0 || h <= 0) return [];
  const scale = (w * h) / total;
  const nodes = data.map((i) => ({ ...i, area: i.value * scale }));
  const out = [];
  let rect = { x, y, w, h };
  const worst = (row, side) => {
    const s = row.reduce((a, n) => a + n.area, 0), mx = Math.max(...row.map((n) => n.area)), mn = Math.min(...row.map((n) => n.area));
    return Math.max((side * side * mx) / (s * s), (s * s) / (side * side * mn));
  };
  const layout = (row) => {
    const s = row.reduce((a, n) => a + n.area, 0);
    if (rect.w >= rect.h) {
      const cw = s / rect.h; let cy = rect.y;
      for (const n of row) { const nh = n.area / cw; out.push({ id: n.id, value: n.value, x: rect.x, y: cy, w: cw, h: nh }); cy += nh; }
      rect = { x: rect.x + cw, y: rect.y, w: rect.w - cw, h: rect.h };
    } else {
      const rh = s / rect.w; let cx = rect.x;
      for (const n of row) { const nw = n.area / rh; out.push({ id: n.id, value: n.value, x: cx, y: rect.y, w: nw, h: rh }); cx += nw; }
      rect = { x: rect.x, y: rect.y + rh, w: rect.w, h: rect.h - rh };
    }
  };
  let row = [];
  for (const n of nodes) {
    const side = Math.min(rect.w, rect.h);
    if (!row.length || worst([...row, n], side) <= worst(row, side)) row.push(n);
    else { layout(row); row = [n]; }
  }
  if (row.length) layout(row);
  return out;
}

/**
 * "Surprise me" pool: chartable, not deprecated, long history. Prefers datasets the build has
 * proved chart (sparkline ids), else the longest-running series in the snapshot.
 */
export function surprisePool(list, { proven = [], minYears = 10 } = {}) {
  const ok = list.filter((d) => !d.deprecated && isTimeSeries(d));
  const byId = new Set(proven);
  const provenOk = ok.filter((d) => byId.has(d.id));
  if (provenOk.length >= 10) return provenOk;
  const long = ok.filter((d) => d.years >= minYears);
  return long.length >= 10 ? long : ok;
}

/** Timeline layout: year domain over the listed spans, padded to whole decades. Pure. */
export function timelineDomain(list) {
  const spans = list.map((d) => d.span).filter(Boolean);
  if (!spans.length) return null;
  const lo = Math.min(...spans.map((s) => s[0])), hi = Math.max(...spans.map((s) => s[1]));
  return [Math.floor(lo / 10) * 10, Math.max(Math.ceil((hi + 1) / 10) * 10, lo + 10)];
}

/**
 * Which datasets get a build-time sparkline: up to `n` chartable, non-deprecated time series,
 * best first (longest coverage, then most recently updated), dealt round-robin across topics so
 * every topic is represented, with no agency (or collection) above `cap` of the total. Pure.
 */
export function pickSparkTargets(list, { n = 300, cap = 0.15 } = {}) {
  const maxPer = Math.max(1, Math.floor(n * cap));
  const cands = list.filter((d) => !d.deprecated && isTimeSeries(d)).sort((a, b) => b.years - a.years || (b.updated || "").localeCompare(a.updated || "") || a.id.localeCompare(b.id));
  const queues = new Map();
  for (const d of cands) { if (!queues.has(d.topic)) queues.set(d.topic, []); queues.get(d.topic).push(d); }
  const perAgency = new Map(), perCollection = new Map(), out = [];
  const fits = (d) => (perAgency.get(d.agency) || 0) < maxPer && (d.collections || []).every((c) => (perCollection.get(c) || 0) < maxPer);
  let progress = true;
  while (out.length < n && progress) {
    progress = false;
    for (const q of queues.values()) {
      while (q.length && !fits(q[0])) q.shift();
      const d = q.shift();
      if (!d) continue;
      out.push(d); progress = true;
      perAgency.set(d.agency, (perAgency.get(d.agency) || 0) + 1);
      for (const c of d.collections || []) perCollection.set(c, (perCollection.get(c) || 0) + 1);
      if (out.length >= n) break;
    }
  }
  return out;
}

/** Round to `sig` significant figures (keeps the payload small). Pure. */
export const roundSig = (v, sig = 3) => (v === 0 || !Number.isFinite(v) ? v : Number(v.toPrecision(sig)));

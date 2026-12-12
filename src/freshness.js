// Data freshness: is a story's latest period as new as its source datasets allow? The build
// compares each story's last period with its sources' coverage end (from the catalogue snapshot
// it already downloads), records it in the story JSON, and writes dist/freshness.json; a test then
// fails if any story is behind. Pure; exported for tests and the build.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const iso = (y, m, d) => `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
const lastDay = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1–12

/**
 * A period label as { y, grain, n } (n: quarter 1–4, month 1–12), or null. Handles "2026",
 * "2026 Q2", "Oct 2026" and "2026-10". Pure.
 */
export function parsePeriod(label) {
  const s = String(label ?? "").trim();
  let m;
  if ((m = s.match(/^(\d{4})$/))) return { y: +m[1], grain: "year", n: 1 };
  if ((m = s.match(/^(\d{4})\s*Q([1-4])$/i))) return { y: +m[1], grain: "quarter", n: +m[2] };
  if ((m = s.match(/^([A-Z][a-z]{2})\s+(\d{4})$/)) && MONTHS.includes(m[1])) return { y: +m[2], grain: "month", n: MONTHS.indexOf(m[1]) + 1 };
  if ((m = s.match(/^(\d{4})-(\d{2})$/))) return { y: +m[1], grain: "month", n: +m[2] };
  return null;
}
/** The last day (ISO date) of a period label, or null. Pure. */
export function periodEnd(label) {
  const p = parsePeriod(label);
  if (!p) return null;
  if (p.grain === "year") return iso(p.y, 12, 31);
  if (p.grain === "quarter") return iso(p.y, p.n * 3, lastDay(p.y, p.n * 3));
  return iso(p.y, p.n, lastDay(p.y, p.n));
}
/** The first day (ISO date) of a period label, or null. Pure. */
export function periodStart(label) {
  const p = parsePeriod(label);
  if (!p) return null;
  if (p.grain === "year") return iso(p.y, 1, 1);
  if (p.grain === "quarter") return iso(p.y, p.n * 3 - 2, 1);
  return iso(p.y, p.n, 1);
}
/** The last day of the period after this one (the next year, quarter or month), or null. Pure. */
export function nextPeriodEnd(label) {
  const p = parsePeriod(label);
  if (!p) return null;
  if (p.grain === "year") return iso(p.y + 1, 12, 31);
  if (p.grain === "quarter") { const q = p.n === 4 ? 1 : p.n + 1, y = p.n === 4 ? p.y + 1 : p.y; return iso(y, q * 3, lastDay(y, q * 3)); }
  const mo = p.n === 12 ? 1 : p.n + 1, y = p.n === 12 ? p.y + 1 : p.y;
  return iso(y, mo, lastDay(y, mo));
}

/**
 * Freshness of one story: compares its latest period with its sources' coverage ends. A story can
 * be no newer than its slowest *current* source, so the limit is the earliest coverage end among
 * the sources that still reach its latest period; an archived source that ends before it (e.g.
 * 2000–2012 resale prices, used only for history) can neither limit the story nor hide staleness.
 * It is "stale" when that limit covers the whole of the next period (so partial periods and
 * rounding in coverage dates never flag it). Returns
 * { latest, latestEnd, limit, status: "ok" | "stale" | "unknown", sources } where each source has
 * counted: true when it set or could set the limit. Pure.
 */
export function storyFreshness(latest, sources = []) {
  const latestEnd = periodEnd(latest), latestStart = periodStart(latest);
  const day = (s) => { const d = String(s.coverageEnd || "").slice(0, 10); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : null; };
  const counted = (s) => Boolean(day(s) && latestStart && day(s) >= latestStart);
  const ends = sources.filter(counted).map(day).sort();
  const limit = ends[0] || null;
  let status = "unknown";
  if (latestEnd && limit) status = limit >= nextPeriodEnd(latest) ? "stale" : "ok";
  return { latest, latestEnd, limit, status, sources: sources.map((s) => ({ id: s.id, name: s.name, coverageEnd: s.coverageEnd || null, lastUpdatedAt: s.lastUpdatedAt || null, counted: counted(s) })) };
}

/** The story's latest period: the last period label in its data. Pure. */
export const latestPeriod = (d) => (Array.isArray(d?.periods) && d.periods.length ? d.periods.at(-1) : null);

/** "Data as of <period> · <source>" for a story page (the source name, or the first of several). Pure. */
export function asOfText(d, sources = []) {
  const at = d?.asOf?.period || latestPeriod(d);
  if (!at) return "";
  const names = sources.map((s) => s?.name).filter(Boolean);
  const src = names.length ? `${names[0]}${names.length > 1 ? ` and ${names.length - 1} more` : ""}` : "";
  return `Data as of ${at}${src ? ` · ${src}` : ""}`;
}

/** The stale rows of a build's freshness report (dist/freshness.json), as "slug: latest, sources to limit". Pure. */
export const staleStories = (report) => (report?.stories || []).filter((r) => r.status === "stale").map((r) => `${r.slug}: story ends ${r.after}, its sources cover to ${r.limit}`);

/**
 * One story's freshness row for the build: its sources (from stories.js and the built story,
 * de-duplicated) looked up in the catalogue snapshot for their coverage end and last update.
 * Returns { asOf, row } where asOf goes into the story JSON and row into dist/freshness.json. Pure.
 */
export function freshnessFor(slug, story, metaSources = [], catById = new Map()) {
  const srcs = [...new Map([...metaSources, ...(story?.sources || [])].filter((x) => x?.id).map((x) => [x.id, x])).values()]
    .map((x) => { const c = catById.get(x.id); return { id: x.id, name: c?.name || x.name, coverageEnd: c?.coverageEnd, lastUpdatedAt: c?.updated ?? c?.lastUpdatedAt }; });
  const f = storyFreshness(latestPeriod(story), srcs);
  return { asOf: { period: f.latest, limit: f.limit, status: f.status, sources: f.sources }, row: { slug, after: f.latest, limit: f.limit, status: f.status, sources: f.sources } };
}

/**
 * Why a source didn't count toward a story's freshness limit, for the build log: "no coverage
 * date" when the catalogue gives none, else "ends before the story's latest period, history
 * only". Empty when it counted. Pure.
 */
export function notCountedReason(source) {
  if (source?.counted) return "";
  return /^\d{4}-\d{2}-\d{2}/.test(String(source?.coverageEnd || "")) ? "ends before the story's latest period, history only" : "no coverage date";
}

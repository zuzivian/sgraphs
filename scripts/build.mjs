// Static build: copies the site into dist/, snapshots the dataset catalogue to dist/catalog.json
// (so visitors never crawl it), and smoke-fetches a few real datasets to log their response shapes.
// No dependencies. Environment knobs:
//   SKIP_SNAPSHOT=1           skip all network steps (offline build)
//   SNAPSHOT_MAX_MINUTES=40   time cap for the snapshot; on cap or failure a partial snapshot is written
//   SMOKE_IDS=d_a,d_b,d_c     datasets to smoke-fetch (default: two known datasets + one from the snapshot)
//   SKIP_SMOKE=1              skip the smoke-fetch step
//   SKIP_FEATURED=1           skip precomputing dist/featured.json (cards then load lazily at runtime)
//   SKIP_STORIES=1            skip pre-building dist/stories/*.json
//   SKIP_RECORDS=1            skip the record-table step (map outline, bankruptcy shape log, aggregation probe)
//   SPARKS_N=300              how many Explore cards get a sparkline (0 = none; 1 request each)
//   SPARKS_CACHE_URL=…        previous sparks.json to reuse unchanged datasets from (default: the
//                             live site); SPARKS_CACHE_URL=none fetches every sparkline again
//   BUILD_MAX_MINUTES=…       time budget for all data.gov.sg requests (see scripts/net.mjs)
//   PREVIOUS_SITE_URL=…       the deployed site to carry files over from when data.gov.sg fails
//                             (default: the live site; none = never carry over)
//   BUILD_OUT_DIR=…           write somewhere other than dist/ (tests)
// Never fails over data.gov.sg: a failed or partial step keeps the previous site's file (catalogue,
// sparklines, stories) or leaves the browser to load it, so dist/ is always a working site. The
// only failure is the freshness gate below (a story older than its own datasets).
import { rmSync, mkdirSync, cpSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { pathToFileURL } from "node:url";
import { CONFIG as APP } from "../src/config.js";
import { parseCatalogPage, parseRows, parseDatasetMeta, inferSpec, buildSeries, detectWide, wideToLong, isChartable, formatPeriod } from "../src/parse.js";
import { UPSTREAM, PROXIED_HOSTS } from "../src/config.js";
import { FEATURED } from "../src/featured.js";
import { summarize, caption } from "../src/insights.js";
import { buildHdbTowns, buildVisitors, buildPyramid, buildClimate, findByTitle, buildCoe, buildThroughput, buildLfpr, unitFromMeta, buildIncome, incomeMeasure, buildTrade, buildIndustry, buildAreaAgeing, buildAreaAgeingCensus, yearFromTitle, buildPrices } from "../src/storydata.js";
import { countByMonth, toQuarters, frozenFromJson, frozenComplete, LIVE } from "../src/resalecounts.js";
import { freezeResaleHistory, FROZEN_FILE } from "./freeze-resale-history.mjs";
import { get, fetchTable, netState } from "./net.mjs";
import { annotate, pickSparkTargets, facetCounts, topicLabel } from "../src/discover.js";
import { sparkFrom, fromCache } from "../src/sparks.js";
import { REGIONS, TOWN_REGION, areasFromGeoJson, mapTownRegions, outlineFromGeoJson } from "../src/regions.js";
import { recordRoles, recordViews } from "../src/recordstats.js";
import { townKey } from "../src/storydata.js";
import { STORIES } from "../src/stories.js";
import { sharePage } from "../src/share.js";
import { freshnessFor, latestPeriod, staleStories, notCountedReason } from "../src/freshness.js";

const out = process.env.BUILD_OUT_DIR ? pathToFileURL(process.env.BUILD_OUT_DIR.replace(/\/?$/, "/")) : new URL("../dist/", import.meta.url);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ["index.html", "favicon.svg", "og.png"]) cpSync(new URL(`../${f}`, import.meta.url), new URL(f, out));
cpSync(new URL("../src/", import.meta.url), new URL("src/", out), { recursive: true });
console.log("copied site -> dist/");
// Share pages (dist/s/<slug>.html): link previews for each story. Teaser text now; replaced by
// the computed hook once the story's data is built below.
mkdirSync(new URL("s/", out), { recursive: true });
for (const st of STORIES) writeFileSync(new URL(`s/${st.slug}.html`, out), sharePage(st, null));
console.log(`share pages: ${STORIES.length} -> dist/s/`);

if (process.env.SKIP_SNAPSHOT) { console.log("SKIP_SNAPSHOT set; no network steps"); process.exit(0); }

// Carry-over: the deployed site's copy of a file, used when this build couldn't make its own.
const prevBase = (process.env.PREVIOUS_SITE_URL || `https://${PROXIED_HOSTS[0]}/`).replace(/\/?$/, "/");
const carried = [];
async function previous(path) {
  if (/^none\/$/.test(prevBase)) return null;
  try {
    const r = await fetch(`${prevBase}${path}`, { signal: AbortSignal.timeout(20000) });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

// ---------- 1. catalogue snapshot ----------
const maxMinutes = process.env.SNAPSHOT_MAX_MINUTES ? Number(process.env.SNAPSHOT_MAX_MINUTES) : 40;
const deadline = Date.now() + maxMinutes * 60 * 1000;
const started = Date.now();
const all = [];
let pages = null, pagesFetched = 0, stopReason = "";
try {
  for (let p = 1; pages == null || p <= pages; p++) {
    if (Date.now() > deadline) { stopReason = `time cap of ${maxMinutes} min`; break; }
    const raw = await get(`${UPSTREAM.catalogBase}/datasets?page=${p}`);
    if (p === 1) console.log(`catalogue list item keys: ${Object.keys(raw?.data?.datasets?.[0] || {}).join(",")}`);
    const page = parseCatalogPage(raw);
    pages = page.pages;
    if (!page.datasets.length) { pages = p - 1; break; }
    all.push(...page.datasets);
    pagesFetched = p;
    if (p === 1 || p % 25 === 0 || p === pages) console.log(`catalogue page ${p}/${pages} (${all.length} datasets, ${Math.round((Date.now() - started) / 1000)} s)`);
  }
} catch (e) {
  stopReason = e.message;
}
let datasets = [...new Map(all.map((d) => [d.id, d])).values()];
const complete = pages != null && pagesFetched >= pages && !stopReason;
// A partial or failed snapshot: keep the previous site's catalogue if it holds more.
let prevCat = null;
if (!complete) {
  prevCat = await previous("catalog.json");
  if (prevCat?.datasets?.length > datasets.length) {
    console.log(`CARRIED catalog.json from ${prevBase}: ${prevCat.datasets.length} datasets (${prevCat.complete ? "complete" : `partial, ${prevCat.pagesFetched}/${prevCat.pages} pages`}, fetched ${prevCat.fetchedAt}); this build got ${datasets.length} (${stopReason || "incomplete"})`);
    datasets = prevCat.datasets;
    writeFileSync(new URL("catalog.json", out), JSON.stringify(prevCat));
    carried.push("catalog.json");
  } else prevCat = null;
}
if (prevCat) { /* written above */ } else if (datasets.length) {
  const catJson = JSON.stringify({ fetchedAt: new Date().toISOString(), complete, pages, pagesFetched, datasets });
  writeFileSync(new URL("catalog.json", out), catJson);
  const lean = JSON.stringify({ fetchedAt: "", complete, pages, pagesFetched, datasets: datasets.map(({ size, frequency, collections, ...d }) => d) });
  const gz = (t) => gzipSync(Buffer.from(t)).length;
  console.log(`catalog.json: ${catJson.length} bytes, gzip ${gz(catJson)} (without the new size/frequency/collection fields: gzip ${gz(lean)}); datasets with size=${datasets.filter((d) => d.size).length} frequency=${datasets.filter((d) => d.frequency).length} collections=${datasets.filter((d) => d.collections).length}`);
  console.log(`wrote dist/catalog.json: ${datasets.length} datasets, ${pagesFetched}/${pages} pages, ${complete ? "COMPLETE" : `PARTIAL (${stopReason})`}, ${Math.round((Date.now() - started) / 1000)} s`);
} else {
  console.warn(`catalogue snapshot skipped (${stopReason || "no datasets"}); the site will load the first pages at runtime`);
}

// ---------- 2. smoke-fetch real datasets and log their shapes ----------
if (!process.env.SKIP_SMOKE) {
  const ids = (process.env.SMOKE_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!ids.length) {
    // HDB resale flat prices (long, monthly) and HDB resale price index (quarterly), plus one from the snapshot.
    ids.push("d_8b84c4ee58e3cfc0ece0d773c8ca6abc", "d_14f63e595975691e7c24a27ae4c07c79");
    const csv = datasets.filter(isChartable);
    const pick = csv[Math.floor(csv.length / 2)];
    if (pick && !ids.includes(pick.id)) ids.push(pick.id);
  }
  const keysOf = (o) => (o && typeof o === "object" ? Object.keys(o).join(",") : typeof o);
  for (const id of ids) {
    console.log(`\n--- smoke ${id} ---`);
    try {
      const metaJson = await get(`${UPSTREAM.catalogBase}/datasets/${encodeURIComponent(id)}/metadata`);
      console.log(`metadata: top=[${keysOf(metaJson)}] data=[${keysOf(metaJson?.data)}]`);
      const meta = parseDatasetMeta(metaJson, id);
      console.log(`metadata parsed: ${meta ? `"${meta.name}" / ${meta.agency} / ${meta.format} / size=${meta.size} / deprecated=${meta.deprecated} / coverage=${meta.coverageStart}..${meta.coverageEnd}` : "NULL (parser found no name)"}`);
    } catch (e) { console.log(`metadata FAILED: ${e.message}`); }
    try {
      let rowsJson;
      try {
        rowsJson = await get(`${UPSTREAM.datastoreBase}/datastore_search?resource_id=${encodeURIComponent(id)}&limit=50&sort=${encodeURIComponent("_id desc")}`);
        console.log(`sort=_id desc: ACCEPTED (first _id=${rowsJson?.result?.records?.[0]?._id})`);
      } catch (e) {
        console.log(`sort=_id desc: REJECTED (${e.message}); retrying unsorted`);
        rowsJson = await get(`${UPSTREAM.datastoreBase}/datastore_search?resource_id=${encodeURIComponent(id)}&limit=50`);
      }
      const r = rowsJson?.result;
      console.log(`datastore_search: top=[${keysOf(rowsJson)}] result=[${keysOf(r)}]`);
      if (r) console.log(`fields=${JSON.stringify((r.fields || []).map((f) => `${f.id}:${f.type}`))} total=${r.total} first=${JSON.stringify(r.records?.[0])?.slice(0, 300)}`);
      let { records, fields, total } = parseRows(rowsJson);
      const wide = detectWide(fields);
      if (wide) { records = wideToLong(records, wide); fields = ["period", "series", "value"]; }
      const spec = inferSpec(records, fields);
      const built = spec && buildSeries(records, spec);
      console.log(`parsed: ${records.length}/${total} rows, fields=[${fields.join(",")}]${wide ? " (wide->long)" : ""}`);
      console.log(`chart: ${spec ? `${spec.type} x=${spec.x} y=${spec.y} series=${spec.series || "-"} agg=${spec.agg} -> ${built.series.length} series, ${built.series[0]?.points.length ?? 0} points` : "CAN'T CHART (no numeric column)"}`);
    } catch (e) { console.log(`datastore_search FAILED: ${e.message}`); }
  }
}

// ---------- 3. precompute featured cards from FULL tables (paged, capped) ----------
const CARD_MAX_ROWS = 50000;
const rowsCache = new Map(); // id -> promise; featured cards and stories share full-table fetches
function fetchAllRows(id) {
  if (!rowsCache.has(id)) rowsCache.set(id, fetchTable(id, { max: CARD_MAX_ROWS }));
  return rowsCache.get(id);
}
if (!process.env.SKIP_FEATURED) {
  console.log("\n--- featured cards ---");
  const cards = {};
  const known = new Set(datasets.map((d) => d.id));
  let ok = 0, failsInARow = 0;
  for (const f of FEATURED) {
    if (failsInARow >= 3) { console.log(`SKIP ${f.id} ${f.title}: API unreachable, not trying further cards`); continue; }
    if (datasets.length && !known.has(f.id)) console.log(`WARN ${f.id} not in catalogue snapshot`);
    try {
      // Deprecated datasets never get a featured card.
      const meta = parseDatasetMeta(await get(`${UPSTREAM.catalogBase}/datasets/${encodeURIComponent(f.id)}/metadata`), f.id);
      if (meta?.deprecated) { cards[f.id] = null; failsInARow = 0; console.log(`HIDE ${f.id} ${f.title}: deprecated on data.gov.sg`); continue; }
      const rows = await fetchAllRows(f.id);
      const s = summarize(rows, { prefer: f.prefer, unit: f.unit });
      const w = detectWide(rows.fields);
      const shaped = w ? { records: wideToLong(rows.records, w), fields: ["period", "series", "value"] } : rows;
      const spec = inferSpec(shaped.records, shaped.fields, { prefer: f.prefer });
      const cap = s && (caption(s, f.caption) || caption(s, "auto"));
      cards[f.id] = s && cap ? { ...s, captionText: cap.text } : null;
      // Pre-bake the dataset page too: chart-ready rows, newest first, capped like the browser's own load.
      if (rows.records.length) {
        const byNewest = rows.records.slice().sort((a, b) => (Number(b._id) || 0) - (Number(a._id) || 0));
        const keep = byNewest.slice(0, APP.maxRows).map((r) => Object.fromEntries(rows.fields.map((k) => [k, r[k]])));
        mkdirSync(new URL("data/", out), { recursive: true });
        writeFileSync(new URL(`data/${encodeURIComponent(f.id)}.json`, out), JSON.stringify({ builtAt: new Date().toISOString(), fields: rows.fields, records: keep, total: rows.total, window: rows.total > keep.length ? "latest" : "all" }));
      }
      if (cards[f.id]) ok++;
      failsInARow = 0;
      const why = rows.total > rows.records.length ? `only ${rows.records.length} of ${rows.total} rows (over the ${CARD_MAX_ROWS} cap)` : "no chartable numeric series";
      console.log(`${cards[f.id] ? "OK  " : "HIDE"} ${f.id} ${f.title}: ${s ? `${s.kind}, ${s.points.length} pts, series="${s.seriesName}" -> "${cap?.text}"` : `not summarisable: ${why}`}`);
      console.log(`     rows=${rows.records.length}/${rows.total} fields=[${rows.fields.join(",")}] ${w ? "(wide->long) " : ""}x=${spec?.x} y=${spec?.y} measures=${JSON.stringify((spec?.filters || []).map((m) => `${m.col}=${m.value} (of ${m.values.length})`))} unit=${s?.unit || "-"} decimals=${s?.decimals ?? "-"} estimate=${s?.estimate || "-"}`);
      // Raw latest row(s) for the chosen slice, to check estimate flags and precision by eye.
      if (s && spec?.x) {
        const lastLabel = s.points.at(-1)?.label;
        console.log(`     latest=${lastLabel} raw=${JSON.stringify(rows.records.filter((r) => Object.values(r).some((v) => String(v) === String(s.points.at(-1)?.label).replace(" Q", "-Q"))).slice(0, 2)).slice(0, 300)}`);
      }
    } catch (e) {
      failsInARow++;
      console.log(`SKIP ${f.id} ${f.title}: ${e.message} (card will load lazily at runtime)`);
    }
  }
  // Ids that failed to fetch are left out, so the browser retries them lazily; null hides a card.
  writeFileSync(new URL("featured.json", out), JSON.stringify({ builtAt: new Date().toISOString(), cards }));
  console.log(`wrote dist/featured.json: ${ok}/${FEATURED.length} cards ready`);
}

// ---------- 5. sparklines for Explore cards (one request each, newest rows) ----------
const SPARKS_N = process.env.SPARKS_N != null ? Number(process.env.SPARKS_N) : 300;
async function buildSparks() {
  console.log("\n--- sparklines ---");
  if (!datasets.length) { console.log("SKIP sparklines: no catalogue snapshot"); return; }
  const t0 = Date.now();
  const targets = pickSparkTargets(annotate(datasets), { n: SPARKS_N, cap: 0.15 });
  // Reuse the live site's previous sparks.json for datasets whose lastUpdatedAt hasn't changed.
  const cacheUrl = process.env.SPARKS_CACHE_URL || (/^none\/$/.test(prevBase) ? "none" : `${prevBase}sparks.json`);
  let prev = null;
  if (cacheUrl !== "none") {
    try {
      const res = await fetch(cacheUrl, { signal: AbortSignal.timeout(20000) });
      prev = res.ok ? await res.json() : null;
      console.log(`sparklines cache: ${cacheUrl} -> ${res.status}${prev ? `, ${Object.keys(prev.sparks || {}).length} sparks, ${Object.keys(prev.skips || {}).length} skips, built ${prev.builtAt}` : ""}`);
    } catch (e) { console.log(`sparklines cache: ${cacheUrl} unreachable (${e.message}); fetching all`); }
  }
  const sparks = {}, skips = {}, failed = [], skipped = [];
  let reused = 0, retried = 0, keptOld = 0;
  const counted = [];
  for (const [k, d] of targets.entries()) {
    const hit = fromCache(prev, d);
    if (hit) {
      reused++;
      if (hit.spark) sparks[d.id] = hit.spark;
      else { skips[d.id] = { updated: d.updated, skip: hit.skip, v2: true }; skipped.push(`${d.id} (${hit.skip}, cached)`); }
      continue;
    }
    try {
      const json = await get(`${UPSTREAM.datastoreBase}/datastore_search?resource_id=${encodeURIComponent(d.id)}&limit=1000&sort=${encodeURIComponent("_id desc")}`, { only429: true });
      const s = sparkFrom(parseRows(json));
      if (s.skip) { skipped.push(`${d.id} (${s.skip})`); if (d.updated) skips[d.id] = { updated: d.updated, skip: s.skip, v2: true }; }
      else { sparks[d.id] = d.updated ? { ...s, updated: d.updated } : s; if (s.counted) counted.push(d.id); }
      if (prev?.skips?.[d.id]?.updated === d.updated) retried++;
    } catch (e) {
      // A failed fetch keeps last deploy's sparkline (it may be a little old) rather than none.
      const old = prev?.sparks?.[d.id];
      if (old && Array.isArray(old.points)) { sparks[d.id] = old; keptOld++; }
      failed.push(`${d.id} (${e.message.slice(0, 80)})`);
    }
    if ((k + 1) % 50 === 0) console.log(`sparklines ${k + 1}/${targets.length} (${Math.round((Date.now() - t0) / 1000)} s)`);
  }
  const body = JSON.stringify({ builtAt: new Date().toISOString(), n: SPARKS_N, sparks, skips });
  writeFileSync(new URL("sparks.json", out), body);
  const okList = targets.filter((d) => sparks[d.id]);
  console.log(`sparklines: attempted=${targets.length} (of N=${SPARKS_N}) ok=${okList.length} failed=${failed.length} skipped=${skipped.length} reused-from-cache=${reused} kept-old-on-failure=${keptOld} fetched=${targets.length - reused} time=${Math.round((Date.now() - t0) / 1000)} s`);
  console.log(`  record tables: ${counted.length} sparklines counted from rows; ${retried} datasets re-fetched because their cached skip predates record counting`);
  console.log(`  per topic (ok/attempted): ${facetCounts(targets, "topic").map(([t, n]) => `${topicLabel(t)} ${okList.filter((d) => d.topic === t).length}/${n}`).join(", ")}`);
  console.log(`  top agencies: ${facetCounts(targets, "agency").slice(0, 6).map(([a, n]) => `${a} ${n}`).join(", ")}`);
  console.log(`  sparks.json: ${body.length} bytes, gzip ${gzipSync(Buffer.from(body)).length}`);
  if (failed.length) console.log(`  failed: ${failed.slice(0, 10).join("; ")}${failed.length > 10 ? ` … +${failed.length - 10}` : ""}`);
  if (skipped.length) console.log(`  skipped: ${skipped.slice(0, 10).join("; ")}${skipped.length > 10 ? ` … +${skipped.length - 10}` : ""}`);
}
if (SPARKS_N > 0) await buildSparks().catch((e) => console.log(`SKIP sparklines: ${e.message}`));
if (SPARKS_N > 0 && !existsSync(new URL("sparks.json", out))) {
  const prev = await previous("sparks.json");
  if (prev) { writeFileSync(new URL("sparks.json", out), JSON.stringify(prev)); carried.push("sparks.json"); console.log(`CARRIED sparks.json from ${prevBase} (built ${prev.builtAt})`); }
}

// ---------- 4. stories: pre-built so story pages make no API calls ----------
/**
 * 4-room resale transactions per town per quarter, 2008 onwards, for HDB-towns bubble size.
 * 2008-2016 come from the committed frozen file (0 requests). If that file is missing, the
 * historical tables are counted once here (~360 requests) and printed to the log between
 * FROZEN-RESALE markers (gzip + base64, then sha256 of the JSON) for committing.
 * 2017+ are counted live from the current resale table (~90 requests). Returns null (=> the
 * story keeps constant-size bubbles) unless 2008-2016 are complete.
 */
const formatQ = (t) => formatPeriod(t, "quarter");
/**
 * URA Master Plan 2019 planning area -> region, from the catalogue's planning-area boundary
 * dataset (GeoJSON, fetched via poll-download: ~2 requests). null if it can't be found or read.
 */
let uraGeoP = null; // { pick, geo } | { pick, error } | null; downloaded once per build
function uraGeo() {
  return (uraGeoP ??= (async () => {
    const t = (d) => String(d.name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const cands = datasets.filter((d) => !d.deprecated && /master plan 2019 planning area boundary/.test(t(d)));
    const pick = cands.find((d) => /no sea/.test(t(d))) || cands[0];
    if (!pick) return null;
    try {
      const poll = await get(`https://api-open.data.gov.sg/v1/public/api/datasets/${encodeURIComponent(pick.id)}/poll-download`, { only429: true });
      const url = poll?.data?.url;
      if (!url) throw new Error("no download url");
      const res = await fetch(url, { signal: AbortSignal.timeout(60000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return { pick, geo: await res.json() };
    } catch (e) { return { pick, error: e }; }
  })());
}
async function uraPlanningAreas(log) {
  const u = await uraGeo();
  if (!u) { log(`regions: no "Master Plan 2019 Planning Area Boundary" dataset in the catalogue; using the committed table`); return null; }
  const pick = u.pick;
  try {
    if (u.error) throw u.error;
    const areas = areasFromGeoJson(u.geo);
    log(`regions: ${pick.id} "${pick.name}" -> ${areas.size} planning areas`);
    return areas.size ? areas : null;
  } catch (e) { log(`regions: ${pick.id} "${pick.name}" unreadable (${e.message}); using the committed table`); return null; }
}
async function resaleCounts(log) {
  let frozenJson = null;
  if (existsSync(FROZEN_FILE)) {
    frozenJson = JSON.parse(readFileSync(FROZEN_FILE, "utf8"));
    log(`resale counts 2008-2016: committed frozen file (fetched ${frozenJson.fetchedAt}), 0 requests`);
  } else if (!datasets.length) {
    log("resale counts 2008-2016: frozen file missing and no catalogue snapshot to find the tables; bubbles stay constant-size");
    return null;
  } else {
    log("resale counts 2008-2016: frozen file missing; counting the historical tables once (~16 min)");
    try {
      frozenJson = await freezeResaleHistory({ datasets, fetchTable, log });
    } catch (e) { log(`resale counts 2008-2016 FAILED: ${e.message}; bubbles stay constant-size`); return null; }
    const raw = JSON.stringify(frozenJson) + "\n";
    const b64 = gzipSync(Buffer.from(raw)).toString("base64");
    console.log("--- FROZEN-RESALE-BEGIN ---");
    for (let i = 0; i < b64.length; i += 76) console.log(b64.slice(i, i + 76));
    console.log("--- FROZEN-RESALE-END ---");
    console.log(`frozen-resale sha256 (of the decoded JSON file, ${raw.length} bytes): ${createHash("sha256").update(raw).digest("hex")}`);
    console.log("To commit: decode with `base64 -d | gunzip > data/frozen/resale-counts-2008-2016.json`.");
  }
  const frozen = frozenFromJson(frozenJson);
  const c = frozenComplete(frozen.months);
  if (!c.ok) { log(`resale counts 2008-2016: frozen months incomplete (${c.missing.length} missing, e.g. ${c.missing.slice(0, 3).join(", ")}); bubbles stay constant-size`); return null; }
  // Live table: confirm the id from the catalogue when we have one.
  let liveId = LIVE.id;
  if (datasets.length) {
    const byTitle = datasets.filter((d) => LIVE.title.test(String(d.name).toLowerCase().replace(/[^a-z0-9]+/g, " ")));
    if (byTitle.length === 1) liveId = byTitle[0].id;
    log(`resale counts 2017+: ${liveId}${byTitle.length === 1 ? ` "${byTitle[0].name}"` : ` (title matched ${byTitle.length} datasets; using the known id)`}`);
  }
  const live = countByMonth(await fetchTable(liveId));
  const months = new Map(frozen.months), monthSource = new Map(frozen.monthSource);
  let skipped = 0;
  for (const [mk, row] of live.months) {
    if (mk < "2017-01") { skipped++; continue; }
    months.set(mk, row); monthSource.set(mk, liveId);
  }
  const liveKeys = [...live.months.keys()].sort();
  log(`resale counts 2017+: ${live.rows} rows, months ${liveKeys[0]}..${liveKeys.at(-1)}${skipped ? `, ${skipped} months before 2017 ignored (frozen file wins)` : ""}`);
  const basis = new Map([...frozenJson.sources.map((x) => [x.id, x.basis]), [liveId, "registration"]]);
  const { quarters, flags } = toQuarters(new Map([...months].sort()), monthSource, (id) => basis.get(id) || "?");
  for (const f of flags) log(`resale counts ${f.quarter}: ${f.flag.toUpperCase()} (${f.detail})`);
  const sources = [...frozenJson.sources.map((x) => ({ id: x.id, name: x.name })), { id: liveId, name: datasets.find((d) => d.id === liveId)?.name || "Resale flat prices based on registration date from Jan-2017 onwards" }]
    .map((x) => ({ ...x, agency: "Housing & Development Board", role: "transaction counts (bubble size)" }));
  return { quarters, flags, sources };
}

if (!process.env.SKIP_STORIES) {
  console.log("\n--- stories ---");
  const builders = {
    "hdb-towns": async (log) => {
      const [resaleId, rentId] = STORIES.find((s) => s.slug === "hdb-towns").sources.map((x) => x.id);
      const resale = await fetchAllRows(resaleId), rent = await fetchAllRows(rentId);
      const rc = process.env.SKIP_RESALE_COUNTS ? null : await resaleCounts(log).catch((e) => { log(`resale counts FAILED: ${e.message}; bubbles stay constant-size`); return null; });
      const tf = (rows) => rows.fields.find((f) => /town/i.test(f));
      const keys = [...new Set([...resale.records.map((r) => r[tf(resale)]), ...rent.records.map((r) => r[tf(rent)])].map(townKey).filter(Boolean))].sort();
      const regions = mapTownRegions(keys, await uraPlanningAreas(log));
      for (const x of regions.log) if (x.source !== "ura" || x.note) log(`region ${x.town}: ${x.region || "UNMAPPED"} (${x.source}${x.note ? `; ${x.note}` : ""})`);
      log(`regions: ${regions.log.filter((x) => x.source === "ura").length} towns from URA, ${regions.log.filter((x) => x.source === "table").length} from the committed table, ${regions.log.filter((x) => x.source === "unmapped").length} unmapped`);
      const story = buildHdbTowns(resale, rent, { from: 2008, counts: rc?.quarters || null, groups: { label: "URA planning region", items: REGIONS, of: regions.map } });
      if (rc && !story.stats.sized) log(`bubble size: constant, because counts are missing for ${story.periods.filter((p) => ![...rc.quarters.keys()].some((t) => formatQ(t) === p)).join(", ")}`);
      if (story.stats.sized) {
        story.sources = rc.sources;
        const mixed = rc.flags.filter((f) => f.flag === "mixed" && story.periods.includes(f.quarter)).map((f) => f.quarter);
        if (mixed.length) story.size.mixed = mixed;
      }
      log(`bubble size: ${story.stats.sized ? `4-room transactions per quarter (max ${story.size.max})` : "constant"}`);
      for (const d of story.stats.dropped) log(`dropped ${d.town}: ${d.reason}`);
      for (const m of story.stats.merged) log(`merged spellings for ${m.town}: ${m.spellings.join(" | ")}`);
      const gappy = story.entities.filter((e) => e.gaps).map((e) => `${e.label}(${e.gaps})`);
      if (gappy.length) log(`gaps (quarters with no figure, left blank): ${gappy.join(", ")}`);
      return story;
    },
    "visitors-recovery": async (log) => {
      const id = "d_d51bb6d1c330bf86d65de412a1daf86a";
      const meta = datasets.find((d) => d.id === id);
      log(`source: ${id} "${meta?.name || "(not in catalogue snapshot)"}"`);
      const story = buildVisitors(await fetchAllRows(id), { from: 2008 });
      story.sources = [{ id, name: meta?.name || "Visitor arrivals by place of residence", agency: meta?.agency || "" }];
      const by = (k) => story.stats.classes.filter((c) => c.kind === k).map((c) => c.label);
      log(`series: ${story.stats.classes.length} = ${by("total").length} total, ${by("region").length} regions, ${by("remainder").length} remainders, ${by("country").length} countries`);
      log(`  total: ${by("total").join(" | ")}`);
      log(`  regions (not ranked): ${by("region").join(" | ")}`);
      log(`  remainders (not ranked): ${by("remainder").join(" | ")}`);
      log(`  countries (ranked): ${by("country").join(" | ")}`);
      log(`regions vs total in 2019: max gap ${story.stats.regionGap == null ? "n/a (no regions)" : `${(story.stats.regionGap * 100).toFixed(2)}%`}`);
      return story;
    },
    ageing: async (log) => {
      // Residents by 5-year age band AND sex. Try every catalogue table whose title says so, best
      // match first; the first one that yields male and female bands for every age wins.
      const t = (d) => String(d.name || "").toLowerCase().replace(/[^a-z0-9&]+/g, " ").trim();
      const rank = (d) => [/age group ethnic group (and|&) sex.*end june/, /age group (and|&) sex/, /age group.*sex/, /./].findIndex((re) => re.test(t(d)));
      const cands = datasets.filter((d) => !d.deprecated && /resident/.test(t(d)) && /\bage\b/.test(t(d)) && /\bsex\b/.test(t(d)))
        .sort((a, b) => rank(a) - rank(b) || a.name.length - b.name.length).slice(0, 6);
      if (!cands.length) throw new Error("no resident age/sex table in the catalogue snapshot");
      log(`candidates: ${cands.map((d) => `${d.id} "${d.name}"`).join(" | ")}`);
      let last = null;
      for (const d of cands) {
        const rows = await fetchAllRows(d.id);
        try {
          const story = buildPyramid(rows);
          story.sources = [{ id: d.id, name: d.name, agency: d.agency }];
          log(`source: ${d.id} "${d.name}"`);
          log(`sections: ${story.stats.sections.join(" | ") || "(none: labels carry sex)"}`);
          log(`series used: ${story.stats.seriesUsed}${story.stats.duplicates.length ? `, duplicates ignored: ${story.stats.duplicates.join(" | ")}` : ""}`);
          if (story.stats.skippedYears.length) log(`years skipped (a band missing): ${story.stats.skippedYears.join(", ")}`);
          return story;
        } catch (e) {
          last = e;
          const labels = rows.records.map((r) => r.DataSeries ?? Object.values(r).find((v) => typeof v === "string" && /[a-z]/i.test(v))).filter(Boolean);
          log(`tried ${d.id} "${d.name}": ${e.message}`);
          log(`  its ${labels.length} rows, in order: ${labels.join(" | ")}`);
        }
      }
      throw last;
    },
    climate: async (log) => {
      const t = findByTitle(datasets, [/^surface air temperature monthly mean$/, /surface air temperature.*monthly mean/], { near: /temperature/ });
      const r = findByTitle(datasets, [/^rainfall monthly total$/, /rainfall.*monthly total/], { near: /rainfall/ });
      log(`sources: ${t.id} "${t.name}" + ${r.id} "${r.name}"`);
      const story = buildClimate(await fetchAllRows(t.id), await fetchAllRows(r.id));
      story.sources = [t, r];
      log(`series: temp="${story.stats.series.temp}" rain="${story.stats.series.rain}" baseline 1991-2020 complete=${story.stats.baselineComplete}`);
      return story;
    },
    coe: async (log) => {
      const src = findByTitle(datasets, [/^coe bidding results prices$/, /coe bidding results/, /certificate of entitlement.*(bidding|premium)/, /\bcoe\b.*(premium|bidding|prices)/], { near: /\bcoe\b|certificate of entitlement/ });
      log(`source: ${src.id} "${src.name}"`);
      const rows = await fetchAllRows(src.id);
      log(`rows ${rows.records.length}/${rows.total} fields=[${rows.fields.join(",")}]`);
      const story = buildCoe(rows);
      story.sources = [src];
      log(`classes seen: ${story.stats.classes.join(" | ")}; panels: ${story.panels.map((p) => `${p.id} (${p.series.length} series)`).join(", ")}`);
      return story;
    },
    throughput: async (log) => {
      const port = findByTitle(datasets, [/^container throughput monthly$/, /container throughput.*monthly/, /container throughput/], { near: /container/ });
      const air = findByTitle(datasets, [/civil aircraft.*passengers.*changi.*monthly/, /changi airport.*monthly/, /air passenger.*changi/, /changi/], { near: /changi|air passenger|aircraft/ });
      log(`sources: ${port.id} "${port.name}" + ${air.id} "${air.name}"`);
      // Units: from the series label, else the dataset metadata (2 requests), else inferred + caveated.
      const metaUnit = async (id) => { try { const j = await get(`${UPSTREAM.catalogBase}/datasets/${encodeURIComponent(id)}/metadata`); log(`metadata ${id}: columnMetadata=${JSON.stringify(j?.data?.columnMetadata ?? null).slice(0, 400)}`); return unitFromMeta(j); } catch (e) { log(`metadata ${id} FAILED: ${e.message}`); return ""; } };
      const meta = { port: await metaUnit(port.id), air: await metaUnit(air.id) };
      log(`units from metadata: port="${meta.port}" air="${meta.air}"`);
      const story = buildThroughput(await fetchAllRows(port.id), await fetchAllRows(air.id), { meta });
      log(`units used: port="${story.facts.units.port}"${story.facts.units.portInferred ? " (inferred from magnitude)" : ""} air="${story.facts.units.air}"`);
      story.sources = [port, air];
      log(`series: port="${story.stats.series.port}" air="${story.stats.series.air}"`);
      return story;
    },
    "women-at-work": async (log) => {
      const src = findByTitle(datasets, [/resident labour force participation rate by age and sex/, /labour force participation rate.*age.*sex/, /labour force participation.*(age|sex)/], { near: /labour force participation/ });
      log(`source: ${src.id} "${src.name}"`);
      const story = buildLfpr(await fetchAllRows(src.id));
      story.sources = [src];
      log(`bands: ${story.bands.join(", ")}; series used: ${story.stats.seriesUsed}${story.stats.skippedYears.length ? `; years skipped: ${story.stats.skippedYears.join(", ")}` : ""}; missing years: ${story.facts.missingYears.join(", ") || "none"}`);
      log(`overall rate rows found: women=${story.stats.overallFound.women} men=${story.stats.overallFound.men}; all series: ${story.stats.seriesNames.join(" | ")}`);
      return story;
    },
    "household-income": async (log) => {
      // Decile tables: inflation-adjusted levels first, then nominal; household before per-member;
      // including employer CPF first. Change/growth tables are not levels and are only logged.
      // Cost: one table fetch per candidate tried (usually 1) + 1 for the Gini.
      const t = (d) => String(d.name || "").toLowerCase().replace(/[^a-z0-9&]+/g, " ").trim();
      const all = datasets.filter((d) => !d.deprecated && /household/.test(t(d)) && /income/.test(t(d)) && /decile/.test(t(d)));
      const isChange = (d) => /\b(change|growth|increase|per cent|percentage)\b/.test(t(d));
      // Income tables only (an expenditure survey also has "income decile" columns), longest span first.
      const isExpenditure = (d) => /expenditure|spending|consumption/.test(t(d));
      const span = (d) => { const m = t(d).match(/(19|20)\d{2}\s+(19|20)\d{2}/); if (!m) return 0; const [a, b] = m[0].split(/\s+/).map(Number); return b - a; };
      const rank = (d) => { const m = incomeMeasure(d.name); return (isExpenditure(d) ? 100 : 0) + (/income/.test(t(d)) && /by deciles?/.test(t(d)) ? 0 : 20) + (m.real ? 0 : 4) + (m.perMember ? 2 : 0) + (m.cpf === "excluding" ? 1 : 0); };
      const levels = all.filter((d) => !isChange(d)).sort((a, b) => rank(a) - rank(b) || span(b) - span(a) || a.name.length - b.name.length);
      const changes = all.filter(isChange);
      log(`decile tables: ${all.length} (${levels.length} levels, ${changes.length} change/growth)`);
      for (const d of levels) log(`  level  ${d.id} "${d.name}" real=${incomeMeasure(d.name).real} rank=${rank(d)} span=${span(d)}`);
      for (const d of changes) log(`  change ${d.id} "${d.name}" (not used: not a level)`);
      if (!levels.length) throw new Error("no household income by decile level table in the catalogue snapshot");
      const ginis = datasets.filter((d) => !d.deprecated && /gini/.test(t(d))).sort((a, b) => (/resident employed households/.test(t(b)) - /resident employed households/.test(t(a))) || a.name.length - b.name.length);
      log(`gini tables: ${ginis.map((d) => `${d.id} "${d.name}"`).join(" | ") || "none"}`);
      let gini = null;
      for (const d of ginis.slice(0, 2)) {
        try { const rows = await fetchAllRows(d.id); gini = { rows, title: d.name, src: d }; log(`gini source: ${d.id} "${d.name}" fields=[${rows.fields.join(",")}] first rows: ${JSON.stringify(rows.records.slice(0, 2)).slice(0, 500)}`); break; }
        catch (e) { log(`gini ${d.id} unreadable: ${e.message}`); }
      }
      let last = null;
      for (const d of levels.slice(0, 4)) {
        const rows = await fetchAllRows(d.id);
        log(`trying ${d.id} "${d.name}": rows ${rows.records.length}/${rows.total} fields=[${rows.fields.join(",")}]`);
        log(`  first rows: ${JSON.stringify(rows.records.slice(0, 2)).slice(0, 700)}`);
        try {
          const story = buildIncome({ rows, title: d.name }, gini);
          story.sources = [{ id: d.id, name: d.name, agency: d.agency }, ...(gini && story.stats.gini ? [{ id: gini.src.id, name: gini.src.name, agency: gini.src.agency, role: "Gini coefficient" }] : [])];
          story.facts.realChangeTables = changes.filter((x) => incomeMeasure(x.name).real).length;
          log(`income source: ${d.id} "${d.name}"`);
          log(`layout: ${story.stats.layout}; measure: ${JSON.stringify(story.facts.measure)}; section used: "${story.stats.section}"`);
          log(`sections: ${story.stats.sections.join(" | ")}; other rows: ${story.stats.others.join(" | ") || "none"}`);
          log(story.stats.gini ? `gini series used: ${story.stats.gini.chosen.join(" | ")}; not drawn: ${story.stats.gini.dropped.join(" | ") || "none"}; years before the income table: ${story.stats.gini.yearsBefore}${story.facts.gini.scaled ? "; published as 0-100, divided by 100" : ""}` : "gini: none (story has one panel)");
          log(`missing years: ${story.facts.missingYears.join(", ") || "none"}`);
          return story;
        } catch (e) {
          last = e;
          log(`tried ${d.id} "${d.name}": ${e.message}`);
        }
      }
      throw last;
    },
    "trade-partners": async (log) => {
      // Cost: 2 table fetches (annual tables are small) + 2 metadata requests for units.
      const t = (d) => String(d.name || "").toLowerCase().replace(/[^a-z0-9&/]+/g, " ").trim();
      const pick = (side) => {
        const c = datasets.filter((d) => !d.deprecated && new RegExp(`merchandise ${side}`).test(t(d)) && /(region|market|countr)/.test(t(d)) && !/domestic|re.?export|non.?oil|oil|percent|change|by commodity|by section/.test(t(d)));
        log(`${side} candidates: ${c.map((d) => `${d.id} "${d.name}"`).join(" | ") || "none"}`);
        return c.sort((a, b) => (/annual/.test(t(b)) - /annual/.test(t(a))) || a.name.length - b.name.length)[0];
      };
      const e = pick("exports"), i = pick("imports");
      if (!e || !i) throw new Error("no merchandise exports/imports by market tables in the catalogue snapshot");
      const metaUnit = async (id) => { try { return unitFromMeta(await get(`${UPSTREAM.catalogBase}/datasets/${encodeURIComponent(id)}/metadata`)); } catch (err) { log(`metadata ${id} FAILED: ${err.message}`); return ""; } };
      const meta = { exports: await metaUnit(e.id), imports: await metaUnit(i.id) };
      const er = await fetchAllRows(e.id), ir = await fetchAllRows(i.id);
      for (const [d, r] of [[e, er], [i, ir]]) { log(`source ${d.id} "${d.name}": rows ${r.records.length}/${r.total} fields=[${r.fields.slice(0, 8).join(",")}${r.fields.length > 8 ? `,… ${r.fields.length} in all` : ""}]`); log(`  first rows: ${JSON.stringify(r.records.slice(0, 2)).slice(0, 400)}`); }
      log(`units from metadata: exports="${meta.exports}" imports="${meta.imports}"`);
      const story = buildTrade({ rows: er, title: e.name }, { rows: ir, title: i.name }, { meta });
      story.sources = [e, i].map((d) => ({ id: d.id, name: d.name, agency: d.agency }));
      log(`grains: ${JSON.stringify(story.stats.grains)} scales: ${JSON.stringify(story.stats.scales)}${story.facts.unitInferred ? " (inferred from the size of the total)" : ""}; unit ${story.x.unit}`);
      log(`partners drawn: ${story.entities.map((x) => `${x.label}[${x.group || "-"}]`).join(", ")}`);
      log(`dropped (beyond top 40): ${story.stats.dropped.length}; in exports but not imports: ${story.stats.unmatched.join(" | ") || "none"}`);
      log(`rows: ${story.stats.classes.join(" | ")}`);
      return story;
    },
    industries: async (log) => {
      // Cost: 1 table fetch + 1 metadata request.
      const t = (d) => String(d.name || "").toLowerCase().replace(/[^a-z0-9&]+/g, " ").trim();
      const c = datasets.filter((d) => !d.deprecated && /gross domestic product|\bgdp\b/.test(t(d)) && /industry/.test(t(d)) && /current/.test(t(d)) && !/percent|change|growth|chained|contribution|per capita|deflator/.test(t(d)));
      log(`candidates: ${c.map((d) => `${d.id} "${d.name}"`).join(" | ") || "none"}`);
      const d = c.sort((a, b) => (/annual/.test(t(b)) - /annual/.test(t(a))) || a.name.length - b.name.length)[0];
      if (!d) throw new Error("no GDP at current prices by industry table in the catalogue snapshot");
      let meta = "";
      try { meta = unitFromMeta(await get(`${UPSTREAM.catalogBase}/datasets/${encodeURIComponent(d.id)}/metadata`)); } catch (err) { log(`metadata ${d.id} FAILED: ${err.message}`); }
      const rows = await fetchAllRows(d.id);
      log(`source ${d.id} "${d.name}": rows ${rows.records.length}/${rows.total} unit(meta)="${meta}"`);
      log(`  first rows: ${JSON.stringify(rows.records.slice(0, 2)).slice(0, 400)}`);
      const story = buildIndustry({ rows, title: d.name }, { meta });
      story.sources = [{ id: d.id, name: d.name, agency: d.agency }];
      log(`grain ${story.stats.grain}; GDP row "${story.stats.gdpRow}"; leaf sum / GDP in ${story.facts.to}: ${story.stats.nestRatio?.toFixed(3)}${story.facts.unitInferred ? "; unit inferred from the size of GDP" : ""}`);
      log(`rows: ${story.stats.classes.join(" | ")}`);
      return story;
    },
    "area-ageing": async (log) => {
      // Residents by planning area of RESIDENCE and age (not workplace, employment or difficulty
      // tables). Prefer an annual long series; else combine census tables (2000/2010/2020...) into
      // periods. Cost-capped: each candidate is probed for size first (1 request) and skipped above
      // AGE_MAX_ROWS (~24 requests at 2,500 a page).
      const AGE_MAX_ROWS = 60000;
      const t = (d) => String(d.name || "").toLowerCase().replace(/[^a-z0-9&/]+/g, " ").trim();
      const c = datasets.filter((d) => !d.deprecated && /planning area/.test(t(d)) && /\bage\b/.test(t(d)) && /resident|population/.test(t(d))
        && !/employed|workplace|place of work|\bwork|difficult|disabilit|occupation|industry|religion|language|literacy|education|ethnic|marital|income|travel|mode of transport/.test(t(d))
        && !/household/.test(t(d).replace(/general household survey/g, "")));
      // Snapshot tables name one year (Census 2000/2010/2020, GHS 2015); annual series name a range or "annual".
      const yearsIn = (d) => (t(d).match(/\b(19[5-9]\d|20[0-4]\d)\b/g) || []).length;
      const isSnapshot = (d) => /census|general household survey|\bghs\b/.test(t(d)) || (yearsIn(d) === 1 && !/annual/.test(t(d)));
      const annual = c.filter((d) => !isSnapshot(d)).sort((a, b) => a.name.length - b.name.length);
      const census = c.filter((d) => isSnapshot(d) && yearFromTitle(d.name)).sort((a, b) => yearFromTitle(a.name) - yearFromTitle(b.name));
      log(`annual candidates: ${annual.map((d) => `${d.id} "${d.name}"`).join(" | ") || "none"}`);
      log(`census candidates: ${census.map((d) => `${d.id} "${d.name}" (${yearFromTitle(d.name)})`).join(" | ") || "none"}`);
      const areas = await uraPlanningAreas(log);
      const opts = { regionOf: (k) => (areas && areas.get(k)) || TOWN_REGION[k] || null, regions: REGIONS, known: areas ? new Set(areas.keys()) : null };
      log(`planning-area whitelist: ${areas ? `${areas.size} URA areas` : "none (URA data unavailable; subzone tables detected by row count)"}`);
      const probe = async (d) => {
        const p = parseRows(await get(`${UPSTREAM.datastoreBase}/datastore_search?resource_id=${encodeURIComponent(d.id)}&limit=5`, { only429: true }));
        log(`${d.id}: total=${p.total} fields=[${p.fields.slice(0, 12).join(",")}${p.fields.length > 12 ? `,… ${p.fields.length} in all` : ""}] first rows: ${JSON.stringify(p.records.slice(0, 2)).slice(0, 300)}`);
        if (p.total > AGE_MAX_ROWS) { log(`  skipped: ${p.total} rows is over the ${AGE_MAX_ROWS}-row cap (~${Math.ceil(p.total / 2500)} requests)`); return null; }
        return p;
      };
      for (const d of annual.slice(0, 2)) {
        if (!(await probe(d))) continue;
        try {
          const story = buildAreaAgeing(await fetchTable(d.id, { max: AGE_MAX_ROWS }), opts);
          story.sources = [{ id: d.id, name: d.name, agency: d.agency }];
          log(`source ${d.id}: ${JSON.stringify(story.stats.columns)}; rows used ${story.stats.used}`);
          log(`areas: ${story.entities.map((e) => `${e.label}[${e.group}]`).join(", ")}; dropped: ${story.stats.dropped.join(", ") || "none"}`);
          return story;
        } catch (e) { log(`  tried ${d.id}: ${e.message}`); }
      }
      // Census tables: one per year (the most specific title per year), small (one row per area or subzone).
      const byYear = new Map();
      for (const d of census) { const y = yearFromTitle(d.name); if (!byYear.has(y) || /subzone/.test(t(byYear.get(y))) && !/subzone/.test(t(d))) byYear.set(y, d); }
      const tables = [];
      for (const [y, d] of [...byYear].sort((a, b) => a[0] - b[0]).slice(-6)) {
        if (!(await probe(d))) continue;
        tables.push({ rows: await fetchAllRows(d.id), title: d.name, year: y, src: d });
      }
      if (tables.length < 2) throw new Error(`no usable planning area by age table (annual: ${annual.length}, census years usable: ${tables.length})`);
      const story = buildAreaAgeingCensus(tables, opts);
      story.sources = tables.map(({ src }) => ({ id: src.id, name: src.name, agency: src.agency }));
      for (const x of story.stats.columns.tables) log(x.skipped ? `census ${x.year}: SKIPPED, ${x.reason || `only ${x.areas} planning areas matched`} (${x.dropped} labels dropped${x.droppedSample?.length ? `, e.g. ${x.droppedSample.join(" | ")}` : ""})` : `census ${x.year}: ${x.areas} areas, label column "${x.label}", ${x.columns} age-band columns${x.subzoneTable ? ", subzone table" : ""}; ${x.dropped} non-area labels dropped${x.droppedSample.length ? ` (e.g. ${x.droppedSample.join(" | ")})` : ""}${x.totalsDropped?.length ? `; WARNING "total" rows not matched to an area: ${x.totalsDropped.join(" | ")}` : ""}`);
      log(`areas: ${story.entities.map((e) => `${e.label}[${e.group}]`).join(", ")}; dropped: ${story.stats.dropped.join(", ") || "none"}`);
      return story;
    },
    prices: async (log) => {
      // Cost: 1 table fetch.
      const t = (d) => String(d.name || "").toLowerCase().replace(/[^a-z0-9&]+/g, " ").trim();
      const c = datasets.filter((d) => !d.deprecated && /consumer price index|\bcpi\b/.test(t(d)) && !/percent|change|weights?|household|income|core|mas|imputed|excluding/.test(t(d)))
        .sort((a, b) => (/annual/.test(t(b)) - /annual/.test(t(a))) || (/division|category|group/.test(t(b)) - /division|category|group/.test(t(a))) || a.name.length - b.name.length);
      log(`candidates: ${c.map((d) => `${d.id} "${d.name}"`).join(" | ") || "none"}`);
      let last = null;
      for (const d of c.slice(0, 3)) {
        const rows = await fetchAllRows(d.id);
        log(`trying ${d.id} "${d.name}": rows ${rows.records.length}/${rows.total} fields=[${rows.fields.slice(0, 6).join(",")}${rows.fields.length > 6 ? `,… ${rows.fields.length} in all` : ""}]`);
        try {
          const story = buildPrices({ rows, title: d.name });
          story.sources = [{ id: d.id, name: d.name, agency: d.agency }];
          log(`grain ${story.stats.grain}; base ${story.facts.base}; all items "${story.stats.allItems}"; divisions: ${story.stats.divisions.join(" | ")}`);
          log(`not used: ${story.stats.skipped.join(" | ") || "none"}`);
          return story;
        } catch (e) { last = e; log(`  ${e.message}`); }
      }
      throw last || new Error("no CPI table in the catalogue snapshot");
    },
  };
  mkdirSync(new URL("stories/", out), { recursive: true });
  // Freshness: each story's latest period against its sources' coverage end, from the catalogue
  // snapshot above (0 extra data.gov.sg requests).
  const catById = new Map(datasets.map((d) => [d.id, d]));
  const freshness = [];
  for (const [slug, make] of Object.entries(builders)) {
    const lines = [];
    const log = (l) => lines.push(l);
    try {
      const story = await make(log);
      const st = story.stats;
      const meta = STORIES.find((x) => x.slug === slug);
      const fr = freshnessFor(slug, story, meta?.sources, catById);
      story.asOf = fr.asOf;
      freshness.push(fr.row);
      writeFileSync(new URL(`stories/${slug}.json`, out), JSON.stringify({ ...story, builtAt: new Date().toISOString() }));
      if (meta) writeFileSync(new URL(`s/${slug}.html`, out), sharePage(meta, story));
      console.log(`OK   ${slug}: periods=${st.periods} (${story.periods[0]}..${story.periods.at(-1)}) entities=${st.entities}${st.townsSeen ? ` of ${st.townsSeen} seen` : ""}${st.rowsUsed ? ` rowsUsed=${JSON.stringify(st.rowsUsed)}` : ""}`);
      for (const l of lines) console.log(`     ${l}`);
      if (story.facts) console.log(`     facts: ${JSON.stringify(story.facts)}`);
    } catch (e) {
      for (const l of lines) console.log(`     ${l}`);
      const prev = await previous(`stories/${slug}.json`);
      const meta = STORIES.find((x) => x.slug === slug);
      if (prev?.periods?.length) {
        writeFileSync(new URL(`stories/${slug}.json`, out), JSON.stringify(prev));
        if (meta) writeFileSync(new URL(`s/${slug}.html`, out), sharePage(meta, prev));
        carried.push(`stories/${slug}.json`);
        console.log(`CARRIED ${slug}: ${e.message}; kept the previous site's story (to ${latestPeriod(prev)}, built ${prev.builtAt})`);
        freshness.push({ slug, after: latestPeriod(prev), limit: null, status: "carried", sources: [] });
      } else {
        console.log(`SKIP ${slug}: ${e.message} (the story page will say its data isn't in this build)`);
        freshness.push({ slug, after: null, limit: null, status: "missing", sources: [] });
      }
    }
  }
  // Before/after: the live site's previous story files (12 small reads of our own site).
  console.log("\n--- freshness ---");
  const liveBase = process.env.STORIES_LIVE_URL || `${prevBase}stories/`;
  for (const row of freshness) {
    row.before = null;
    if (liveBase !== "none") {
      try { const r = await fetch(`${liveBase}${row.slug}.json`, { signal: AbortSignal.timeout(15000) }); if (r.ok) row.before = latestPeriod(await r.json()); } catch { /* not reachable: before stays blank */ }
    }
  }
  console.log("FRESHNESS slug | live before | this build | sources cover to | status");
  for (const r of freshness) {
    console.log(`FRESHNESS ${r.slug} | ${r.before ?? "–"} | ${r.after ?? "–"} | ${r.limit ?? "–"} | ${r.status.toUpperCase()}${r.status === "stale" ? ": the sources cover a later period than the story" : ""}`);
    // Each source and whether it counted (archived sources that end before the story's latest period don't).
    for (const s of r.sources) console.log(`     source ${s.id} to ${s.coverageEnd ?? "?"}${s.counted ? "" : ` (not counted: ${notCountedReason(s)})`}`);
  }
  const nStale = freshness.filter((r) => r.status === "stale").length;
  console.log(`freshness: ${freshness.filter((r) => r.status === "ok").length} ok, ${nStale} stale, ${freshness.filter((r) => r.status === "unknown").length} unknown (no coverage date), ${freshness.filter((r) => r.status === "missing").length} missing, ${freshness.filter((r) => r.status === "carried").length} carried over`);
  writeFileSync(new URL("freshness.json", out), JSON.stringify({ builtAt: new Date().toISOString(), stories: freshness }, null, 1));
  // The freshness gate: a story older than its datasets fails the build (after the remaining
  // steps, so the log is complete). The deploy then keeps the previous site.
  const stale = staleStories({ stories: freshness });
  if (stale.length) {
    for (const s of stale) console.error(`FRESHNESS FAILED ${s}`);
    console.error(`freshness gate: ${stale.length} stor${stale.length === 1 ? "y is" : "ies are"} older than their datasets; failing the build`);
    process.exitCode = 1;
  } else console.log("freshness gate: passed (no story is older than its datasets)");
}

// ---------- 6. record tables: outline for maps, the bankruptcy table's real shape, aggregation probe ----------
// Cost: the outline reuses the URA download above (0 requests if the stories ran, else 2);
// shape 1 request; probe 2 requests.
if (!process.env.SKIP_RECORDS && datasets.length) {
  console.log("\n--- record tables ---");
  const u = await uraGeo();
  if (u?.geo) {
    const feats = u.geo.features || [];
    const types = {}; for (const f of feats) types[f.geometry?.type || "none"] = (types[f.geometry?.type || "none"] || 0) + 1;
    console.log(`outline source: ${feats.length} features, geometry types ${JSON.stringify(types)}, first coordinates ${JSON.stringify(feats[0]?.geometry?.coordinates ?? feats[0]?.geometry?.geometries?.[0]?.coordinates ?? null).slice(0, 160)}`);
    const o = outlineFromGeoJson(u.geo);
    const body = JSON.stringify({ source: u.pick.id, ...o });
    if (o.areas.length) writeFileSync(new URL("sg-outline.json", out), body);
    else console.log(`outline: 0 areas${o.skipped ? ` (${o.skipped})` : ""}; not written, maps draw on a plain frame`);
    console.log(`outline: ${u.pick.id} -> ${o.areas.length} areas, ${o.areas.reduce((a, x) => a + x.rings.reduce((b, r) => b + r.length, 0), 0)} points, ${body.length} bytes (gzip ${gzipSync(Buffer.from(body)).length})`);
  } else console.log(`outline: not written (${u ? u.error?.message : "no planning-area dataset"}); maps draw on a plain frame`);
  const t = (d) => String(d.name || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const bk = datasets.filter((d) => !d.deprecated && /bankruptcy/.test(t(d)));
  console.log(`bankruptcy tables: ${bk.map((d) => `${d.id} "${d.name}"`).join(" | ") || "none"}`);
  // Nat's case is the record-level petitions table; the annual pivot tables are wide time series.
  const BANKRUPTCY_ID = "d_c2bd8cbf79582869bda11f69cae6c059";
  const target = bk.find((d) => d.id === BANKRUPTCY_ID) || bk.find((d) => /by bankruptcy number/.test(t(d))) || bk.find((d) => /petition|application/.test(t(d))) || bk[0];
  if (target) {
    try {
      const page = parseRows(await get(`${UPSTREAM.datastoreBase}/datastore_search?resource_id=${encodeURIComponent(target.id)}&limit=500&sort=${encodeURIComponent("_id desc")}`, { only429: true }));
      const wide = detectWide(page.fields);
      const roles = recordRoles(page.records, page.fields);
      console.log(`shape ${target.id} "${target.name}": total=${page.total} fields=[${page.fields.join(",")}] wide=${Boolean(wide)} inferSpec=${JSON.stringify(wide ? inferSpec(wideToLong(page.records, wide), ["period", "series", "value"]) : inferSpec(page.records, page.fields))}`);
      if (wide) console.log(`  wide time series (years as columns): charted as lines, not as a record table`);
      // Values of name/ID-like columns are never logged; only the column roles.
      console.log(`  roles: dates=${roles.dates.map((d) => `${d.id}(${d.grain},${d.ratio.toFixed(2)})`).join(",") || "none"} pairs=${JSON.stringify(roles.pairs)} cats=${roles.cats.map((c) => `${c.id}(${c.unique})`).join(",") || "none"} geo=${JSON.stringify(roles.geo)} postal=${roles.postal} text=${roles.text.map((x) => `${x.id}${x.private ? "(private)" : ""}`).join(",")}`);
      console.log(`  views: ${recordViews(roles).map((v) => v.id).join(", ")}`);
      for (const c of roles.cats) console.log(`  category ${c.id}: ${[...new Set(page.records.map((r) => String(r[c.id] ?? "")))].slice(0, 12).join(" | ")}`);
      for (const d of roles.dates) console.log(`  date ${d.id} samples: ${page.records.slice(0, 3).map((r) => r[d.id]).join(" | ")}`);
      // Aggregation probe: does the datastore do distinct / SQL for us? Logged only; not used at runtime.
      const cat = roles.cats[0]?.id || page.fields[0];
      try {
        const j = await get(`${UPSTREAM.datastoreBase}/datastore_search?resource_id=${encodeURIComponent(target.id)}&fields=${encodeURIComponent(cat)}&distinct=true&limit=50`, { only429: true });
        const r = parseRows(j);
        console.log(`  probe distinct=true on ${cat}: ok, ${r.records.length} rows returned, total=${r.total} (a real distinct would return about ${new Set(page.records.map((x) => x[cat])).size}+)`);
      } catch (e) { console.log(`  probe distinct=true: not available (${e.message.slice(0, 120)})`); }
      try {
        const sql = `SELECT "${cat}", COUNT(*) FROM "${target.id}" GROUP BY "${cat}"`;
        const j = await get(`${UPSTREAM.datastoreBase}/datastore_search_sql?sql=${encodeURIComponent(sql)}`, { only429: true });
        console.log(`  probe datastore_search_sql: ok, ${JSON.stringify(j).slice(0, 200)}`);
      } catch (e) { console.log(`  probe datastore_search_sql: not available (${e.message.slice(0, 120)})`); }
    } catch (e) { console.log(`shape ${target.id}: FAILED ${e.message}`); }
  }
}

// ---------- summary ----------
const ns = netState();
console.log(`\nbuild: ${carried.length ? `DEGRADED, carried over from ${prevBase}: ${carried.join(", ")}` : "no files carried over"}${ns.down ? "; data.gov.sg was unreachable" : ""}${ns.budgetSpent ? "; the BUILD_MAX_MINUTES budget ran out" : ""}`);

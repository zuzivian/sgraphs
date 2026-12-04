// Static build: copies the site into dist/, snapshots the dataset catalogue to dist/catalog.json
// (so visitors never crawl it), and smoke-fetches a few real datasets to log their response shapes.
// No dependencies. Environment knobs:
//   SKIP_SNAPSHOT=1           skip all network steps (offline build)
//   SNAPSHOT_MAX_MINUTES=40   time cap for the snapshot; on cap or failure a partial snapshot is written
//   SMOKE_IDS=d_a,d_b,d_c     datasets to smoke-fetch (default: two known datasets + one from the snapshot)
//   SKIP_SMOKE=1              skip the smoke-fetch step
//   SKIP_FEATURED=1           skip precomputing dist/featured.json (cards then load lazily at runtime)
//   SKIP_STORIES=1            skip pre-building dist/stories/*.json
import { rmSync, mkdirSync, cpSync, writeFileSync } from "node:fs";
import { CONFIG as APP } from "../src/config.js";
import { parseCatalogPage, parseRows, parseDatasetMeta, inferSpec, buildSeries, detectWide, wideToLong, isChartable } from "../src/parse.js";
import { UPSTREAM } from "../src/config.js";
import { FEATURED } from "../src/featured.js";
import { summarize, caption } from "../src/insights.js";
import { buildHdbTowns } from "../src/storydata.js";
import { STORIES } from "../src/stories.js";

const out = new URL("../dist/", import.meta.url);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ["index.html", "favicon.svg"]) cpSync(new URL(`../${f}`, import.meta.url), new URL(f, out));
cpSync(new URL("../src/", import.meta.url), new URL("src/", out), { recursive: true });
console.log("copied site -> dist/");

if (process.env.SKIP_SNAPSHOT) { console.log("SKIP_SNAPSHOT set; no network steps"); process.exit(0); }

const INTERVAL_MS = 2200; // stays under the unauthenticated limit (resets every 10 s)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;
async function get(url) {
  for (let i = 0; i < 6; i++) {
    const wait = last + INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    let res;
    try { res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30000) }); }
    catch (e) { if (i < 5) { await sleep(5000); continue; } throw e; }
    if (res.status === 429 || res.status >= 500) {
      const ra = Number(res.headers.get("Retry-After"));
      await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(60, ra) * 1000 : 11000 * (i + 1));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  }
  throw new Error(`gave up on ${url}`);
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
    const page = parseCatalogPage(await get(`${UPSTREAM.catalogBase}/datasets?page=${p}`));
    pages = page.pages;
    if (!page.datasets.length) { pages = p - 1; break; }
    all.push(...page.datasets);
    pagesFetched = p;
    if (p === 1 || p % 25 === 0 || p === pages) console.log(`catalogue page ${p}/${pages} (${all.length} datasets, ${Math.round((Date.now() - started) / 1000)} s)`);
  }
} catch (e) {
  stopReason = e.message;
}
const datasets = [...new Map(all.map((d) => [d.id, d])).values()];
const complete = pages != null && pagesFetched >= pages && !stopReason;
if (datasets.length) {
  writeFileSync(new URL("catalog.json", out), JSON.stringify({ fetchedAt: new Date().toISOString(), complete, pages, pagesFetched, datasets }));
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
  if (!rowsCache.has(id)) rowsCache.set(id, fetchAllRowsNow(id));
  return rowsCache.get(id);
}
async function fetchAllRowsNow(id) {
  const records = []; let fields = [], total = 0;
  for (let offset = 0; offset < CARD_MAX_ROWS; offset += 2500) {
    const page = parseRows(await get(`${UPSTREAM.datastoreBase}/datastore_search?resource_id=${encodeURIComponent(id)}&limit=2500&offset=${offset}`));
    if (!fields.length) fields = page.fields;
    total = page.total;
    records.push(...page.records);
    if (page.records.length < 2500 || records.length >= total) break;
  }
  return { records, fields, total };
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

// ---------- 4. stories: pre-built so story pages make no API calls ----------
if (!process.env.SKIP_STORIES) {
  console.log("\n--- stories ---");
  const builders = {
    "hdb-towns": async () => {
      const [resaleId, rentId] = STORIES.find((s) => s.slug === "hdb-towns").sources.map((x) => x.id);
      return buildHdbTowns(await fetchAllRows(resaleId), await fetchAllRows(rentId), { from: 2008 });
    },
  };
  mkdirSync(new URL("stories/", out), { recursive: true });
  for (const [slug, make] of Object.entries(builders)) {
    try {
      const story = await make();
      const st = story.stats;
      writeFileSync(new URL(`stories/${slug}.json`, out), JSON.stringify({ ...story, builtAt: new Date().toISOString() }));
      console.log(`OK   ${slug}: periods=${st.periods} (${story.periods[0]}..${story.periods.at(-1)}) entities=${st.entities} rowsUsed=${JSON.stringify(st.rowsUsed)}`);
      for (const d of st.dropped) console.log(`     dropped ${d.town}: ${d.reason}`);
      const gappy = story.entities.filter((e) => e.gaps).map((e) => `${e.label}(${e.gaps})`);
      if (gappy.length) console.log(`     gaps (quarters with no figure, left blank): ${gappy.join(", ")}`);
      if (story.facts) console.log(`     facts: ${JSON.stringify(story.facts)}`);
    } catch (e) {
      console.log(`SKIP ${slug}: ${e.message} (the story page will say its data isn't in this build)`);
    }
  }
}

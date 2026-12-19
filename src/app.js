import { CONFIG } from "./config.js";
import { loadCatalog, loadMoreCatalog, loadRows, loadDatasetMeta, prefetchRows } from "./api.js";
import { recordPlan, renderRecords } from "./records.js";
import {
  isChartable, buildIndex, search, inferSpec, buildSeries, detectWide, wideToLong,
  humanize, guessUnit, formatNumber, formatPeriod, profileColumns, formatBytes,
} from "./parse.js";
import { renderChart } from "./chart.js";
import { renderShelves, readyCards } from "./cards.js";
import { citeAPA, apiSnippets, toCSV, indexSeries, fileBase, chartToSVG, download, svgToPNG } from "./research.js";
import { FEATURED } from "./featured.js";
import { renderStory, renderStoryShelf, loadStory } from "./storypage.js";
import { renderHol } from "./holcard.js";
import { renderExplore, provenIds, loadSparks, card, annotated } from "./explore.js";
import { renderTopics, renderTopic } from "./topicpage.js";
import { renderMoves } from "./moves.js";
import { annotate, surprisePool, topicLabel } from "./discover.js";
import { relatedDatasets, storiesOnTopic, EXAMPLE_QUERIES } from "./related.js";
import { reducedMotion, revealOnView, setMotion, motionPaused, systemReduced, applyMotionAttr, onMotionChange } from "./motion.js";
import { MOTION, applyMotionTokens } from "./motiontokens.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const view = $("#view");

const state = { metaById: new Map(), datasets: [], byId: new Map(), index: [], loading: true, error: null, progress: null, fetchedAt: null };
let routeCtl = null;
let chartCleanup = null;

// ---------- catalogue ----------
const catalogCtl = new AbortController();
function setCatalog(list) {
  state.datasets = list.filter((d) => isChartable(d) && !d.deprecated);
  state.deprecated = list.filter((d) => isChartable(d) && d.deprecated);
  state.byId = new Map(state.datasets.map((d) => [d.id, d]));
  state.index = buildIndex(state.datasets);
}
async function initCatalog() {
  state.loading = true; state.error = null; refreshHome();
  try {
    const res = await loadCatalog({ signal: catalogCtl.signal, onProgress: progress });
    applyCatalog(res);
  } catch (e) {
    if (e.name === "AbortError") return;
    state.loading = false; state.error = e.message;
  }
  refreshHome();
  syncTitle();
}
function progress({ datasets, page, pages }) {
  setCatalog(datasets); state.progress = { page, pages }; refreshHome(); syncTitle();
}
function applyCatalog(res) {
  state.catalog = res;
  setCatalog(res.datasets);
  state.fetchedAt = res.fetchedAt;
  state.loading = false; state.progress = null;
}
async function loadMore() {
  if (state.loading || !state.catalog?.nextPage) return;
  state.loading = true; state.error = null; refreshHome();
  try { applyCatalog(await loadMoreCatalog(state.catalog, { signal: catalogCtl.signal, onProgress: progress })); }
  catch (e) { if (e.name === "AbortError") return; state.loading = false; state.error = e.message; }
  refreshHome();
  syncTitle();
}
/** Fill in dataset name/agency once the catalogue knows them (deep links load rows first). */
function syncTitle() {
  const r = parseHash();
  if (r.name === "dataset") renderRelated(r.id);
  const m = r.name === "dataset" && state.byId.get(r.id);
  if (!m || !$("#ds-title") || $("#ds-title").dataset.filled) return;
  $("#ds-title").textContent = m.name; $("#ds-title").dataset.filled = "1";
  $(".eyebrow").textContent = m.agency; document.title = `${m.name} · SGraphs`;
  renderResearch(r.id, lastRows.id === r.id ? lastRows.data : undefined);
}

// ---------- routing ----------
function parseHash() {
  const h = location.hash.replace(/^#/, "") || "/";
  const [path, qs = ""] = h.split("?");
  const params = new URLSearchParams(qs);
  const st = path.match(/^\/story\/([\w-]+)/);
  if (st) return { name: "story", slug: st[1], params };
  if (/^\/explore\/?$/.test(path)) return { name: "explore", params };
  if (/^\/topics\/?$/.test(path)) return { name: "topics", params };
  const yr = path.match(/^\/year(?:\/(\d{4}))?\/?$/);
  if (yr) return { name: "year", year: yr[1] ? Number(yr[1]) : null, params };
  const tp = path.match(/^\/topic\/([\w-]+)/);
  if (tp) return { name: "topic", id: tp[1], params };
  const m = path.match(/^\/d\/([\w-]+)/);
  return m ? { name: "dataset", id: m[1], params } : { name: "home", params };
}
function setParams(params, replace = true) {
  const r = parseHash();
  const base = r.name === "dataset" ? `#/d/${r.id}` : r.name === "explore" ? "#/explore" : "#/";
  const qs = params.toString();
  const url = base + (qs ? "?" + qs : "");
  if (replace) history.replaceState(null, "", url); else location.hash = url;
}

// ---------- motion ----------
// "Reduce motion" in the header (WCAG 2.2.2): stops every looping or autoplaying animation and
// keeps them stopped on this browser. Hidden when the system already asks for reduced motion.
function initMotionToggle() {
  applyMotionTokens();
  applyMotionAttr();
  const b = $("#motion-toggle");
  if (!b) return;
  const sync = () => { b.hidden = systemReduced(); b.setAttribute("aria-pressed", String(motionPaused())); };
  sync();
  b.addEventListener("click", () => setMotion(motionPaused()));
  onMotionChange(sync);
  if (typeof matchMedia === "function") matchMedia("(prefers-reduced-motion: reduce)").addEventListener?.("change", () => { applyMotionAttr(); sync(); });
}
initMotionToggle();

let storyCleanup = null;
function render() {
  const r = parseHash();
  storyCleanup?.(); storyCleanup = null;
  if (r.name === "story" || r.name === "year") {
    homeMounted = false; homeCtl?.abort(); routeCtl?.abort(); chartCleanup?.(); chartCleanup = null;
    const ctl = (routeCtl = new AbortController());
    // The time machine loads only when opened, so it adds nothing to the first load.
    const go = r.name === "story" ? renderStory(view, r.slug, { signal: ctl.signal }) : import("./timemachine.js").then((m) => (ctl.signal.aborted ? () => {} : m.renderYear(view, r.year, { signal: ctl.signal })));
    // Leaving the page while its data is still loading aborts the fetch: that is not an error.
    go.then((c) => { if (!ctl.signal.aborted) storyCleanup = c; else c?.(); }).catch((e) => { if (e?.name !== "AbortError") throw e; });
  } else if (r.name === "dataset") renderDataset(r);
  else if (r.name === "explore") renderExploreRoute(r);
  else if (r.name === "topics" || r.name === "topic") {
    homeMounted = false; homeCtl?.abort(); routeCtl?.abort(); chartCleanup?.(); chartCleanup = null;
    const all = state.datasets.concat(state.deprecated || []);
    if (r.name === "topics") renderTopics(view, all, { status: exploreStatus() }); else renderTopic(view, r.id, all, { status: exploreStatus() });
  }
  else if (r.params.has("all")) location.replace("#/explore"); // old "Browse all" links
  else renderHome(r);
}

// ---------- explore ----------
function exploreStatus() {
  if (state.loading) return `loading the catalogue${state.progress ? ` (page ${state.progress.page} of ${state.progress.pages})` : "…"}`;
  if (state.catalog?.nextPage) return "partial catalogue: only part of it is loaded";
  return "";
}
function renderExploreRoute(r) {
  if (!$("#explore")) { homeMounted = false; homeCtl?.abort(); routeCtl?.abort(); chartCleanup?.(); chartCleanup = null; }
  renderExplore(view, state.datasets.concat(state.deprecated || []), r.params, {
    status: exploreStatus(),
    go: (params, replace) => { const qs = params.toString(); const url = "#/explore" + (qs ? "?" + qs : ""); if (replace) { history.replaceState(null, "", url); render(); } else location.hash = url; },
  });
  if (!$("#ex-title").dataset.focused) { $("#ex-title").dataset.focused = "1"; $("#ex-title").focus({ preventScroll: true }); }
}
const routeKey = (r) => `${r.name}:${r.id || r.slug || ""}`;
let lastRoute = routeKey(parseHash());
window.addEventListener("hashchange", () => {
  const key = routeKey(parseHash()), moved = key !== lastRoute;
  lastRoute = key;
  // A new page starts at the top (story walk-throughs follow the scroll position, so arriving
  // mid-page would move the chart off a link's ?at= moment). Home keeps its place.
  if (moved && parseHash().name !== "home") window.scrollTo(0, 0);
  if (moved && typeof document.startViewTransition === "function" && !reducedMotion()) {
    // A newer navigation skips the running transition; that rejects its promises, harmlessly.
    const t = document.startViewTransition(render);
    for (const q of [t.ready, t.finished, t.updateCallbackDone]) q?.catch(() => {});
  } else render();
});

// ---------- home ----------
let homeMounted = false;
let homeCtl = null;
function renderHome(r) {
  routeCtl?.abort(); chartCleanup?.(); chartCleanup = null;
  const q = r.params.get("q") || "";
  const agency = r.params.get("agency") || "";
  document.title = "SGraphs · Singapore: by the numbers";
  if (!homeMounted || !$("#q")) {
    view.innerHTML = `
      <section class="hero">
        <h1>Singapore: <em>by the numbers</em></h1>
        <div class="hero-row">
          <form class="searchbar" role="search" onsubmit="return false">
            <label for="q" class="sr-only">Search datasets and agencies</label>
            <svg aria-hidden="true" viewBox="0 0 24 24" class="icon"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
            <input id="q" type="search" autocomplete="off" spellcheck="false" placeholder="Search datasets or agencies" />
            <kbd aria-hidden="true">/</kbd>
          </form>
          <div class="hero-actions">
            <button type="button" class="btn primary" id="surprise">Surprise me <span aria-hidden="true">✦</span></button>
            <a class="btn" href="#/topics" id="browse-topics">Browse by topic</a>
            <a class="all-link" href="#/explore" id="browse-all">All datasets <span aria-hidden="true">→</span></a>
          </div>
        </div>
        <p class="status hero-status" id="status" role="status" aria-live="polite"></p>
      </section>
      <div id="stories" class="shelves"></div>
      <div id="hol" class="shelves"></div>
      <div id="moves" class="shelves"></div>
      <div id="shelves" class="shelves"></div>
      <section aria-labelledby="results-h" id="results-section"><h2 id="results-h" class="section-h"></h2><ol class="results" id="results"></ol></section>`;
    homeMounted = true;
    homeCtl?.abort();
    homeCtl = new AbortController();
    renderStoryShelf($("#stories"), { signal: homeCtl.signal });
    renderHol($("#hol"), { loadStory, signal: homeCtl.signal });
    renderShelves($("#shelves"), { signal: homeCtl.signal });
    $("#surprise").addEventListener("click", (e) => surprise(e.currentTarget));
    const input = $("#q");
    // The empty search box cycles through example searches (reduced motion: one fixed example).
    if (reducedMotion()) input.placeholder = `Search datasets or agencies, e.g. “${EXAMPLE_QUERIES[0]}”`;
    else {
      let k = 0;
      const iv = setInterval(() => {
        if (!input.isConnected) return clearInterval(iv);
        if (input.value) return;
        input.placeholder = reducedMotion() ? `Search datasets or agencies, e.g. “${EXAMPLE_QUERIES[0]}”` : `Try “${EXAMPLE_QUERIES[k++ % EXAMPLE_QUERIES.length]}”`;
      }, 2600);
      homeCtl.signal.addEventListener("abort", () => clearInterval(iv));
    }
    let t;
    input.addEventListener("input", () => {
      clearTimeout(t);
      t = setTimeout(() => { const p = parseHash().params; input.value ? p.set("q", input.value) : p.delete("q"); setParams(p); refreshHome(); }, 60);
    });

  }
  $("#q").value = q;
  refreshHome();
  if (!r.params.get("q") && document.activeElement === document.body && matchMedia("(min-width: 700px)").matches) $("#q").focus();
}

function refreshHome() {
  const r = parseHash();
  if (r.name === "explore" && $("#explore")) return renderExploreRoute(r);
  // Topic pages re-render once the catalogue arrives (not on every progress page).
  if ((r.name === "topics" || r.name === "topic") && !state.loading) return render();
  if (r.name !== "home" || !$("#results")) return;
  // Biggest moves + topic tiles: once the catalogue has loaded (sparks.json is a static file).
  const mv = $("#moves");
  if (mv && !state.loading && state.datasets.length && mv.dataset.n !== String(state.datasets.length)) { mv.dataset.n = String(state.datasets.length); renderMoves(mv, state.datasets); }
  const q = r.params.get("q") || "";
  const agency = r.params.get("agency") || "";
  // Featured shelves are the default; searching, filtering or "browse all" shows the list.
  const browsing = Boolean(q.trim() || agency);
  $("#shelves").hidden = browsing;
  $("#stories").hidden = browsing;
  $("#hol").hidden = browsing;
  $("#results-section").hidden = !browsing;
  $("#browse-all").hidden = browsing;

  // agency options
  // The agency filter lives in Explore now; ?agency= links still filter the home results.
  const counts = new Map();
  for (const d of state.datasets) counts.set(d.agency, (counts.get(d.agency) || 0) + 1);

  // Deprecated datasets are left out of default search; ?deprecated=1 includes them.
  const withDep = r.params.get("deprecated") === "1";
  let pool = withDep ? state.datasets.concat(state.deprecated || []) : state.datasets;
  if (agency) pool = pool.filter((d) => d.agency === agency);
  let list, heading;
  if (q.trim()) {
    list = search(agency || withDep ? buildIndex(pool) : state.index, q, 80);
    heading = `${list.length === 80 ? "Top 80" : list.length} result${list.length === 1 ? "" : "s"} for “${esc(q)}”`;
  } else {
    list = pool.slice().sort((a, b) => (b.updated || "").localeCompare(a.updated || "")).slice(0, 30);
    heading = agency ? `Recently updated from ${esc(agency)} · <a href="#/explore?agency=${encodeURIComponent(agency)}">explore all</a> · <a href="#/">clear</a>` : "Recently updated";
  }

  const status = $("#status");
  if (state.error && !state.datasets.length) {
    status.innerHTML = `<span class="err">${esc(state.error)}</span> <button type="button" class="btn" id="retry">Retry</button>`;
    $("#retry").onclick = () => initCatalog();
  } else if (state.loading) {
    status.innerHTML = `<span class="spinner" aria-hidden="true"></span> Loading the catalogue${state.progress ? ` · page ${state.progress.page} of ${state.progress.pages}` : "…"}${state.datasets.length ? ` · ${state.datasets.length} datasets so far` : ""}`;
  } else if (state.catalog?.nextPage) {
    // Partial catalogue: say so plainly and let people fetch more on demand.
    const c = state.catalog;
    status.innerHTML = `${state.datasets.length.toLocaleString("en-SG")} chartable datasets loaded so far${c.pages ? ` (catalogue page ${c.nextPage - 1} of ${c.pages})` : ""}. Search only covers what's loaded.
      <button type="button" class="btn" id="more">Load more datasets</button>${state.error ? ` <span class="err">${esc(state.error)}</span>` : ""}`;
    $("#more").onclick = loadMore;
  } else {
    const dep = state.deprecated?.length || 0;
    status.innerHTML = `${state.datasets.length.toLocaleString("en-SG")} chartable datasets from ${counts.size} agencies.<span class="status-all"> <a href="#/explore">All datasets →</a></span>` +
      (dep ? ` ${withDep ? `Including ${dep} deprecated. <a href="#/${depLink(false)}">Hide them</a>` : `${dep} deprecated hidden. <a href="#/${depLink(true)}">Show them</a>`}` : "");
  }

  $("#results-h").innerHTML = state.datasets.length || !state.loading ? heading : "";
  const ol = $("#results");
  if (!list.length && !state.loading) {
    ol.innerHTML = `<li class="empty">No datasets match. Try fewer or different words${agency ? ", or clear the agency filter" : ""}.</li>`;
    return;
  }
  ol.innerHTML = list.map((d) => `
    <li><a class="card" href="#/d/${esc(d.id)}">
      <span class="card-title">${highlight(d.name, q)}${d.deprecated ? ` <span class="badge">Deprecated</span>` : ""}</span>
      <span class="card-meta"><span class="agency">${highlight(d.agency, q)}</span>${d.updated ? `<span>Updated ${esc(fmtDate(d.updated))}</span>` : ""}</span>
    </a></li>`).join("") || (state.loading ? skeleton(6) : "");
}

function depLink(on) {
  const p = parseHash().params;
  on ? p.set("deprecated", "1") : p.delete("deprecated");
  const qs = p.toString();
  return qs ? "?" + qs : "";
}

function highlight(text, q) {
  let out = esc(text);
  const terms = q.toLowerCase().split(/\s+/).filter((t) => t.length > 1).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (!terms.length) return out;
  return out.replace(new RegExp(`(${terms.map(esc).join("|")})`, "gi"), "<mark>$1</mark>");
}
const skeleton = (n) => Array.from({ length: n }, () => `<li><div class="card skeleton" aria-hidden="true"><span></span><span></span></div></li>`).join("");
const fmtDate = (s) => { const d = new Date(s); return Number.isNaN(+d) ? s : d.toLocaleDateString("en-SG", { day: "numeric", month: "short", year: "numeric" }); };

// ---------- dataset ----------
async function renderDataset(r) {
  homeMounted = false;
  homeCtl?.abort();
  routeCtl?.abort(); chartCleanup?.(); chartCleanup = null;
  const ctl = (routeCtl = new AbortController());
  const meta = state.byId.get(r.id);
  const name = meta?.name || "Dataset";
  document.title = `${name} · SGraphs`;
  view.innerHTML = `
    <nav class="crumbs"><a href="#/" id="back">← All datasets</a></nav>
    <header class="ds-head">
      <p class="eyebrow">${esc(meta?.agency || "")}</p>
      <h1 id="ds-title" tabindex="-1"${meta ? ' data-filled="1"' : ""}>${esc(name)}</h1>
      <p class="ds-meta">${meta?.updated ? `Updated ${esc(fmtDate(meta.updated))} · ` : ""}<code>${esc(r.id)}</code></p>
      <div class="actions">
        <a class="btn primary" href="${esc(CONFIG.datasetPage(r.id))}" target="_blank" rel="noopener">Download CSV on data.gov.sg <span aria-hidden="true">↗</span><span class="sr-only">(opens in a new tab)</span></a>
        <button type="button" class="btn" id="share">Copy link</button>
        ${surprised === r.id ? `<button type="button" class="btn" id="again">Another surprise <span aria-hidden="true">✦</span></button>` : ""}
      </div>
    </header>
    <section class="panel" aria-labelledby="ds-title">
      <div id="controls" class="controls"></div>
      <div class="chart-wrap" id="chart-wrap">
        <div class="chart-state" id="chart-state" role="status" aria-live="polite"><span class="spinner" aria-hidden="true"></span> Loading rows…</div>
        <div id="chart"></div>
        <p class="sr-only" data-live aria-live="polite"></p>
      </div>
      <p class="note" id="note"></p>
      <div class="export" id="export" hidden role="group" aria-label="Download this chart">
        <span class="export-label">Download</span>
        <button type="button" class="btn small" data-export="png">PNG</button>
        <button type="button" class="btn small" data-export="svg">SVG</button>
        <button type="button" class="btn small" data-export="chart-csv">Chart data (CSV)</button>
        <button type="button" class="btn small" data-export="rows-csv">Loaded rows (CSV)</button>
      </div>
      <details class="table-view" id="table-view"><summary>View as table</summary><div id="table"></div></details>
    </section>
    <section class="related" id="related" aria-labelledby="rel-h" hidden></section>
    <section class="research" aria-labelledby="research-h">
      <h2 id="research-h" class="section-h">For researchers</h2>
      <div class="research-grid">
        <div class="r-card"><h3>Provenance</h3><dl class="prov" id="prov"></dl></div>
        <div class="r-card"><h3>Cite this</h3><p class="cite" id="cite"></p>
          <button type="button" class="btn small" id="copy-cite">Copy citation</button></div>
        <div class="r-card"><h3>Use the API</h3>
          <p class="r-note">First 100 rows from the official endpoint. No key needed for light use; rate limits apply.</p>
          <pre class="code" tabindex="0" aria-label="API URL"><code id="api-url"></code></pre>
          <details><summary>curl</summary><pre class="code" tabindex="0"><code id="api-curl"></code></pre></details>
          <details><summary>Python</summary><pre class="code" tabindex="0"><code id="api-py"></code></pre></details>
          <button type="button" class="btn small" id="copy-api">Copy URL</button></div>
      </div>
    </section>`;
  renderResearch(r.id);
  renderRelated(r.id);
  $("#again")?.addEventListener("click", (e) => surprise(e.currentTarget));
  const copy = async (btn, text, done) => {
    try { await navigator.clipboard.writeText(text); btn.textContent = done; }
    catch { prompt("Copy this", text); }
  };
  $("#copy-cite").onclick = (e) => copy(e.currentTarget, $("#cite").textContent, "Citation copied");
  $("#copy-api").onclick = (e) => copy(e.currentTarget, $("#api-url").textContent, "URL copied");
  $("#ds-title").focus({ preventScroll: true });
  $("#share").onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); $("#share").textContent = "Link copied"; }
    catch { prompt("Copy this link", location.href); }
    setTimeout(() => { const b = $("#share"); if (b) b.textContent = "Copy link"; }, 2000);
  };

  // Rows first: a person is waiting for the chart. The first page is drawn as soon as it arrives
  // (big tables), then the chart is redrawn once all pages are in.
  const rowsP = loadRows(r.id, {
    signal: ctl.signal,
    onPartial: (part) => { if (!ctl.signal.aborted) showRows(r, part, { partial: true }); },
    onProgress: ({ loaded, total }) => {
      const want = Math.min(total, CONFIG.maxRows);
      const s = $("#chart-state");
      if (s && !s.hidden && loaded < want) s.innerHTML = `<span class="spinner" aria-hidden="true"></span> Loading rows · ${loaded.toLocaleString()} of ${want.toLocaleString()}`;
      const more = $("#loading-more");
      if (more) more.textContent = loaded < want ? `Loading more rows · ${loaded.toLocaleString()} of ${want.toLocaleString()}…` : "";
    },
  });

  // Full metadata (size, deprecation, coverage; title for deep links outside the loaded
  // catalogue): one low-priority request, started once the rows have settled so it never takes a
  // rate-limit slot the row pages need. Runs even if the rows fail, so provenance still shows.
  rowsP.catch(() => {}).then(() => (ctl.signal.aborted ? null : loadDatasetMeta(r.id, { signal: ctl.signal, low: true }))).then((m) => {
    if (!m || ctl.signal.aborted || !$("#ds-title")) return;
    state.metaById.set(r.id, m);
    renderResearch(r.id, lastRows.id === r.id ? lastRows.data : undefined);
    if (m.deprecated && !$("#dep-note")) $(".ds-head .ds-meta").insertAdjacentHTML("afterend", `<p class="dep-note" id="dep-note" role="note">data.gov.sg marks this dataset as <strong>deprecated</strong>. Check its official page for a newer version.</p>`);
    if ($("#ds-title").dataset.filled) return;
    $("#ds-title").textContent = m.name; $("#ds-title").dataset.filled = "1";
    $(".eyebrow").textContent = m.agency; document.title = `${m.name} · SGraphs`;
  }).catch(() => {});

  let data;
  try {
    data = await rowsP;
  } catch (e) {
    if (e.name === "AbortError") return;
    $("#chart-state").hidden = false;
    $("#chart-state").innerHTML = `<span class="err">${esc(e.message)}</span> <button class="btn" type="button" id="retry-rows">Retry</button>`;
    $("#retry-rows").onclick = () => renderDataset(parseHash());
    return;
  }
  if (ctl.signal.aborted) return;
  syncTitle();
  showRows(r, data, { partial: false });
}

/** Reshape and draw a set of rows; called with the first page (partial) and again with all rows. */
function showRows(r, data, { partial }) {
  renderResearch(r.id, partial ? undefined : data);
  if (!partial && $("#loading-more")) $("#loading-more").remove();
  // Reshape wide (period-as-column) tables into long form.
  let records = data.records, fields = data.fields;
  const wide = detectWide(fields);
  if (wide) { records = wideToLong(records, wide); fields = ["period", "series", "value"]; }

  if (!records.length) return partial ? undefined : cantChart(r.id, "This dataset has no rows.");
  const auto = inferSpec(records, fields);
  // Record tables (one row per thing, no measure; or a "measure" that is only coordinates or a
  // postal code): chart what can be counted from the rows instead of giving up.
  if (!wide && (!auto || NOT_A_MEASURE.test(auto.y))) {
    const plan = recordPlan(data.records, data.fields);
    if (plan) return showRecords(r, data, plan, { partial });
  }
  if (!auto) return partial ? undefined : cantChart(r.id, "We can’t chart this dataset: it has no numeric column to plot.", fields, records);
  const prof = profileColumns(records, fields);
  drawFor(r, records, fields, prof, auto, data, wide);
  if (partial && !$("#loading-more")) $("#note").insertAdjacentHTML("beforebegin", `<p class="loading-more" id="loading-more" role="status"><span class="spinner" aria-hidden="true"></span> Loading more rows…</p>`);
}

const NOT_A_MEASURE = /(^|_)(lat|latitude|lon|lng|long|longitude|postal\w*|post_?code|zip|x_?coord\w*|y_?coord\w*)$/i;
// "Count all" for record tables between CONFIG.maxRows and this many rows (≤ 20 requests).
const COUNT_ALL_MAX = 50000;
let recAll = null; // { id, ctl, loaded, total } while counting all rows
function showRecords(r, data, plan, { partial }) {
  const draw = () => {
    if (!$("#chart")) return;
    chartCleanup?.();
    chartCleanup = renderRecords({ controls: $("#controls"), chart: $("#chart"), note: $("#note"), table: $("#table"), state: $("#chart-state") }, {
      records: data.records, fields: data.fields, data, plan, params: parseHash().params,
      setParam: (k, v) => { const q = parseHash().params; v ? q.set(k, v) : q.delete(k); setParams(q); draw(); },
      onExport: ({ heads, rows, title }) => wireExport(r.id, { heads, rawRows: rows, records: data.records, fields: data.fields, yLabel: title }),
      loadAll: !partial && data.truncated && data.total <= COUNT_ALL_MAX && !recAll ? () => countAll(r, data) : null,
      loadingAll: recAll?.id === r.id ? { loaded: recAll.loaded, total: recAll.total } : null,
      cancelAll: () => { recAll?.ctl.abort(); recAll = null; draw(); },
    });
  };
  draw();
}
async function countAll(r, data) {
  const ctl = new AbortController();
  routeCtl?.signal.addEventListener("abort", () => ctl.abort());
  recAll = { id: r.id, ctl, loaded: data.records.length, total: data.total };
  const plan0 = recordPlan(data.records, data.fields);
  showRecords(r, data, plan0, { partial: true });
  try {
    const all = await loadRows(r.id, { signal: ctl.signal, max: COUNT_ALL_MAX, onProgress: ({ loaded }) => {
      if (!recAll || recAll.ctl !== ctl) return;
      recAll.loaded = loaded;
      const s = document.querySelector(".rec-loading");
      if (s) s.firstChild.nextSibling.textContent = ` Counting all records · ${loaded.toLocaleString("en-SG")} of ${data.total.toLocaleString("en-SG")}… `;
    } });
    if (recAll?.ctl !== ctl) return;
    recAll = null;
    renderResearch(r.id, all);
    showRecords(r, all, recordPlan(all.records, all.fields) || plan0, { partial: false });
  } catch (e) {
    if (recAll?.ctl === ctl) recAll = null;
    if (e.name === "AbortError") return;
    showRecords(r, data, plan0, { partial: false });
    $("#note")?.insertAdjacentHTML("beforeend", ` <span class="err">Couldn’t load every record (${esc(e.message)}).</span>`);
  }
}

/** Clear "can't chart" state with a way out, plus a sample of the rows when there are any. */
function cantChart(id, reason, fields = [], records = []) {
  const st = $("#chart-state");
  st.hidden = false;
  st.classList.add("cant");
  st.innerHTML = `<div><strong>${esc(reason)}</strong><br>Open it on data.gov.sg to browse or download the full table.</div>
    <a class="btn primary" href="${esc(CONFIG.datasetPage(id))}" target="_blank" rel="noopener">Open on data.gov.sg <span aria-hidden="true">↗</span><span class="sr-only">(opens in a new tab)</span></a>`;
  $("#controls").innerHTML = "";
  if (records.length) renderTable(fields, records.slice(0, 50), humanize);
  else $("#table-view").hidden = true;
}

function drawFor(r, records, fields, prof, auto, data, wide) {
  const p = parseHash().params;
  const numericCols = prof.filter((c) => c.numericRatio >= 0.8 && c.unique > 1).map((c) => c.id);
  const timeCols = prof.filter((c) => c.periodRatio >= 0.9).map((c) => c.id);
  const catCols = prof.filter((c) => c.numericRatio < 0.5 && c.unique >= 2).map((c) => c.id);
  const spec = { ...(auto || { x: fields[0], y: numericCols[0], series: "", xKind: "category", type: "bar", agg: "sum" }) };
  if (p.get("y") && numericCols.includes(p.get("y"))) spec.y = p.get("y");
  if (p.get("x") && fields.includes(p.get("x"))) { spec.x = p.get("x"); spec.xKind = timeCols.includes(spec.x) ? "time" : "category"; }
  if (p.has("s")) spec.series = fields.includes(p.get("s")) && spec.xKind === "time" ? p.get("s") : "";
  if (["sum", "mean", "count"].includes(p.get("agg"))) spec.agg = p.get("agg");
  spec.type = spec.xKind === "category" ? "bar" : (["line", "bar"].includes(p.get("type")) ? p.get("type") : "line");
  // Compare: overlay a second numeric column (time charts only). Different columns may have
  // different units, so comparing always indexes both to 100: one axis, never two.
  const cmp = spec.xKind === "time" && numericCols.includes(p.get("cmp")) && p.get("cmp") !== spec.y ? p.get("cmp") : "";
  const idx = spec.xKind === "time" && (Boolean(cmp) || p.get("idx") === "1");
  if (cmp) spec.series = "";
  // Measure columns (tables that stack several measures): one value each, switchable, in the URL.
  spec.filters = (spec.filters || []).map((f, i) => {
    const v = p.get(`m${i}`);
    return { ...f, value: v != null && f.values.includes(v) ? v : f.value };
  });
  const filterCols = new Set(spec.filters.map((f) => f.col));
  if (filterCols.has(spec.series)) spec.series = "";

  const label = (id) => (wide && id === "series" ? humanize(wide.labelField) : humanize(id));
  const opt = (id, cur) => `<option value="${esc(id)}"${id === cur ? " selected" : ""}>${esc(label(id))}</option>`;
  $("#controls").innerHTML = !numericCols.length ? "" : `
    ${spec.filters.map((f, i) => `<div class="field wide-field"><label for="c-m${i}">${esc(label(f.col) === "Level 1" || /^level_\d+$/i.test(f.col) ? "Measure" : label(f.col))}</label><select id="c-m${i}">${f.values.map((v) => `<option value="${esc(v)}"${v === f.value ? " selected" : ""}>${esc(v)}</option>`).join("")}</select></div>`).join("")}
    <div class="field"><label for="c-y">Value</label><select id="c-y">${numericCols.map((c) => opt(c, spec.y)).join("")}</select></div>
    <div class="field"><label for="c-x">Across</label><select id="c-x">${[...timeCols, ...catCols].filter((c, i, a) => a.indexOf(c) === i && c !== spec.y).map((c) => opt(c, spec.x)).join("")}</select></div>
    ${spec.xKind === "time" ? `<div class="field"><label for="c-s">Split by</label><select id="c-s"${cmp ? " disabled" : ""}><option value="">None</option>${catCols.filter((c) => c !== spec.x && !filterCols.has(c)).map((c) => opt(c, spec.series)).join("")}</select></div>` : ""}
    <div class="field"><label for="c-agg">Combine rows</label><select id="c-agg">${[["sum", "Sum"], ["mean", "Average"], ["count", "Count rows"]].map(([v, t]) => `<option value="${v}"${v === spec.agg ? " selected" : ""}>${t}</option>`).join("")}</select></div>
    ${spec.xKind === "time" && numericCols.length > 1 ? `<div class="field"><label for="c-cmp">Compare with</label><select id="c-cmp"><option value="">None</option>${numericCols.filter((c) => c !== spec.y).map((c) => opt(c, cmp)).join("")}</select></div>` : ""}
    ${spec.xKind === "time" ? `<div class="field check"><label><input type="checkbox" id="c-idx"${idx ? " checked" : ""}${cmp ? " disabled" : ""}> Index (first = 100)</label></div>` : ""}
    ${spec.xKind === "time" ? `<div class="field seg" role="radiogroup" aria-label="Chart type">${["line", "bar"].map((t) => `<label><input type="radio" name="c-type" value="${t}"${spec.type === t ? " checked" : ""}><span>${t === "line" ? "Line" : "Columns"}</span></label>`).join("")}</div>` : ""}`;
  const update = (k, v) => { const q = parseHash().params; v ? q.set(k, v) : q.delete(k); setParams(q); drawFor(r, records, fields, prof, auto, data, wide); };
  $("#c-y")?.addEventListener("change", (e) => update("y", e.target.value));
  $("#c-x")?.addEventListener("change", (e) => { const q = parseHash().params; q.delete("s"); setParams(q); update("x", e.target.value); });
  $("#c-s")?.addEventListener("change", (e) => update("s", e.target.value || ""));
  $("#c-agg")?.addEventListener("change", (e) => update("agg", e.target.value));
  $("#c-cmp")?.addEventListener("change", (e) => update("cmp", e.target.value));
  spec.filters.forEach((f, i) => $(`#c-m${i}`)?.addEventListener("change", (e) => update(`m${i}`, e.target.value)));
  $("#c-idx")?.addEventListener("change", (e) => update("idx", e.target.checked ? "1" : ""));
  document.querySelectorAll("input[name=c-type]").forEach((i) => i.addEventListener("change", (e) => update("type", e.target.value)));
  if (p.has("s") && !spec.series) { /* explicit none */ }

  const state_ = $("#chart-state");
  if (!spec.y) {
    state_.innerHTML = `No numeric columns to chart here. <a href="${esc(CONFIG.datasetPage(r.id))}" target="_blank" rel="noopener">Explore it on data.gov.sg</a>.`;
    renderTable(fields, records.slice(0, 50), label);
    return;
  }
  let built = buildSeries(records, spec);
  if (cmp) {
    const second = buildSeries(records, { ...spec, y: cmp });
    built = { ...built, series: [{ ...built.series[0], name: label(spec.y) }, { ...second.series[0], name: label(cmp) }].filter((x) => x.points), foldedSeries: 0 };
  }
  let indexDropped = 0;
  if (idx) {
    const before = built.series.length;
    built = { ...built, series: built.series.map((x) => { const pts = indexSeries(x.points); return pts && { ...x, points: pts }; }).filter(Boolean) };
    indexDropped = before - built.series.length;
  }
  const pts = built.series.reduce((a, s) => a + s.points.length, 0);
  if (!pts) { state_.textContent = "Nothing to plot with these settings. Try another value or column."; $("#chart").innerHTML = ""; return; }
  state_.innerHTML = "";
  state_.hidden = true;

  const unit = idx ? "" : guessUnit(spec.y);
  const aggNote = spec.agg === "mean" ? " (average)" : spec.agg === "count" ? " (rows)" : "";
  const measure = spec.filters.map((f) => f.value).join(" · ");
  const yLabel = idx ? `Index, first value = 100${cmp ? "" : ` · ${measure || label(spec.y)}${aggNote}`}` : (measure ? `${measure}${aggNote}` : label(spec.y) + aggNote);
  const xLabel = label(spec.x);
  const describe = built.kind === "time"
    ? `${spec.type === "bar" ? "Column" : "Line"} chart of ${yLabel} by ${xLabel}, ${built.series[0].points[0].label} to ${built.series[0].points.at(-1).label}${built.series.length > 1 ? `, ${built.series.length} series split by ${label(spec.series)}` : ""}.`
    : `Bar chart of ${yLabel} by ${xLabel}, ${built.series[0].points.length} categories, largest first.`;
  chartCleanup?.();
  const chartEl = $("#chart");
  chartEl.innerHTML = `<p class="axis-title">${esc(yLabel)}${unit && unit !== "%" && !/\(/.test(spec.y) ? ` · ${esc(unit)}` : ""}</p>`;
  const holder = document.createElement("div");
  holder.className = "plot";
  chartEl.appendChild(holder);
  chartCleanup = renderChart(holder, built, { type: spec.type, unit, describe });

  const notes = [];
  if (data.truncated) notes.push(data.window === "latest"
    ? `Showing the ${data.records.length.toLocaleString()} most recently added of ${data.total.toLocaleString()} rows; download the CSV for the full set.`
    : `Showing the first ${data.records.length.toLocaleString()} of ${data.total.toLocaleString()} rows; download the CSV for the full set.`);
  if (built.foldedSeries > 0) notes.push(`${built.foldedSeries} smaller series hidden; showing the ${built.series.length} largest.`);
  if (built.truncated) notes.push("Showing the 20 largest categories.");
  if (wide) notes.push("This table lists periods as columns; it has been reshaped to chart over time.");
  for (const f of spec.filters) notes.push(`This table stacks ${f.values.length} different measures in one column; showing “${f.value}”. Pick another under ${/^level_\d+$/i.test(f.col) ? "Measure" : label(f.col)}.`);
  if (cmp) notes.push(`Comparing ${label(spec.y)} with ${label(cmp)}: both are indexed so different units share one axis.`);
  if (indexDropped) notes.push(`${indexDropped} series without a positive starting value can't be indexed and are hidden.`);
  $("#note").textContent = notes.join(" ");

  // Accessible table of exactly what's plotted.
  const tRows = built.kind === "time"
    ? [...new Set(built.series.flatMap((s) => s.points.map((q) => q.x)))].sort((a, b) => a - b).map((x) => [formatPeriod(x, built.grain), ...built.series.map((s) => formatNumber(s.points.find((q) => q.x === x)?.y))])
    : built.series[0].points.map((q) => [q.label, formatNumber(q.y)]);
  const heads = [xLabel, ...(built.series.length > 1 ? built.series.map((s) => s.name) : [yLabel])];
  wireExport(r.id, { heads, rawRows: built.kind === "time"
      ? [...new Set(built.series.flatMap((s) => s.points.map((q) => q.x)))].sort((a, b) => a - b).map((x) => [formatPeriod(x, built.grain), ...built.series.map((s) => s.points.find((q) => q.x === x)?.y ?? "")])
      : built.series[0].points.map((q) => [q.label, q.y]),
    records: data.records, fields: data.fields, yLabel });
  $("#table").innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Chart data"><table><caption class="sr-only">${esc(describe)}</caption><thead><tr>${heads.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${tRows.map((row) => `<tr>${row.map((c, i) => (i ? `<td>${esc(c)}</td>` : `<th scope="row">${esc(c)}</th>`)).join("")}</tr>`).join("")}</tbody></table></div>`;
}

let lastRows = {};
/** Provenance, citation and API panels. Safe to call repeatedly as metadata and rows arrive. */
// ---------- exploration hooks ----------
/** Ids "Surprise me" picks from: series the build proved chart, then the longest histories; before the catalogue loads, featured cards. */
function surpriseIds() {
  return state.datasets.length ? surprisePool(annotate(state.datasets), { proven: [...provenIds(), ...readyCards] }).map((d) => d.id)
    : readyCards.size ? [...readyCards] : FEATURED.map((f) => f.id);
}
let surprised = null; // id of the dataset the last surprise landed on (it offers another)
/**
 * Surprise me: a slot-style reel of real dataset titles slides up and settles on the pick
 * (transform only, eased out over MOTION.reelMs), then opens it. Reduced motion, or no titles
 * yet: opens the pick at once.
 */
function surprise(btn) {
  if (btn.dataset.busy) return;
  const ids = surpriseIds().filter((id) => id !== parseHash().id);
  const pick = ids[Math.floor(Math.random() * ids.length)];
  if (!pick) return;
  const go = () => { surprised = pick; location.hash = `#/d/${pick}`; };
  const named = ids.filter((id) => id !== pick).map((id) => state.byId.get(id)?.name).filter(Boolean);
  if (reducedMotion() || named.length < 5 || !state.byId.get(pick) || typeof Element.prototype.animate !== "function") return go();
  btn.dataset.busy = "1";
  const titles = [...Array(MOTION.reelTitles - 1)].map(() => named[Math.floor(Math.random() * named.length)]).concat(state.byId.get(pick).name);
  const reel = document.createElement("span");
  reel.className = "surprise-reel"; reel.setAttribute("aria-hidden", "true");
  reel.innerHTML = `<span class="reel-track">${titles.map((t) => `<span class="reel-item">${esc(t)}</span>`).join("")}</span>`;
  btn.parentElement.appendChild(reel);
  const track = reel.firstChild, rowH = track.firstChild.getBoundingClientRect().height || 20;
  const anim = track.animate([{ transform: "translateY(0)" }, { transform: `translateY(${-(titles.length - 1) * rowH}px)` }], { duration: MOTION.reelMs, easing: "cubic-bezier(0.16, 1, 0.3, 1)", fill: "forwards" });
  anim.finished.then(() => {
    reel.classList.add("landed");
    setTimeout(() => { reel.remove(); delete btn.dataset.busy; go(); }, 380);
  }, () => { reel.remove(); delete btn.dataset.busy; });
}

/** "You might also like" on a dataset page: related datasets, and stories on its topic. */
function renderRelated(id) {
  const box = $("#related");
  if (!box || box.dataset.for === id || !state.datasets.length) return;
  const list = annotated(state.datasets), t = list.find((d) => d.id === id);
  if (!t) return;
  box.dataset.for = id;
  loadSparks().then(() => {
    if (!box.isConnected) return;
    const rel = relatedDatasets(t, list, { proven: new Set(provenIds()) }), st = storiesOnTopic(t.topic);
    if (!rel.length && !st.length) return;
    box.innerHTML = `<h2 id="rel-h" class="section-h">You might also like</h2>
      ${rel.length ? `<ol class="results ex-list related-list">${rel.map(card).join("")}</ol>` : ""}
      ${st.length ? `<p class="rel-stories">Stories on ${esc(topicLabel(t.topic).toLowerCase())}: ${st.map((x) => `<a href="#/story/${esc(x.slug)}">${esc(x.title)}</a>`).join(" · ")} · <a href="#/topic/${esc(t.topic)}">Everything on ${esc(topicLabel(t.topic).toLowerCase())} <span aria-hidden="true">→</span></a></p>` : ""}`;
    box.hidden = false;
    revealOnView([...box.querySelectorAll(".related-list > li")]);
  });
}

function renderResearch(id, data) {
  if (!$("#prov")) return;
  if (data) lastRows = { id, data };
  const m = { id, ...(state.byId.get(id) || state.deprecated?.find((d) => d.id === id) || {}), ...Object.fromEntries(Object.entries(state.metaById.get(id) || {}).filter(([, v]) => v != null && v !== "" && v !== "Unknown agency")) };
  const cov = m.coverageStart || m.coverageEnd ? `${m.coverageStart ? fmtDate(m.coverageStart) : "?"} – ${m.coverageEnd ? fmtDate(m.coverageEnd) : "?"}` : "Not stated";
  const rows = data ? `${data.total.toLocaleString("en-SG")}${data.truncated ? ` (${data.window === "latest" ? "latest" : "first"} ${data.records.length.toLocaleString("en-SG")} loaded here)` : ""}` : "…";
  const item = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  $("#prov").innerHTML = [
    item("Agency", esc(m.agency || "…")),
    item("Last updated", m.updated ? esc(fmtDate(m.updated)) : "…"),
    item("Dataset ID", `<code>${esc(id)}</code>`),
    item("Coverage", esc(cov)),
    item("Rows", esc(rows)),
    ...(m.size ? [item("Size", esc(formatBytes(m.size)))] : []),
    ...(m.deprecated ? [item("Status", "Deprecated on data.gov.sg")] : []),
    item("Official page", `<a href="${esc(CONFIG.datasetPage(id))}" target="_blank" rel="noopener">data.gov.sg <span aria-hidden="true">↗</span><span class="sr-only">(opens in a new tab)</span></a>`),
    item("Licence", `<a href="https://data.gov.sg/open-data-licence" target="_blank" rel="noopener">Singapore Open Data Licence v1.0</a>`),
  ].join("");
  $("#cite").textContent = citeAPA({ id, name: m.name, agency: m.agency, updated: m.updated });
  const api = apiSnippets(id);
  $("#api-url").textContent = api.url;
  $("#api-curl").textContent = api.curl;
  $("#api-py").textContent = api.python;
}

/** Hook up PNG/SVG/CSV downloads for the chart currently drawn. */
function wireExport(id, { heads, rawRows, records, fields }) {
  const box = $("#export");
  if (!box) return;
  box.hidden = false;
  const m = state.byId.get(id) || state.metaById.get(id) || {};
  const base = fileBase(m.name, id);
  const accessed = new Date().toISOString().slice(0, 10);
  const source = `Source: ${m.agency ? m.agency + ", " : ""}data.gov.sg (${id}), accessed ${accessed}. Singapore Open Data Licence v1.0. Chart: SGraphs.`;
  box.onclick = async (e) => {
    const kind = e.target.closest("[data-export]")?.dataset.export;
    if (!kind) return;
    const svgEl = $("#chart svg.chart");
    try {
      if (kind === "chart-csv") download(`${base}-chart.csv`, toCSV(heads, rawRows), "text/csv");
      else if (kind === "rows-csv") download(`${base}-rows.csv`, toCSV(fields, records.map((r) => fields.map((f) => r[f]))), "text/csv");
      else if (svgEl) {
        const title = $("#ds-title").textContent + ($(".axis-title") ? ` · ${$(".axis-title").textContent}` : "");
        const svg = chartToSVG(svgEl, { title, source });
        if (kind === "svg") download(`${base}.svg`, svg, "image/svg+xml");
        else download(`${base}.png`, await svgToPNG(svg), "image/png");
      }
    } catch (err) { $("#note").textContent = `Export failed: ${err.message}`; }
  };
}

function renderTable(fields, rows, label) {
  $("#table").innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Sample rows"><table><thead><tr>${fields.map((f) => `<th scope="col">${esc(label(f))}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${fields.map((f) => `<td>${esc(r[f])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  $("#table-view").open = true;
}

// ---------- global ----------
// Prefetch a dataset when a person rests on or focuses its link: the static pre-baked file for
// featured datasets, otherwise the first rows (only when the rate window is mostly free).
{
  const featuredIds = new Set(FEATURED.map((f) => f.id));
  let timer = null;
  const idOf = (e) => e.target.closest?.('a[href^="#/d/"]')?.getAttribute("href").slice(4).split("?")[0];
  const arm = (e) => {
    const id = idOf(e);
    if (!id) return;
    clearTimeout(timer);
    timer = setTimeout(() => prefetchRows(id, { prebakedOnly: featuredIds.has(id) }), 150);
  };
  document.addEventListener("pointerover", arm);
  document.addEventListener("focusin", arm);
  document.addEventListener("pointerout", (e) => { if (idOf(e)) clearTimeout(timer); });
}
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !/input|select|textarea/i.test(document.activeElement.tagName)) {
    e.preventDefault();
    if (parseHash().name !== "home") location.hash = "#/";
    setTimeout(() => $("#q")?.focus(), 0);
  }
});

render();
initCatalog();

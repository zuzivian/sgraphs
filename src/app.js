import { CONFIG } from "./config.js";
import { loadCatalog, loadMoreCatalog, loadRows, loadDatasetMeta } from "./api.js";
import {
  isChartable, buildIndex, search, inferSpec, buildSeries, detectWide, wideToLong,
  humanize, guessUnit, formatNumber, formatPeriod, profileColumns,
} from "./parse.js";
import { renderChart } from "./chart.js";

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const view = $("#view");

const state = { datasets: [], byId: new Map(), index: [], loading: true, error: null, progress: null, fetchedAt: null };
let routeCtl = null;
let chartCleanup = null;

// ---------- catalogue ----------
const catalogCtl = new AbortController();
function setCatalog(list) {
  state.datasets = list.filter(isChartable);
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
  const m = r.name === "dataset" && state.byId.get(r.id);
  if (!m || !$("#ds-title") || $("#ds-title").dataset.filled) return;
  $("#ds-title").textContent = m.name; $("#ds-title").dataset.filled = "1";
  $(".eyebrow").textContent = m.agency; document.title = `${m.name} · SGraphs`;
}

// ---------- routing ----------
function parseHash() {
  const h = location.hash.replace(/^#/, "") || "/";
  const [path, qs = ""] = h.split("?");
  const params = new URLSearchParams(qs);
  const m = path.match(/^\/d\/([\w-]+)/);
  return m ? { name: "dataset", id: m[1], params } : { name: "home", params };
}
function setParams(params, replace = true) {
  const r = parseHash();
  const base = r.name === "dataset" ? `#/d/${r.id}` : "#/";
  const qs = params.toString();
  const url = base + (qs ? "?" + qs : "");
  if (replace) history.replaceState(null, "", url); else location.hash = url;
}

function render() {
  const r = parseHash();
  if (r.name === "dataset") renderDataset(r);
  else renderHome(r);
}
window.addEventListener("hashchange", render);

// ---------- home ----------
let homeMounted = false;
function renderHome(r) {
  routeCtl?.abort(); chartCleanup?.(); chartCleanup = null;
  const q = r.params.get("q") || "";
  const agency = r.params.get("agency") || "";
  document.title = "SGraphs · Singapore open data, charted";
  if (!homeMounted || !$("#q")) {
    view.innerHTML = `
      <section class="hero">
        <h1>Singapore’s open data, <em>charted</em>.</h1>
        <p class="lede">Search thousands of public datasets and see them as clean, shareable charts.</p>
        <form class="searchbar" role="search" onsubmit="return false">
          <label for="q" class="sr-only">Search datasets and agencies</label>
          <svg aria-hidden="true" viewBox="0 0 24 24" class="icon"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input id="q" type="search" autocomplete="off" spellcheck="false" placeholder="Search datasets or agencies" />
          <kbd aria-hidden="true">/</kbd>
        </form>
        <div class="filters">
          <label for="agency">Agency</label>
          <select id="agency"><option value="">All agencies</option></select>
        </div>
      </section>
      <p class="status" id="status" role="status" aria-live="polite"></p>
      <section aria-labelledby="results-h"><h2 id="results-h" class="section-h"></h2><ol class="results" id="results"></ol></section>`;
    homeMounted = true;
    const input = $("#q");
    let t;
    input.addEventListener("input", () => {
      clearTimeout(t);
      t = setTimeout(() => { const p = parseHash().params; input.value ? p.set("q", input.value) : p.delete("q"); setParams(p); refreshHome(); }, 60);
    });
    $("#agency").addEventListener("change", (e) => {
      const p = parseHash().params; e.target.value ? p.set("agency", e.target.value) : p.delete("agency"); setParams(p); refreshHome();
    });
  }
  $("#q").value = q;
  refreshHome();
  if (!r.params.get("q") && document.activeElement === document.body && matchMedia("(min-width: 700px)").matches) $("#q").focus();
}

function refreshHome() {
  const r = parseHash();
  if (r.name !== "home" || !$("#results")) return;
  const q = r.params.get("q") || "";
  const agency = r.params.get("agency") || "";

  // agency options
  const sel = $("#agency");
  const counts = new Map();
  for (const d of state.datasets) counts.set(d.agency, (counts.get(d.agency) || 0) + 1);
  const agencies = [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  if (sel.options.length !== agencies.length + 1) {
    sel.innerHTML = `<option value="">All agencies (${state.datasets.length})</option>` +
      agencies.map(([a, n]) => `<option value="${esc(a)}">${esc(a)} (${n})</option>`).join("");
  }
  sel.value = agency;

  let pool = state.datasets;
  if (agency) pool = pool.filter((d) => d.agency === agency);
  let list, heading;
  if (q.trim()) {
    list = search(agency ? buildIndex(pool) : state.index, q, 80);
    heading = `${list.length === 80 ? "Top 80" : list.length} result${list.length === 1 ? "" : "s"} for “${esc(q)}”`;
  } else {
    list = pool.slice().sort((a, b) => (b.updated || "").localeCompare(a.updated || "")).slice(0, 30);
    heading = agency ? `Recently updated from ${esc(agency)}` : "Recently updated";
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
    status.textContent = `${state.datasets.length.toLocaleString("en-SG")} chartable datasets from ${counts.size} agencies.`;
  }

  $("#results-h").innerHTML = state.datasets.length || !state.loading ? heading : "";
  const ol = $("#results");
  if (!list.length && !state.loading) {
    ol.innerHTML = `<li class="empty">No datasets match. Try fewer or different words${agency ? ", or clear the agency filter" : ""}.</li>`;
    return;
  }
  ol.innerHTML = list.map((d) => `
    <li><a class="card" href="#/d/${esc(d.id)}">
      <span class="card-title">${highlight(d.name, q)}</span>
      <span class="card-meta"><span class="agency">${highlight(d.agency, q)}</span>${d.updated ? `<span>Updated ${esc(fmtDate(d.updated))}</span>` : ""}</span>
    </a></li>`).join("") || (state.loading ? skeleton(6) : "");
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
      <details class="table-view" id="table-view"><summary>View as table</summary><div id="table"></div></details>
    </section>`;
  $("#ds-title").focus({ preventScroll: true });
  $("#share").onclick = async () => {
    try { await navigator.clipboard.writeText(location.href); $("#share").textContent = "Link copied"; }
    catch { prompt("Copy this link", location.href); }
    setTimeout(() => { const b = $("#share"); if (b) b.textContent = "Copy link"; }, 2000);
  };

  let data;
  try {
    data = await loadRows(r.id, { signal: ctl.signal, onProgress: ({ loaded, total }) => {
      const s = $("#chart-state"); if (s && total > loaded) s.innerHTML = `<span class="spinner" aria-hidden="true"></span> Loading rows · ${loaded.toLocaleString()} of ${Math.min(total, CONFIG.maxRows).toLocaleString()}`;
    } });
  } catch (e) {
    if (e.name === "AbortError") return;
    $("#chart-state").innerHTML = `<span class="err">${esc(e.message)}</span> <button class="btn" type="button" id="retry-rows">Retry</button>`;
    $("#retry-rows").onclick = () => renderDataset(parseHash());
    return;
  }
  if (ctl.signal.aborted) return;
  syncTitle();
  // Deep link to a dataset the loaded catalogue doesn't have: look it up by id (one request).
  if (!state.byId.get(r.id) && !$("#ds-title")?.dataset.filled) {
    loadDatasetMeta(r.id, { signal: ctl.signal }).then((m) => {
      if (!m || ctl.signal.aborted || !$("#ds-title") || $("#ds-title").dataset.filled) return;
      $("#ds-title").textContent = m.name; $("#ds-title").dataset.filled = "1";
      $(".eyebrow").textContent = m.agency; document.title = `${m.name} · SGraphs`;
    }).catch(() => {});
  }

  // Reshape wide (period-as-column) tables into long form.
  let records = data.records, fields = data.fields;
  const wide = detectWide(fields);
  if (wide) { records = wideToLong(records, wide); fields = ["period", "series", "value"]; }

  if (!records.length) return cantChart(r.id, "This dataset has no rows.");
  const auto = inferSpec(records, fields);
  if (!auto) return cantChart(r.id, "We can’t chart this dataset: it has no numeric column to plot.", fields, records);
  const prof = profileColumns(records, fields);
  drawFor(r, records, fields, prof, auto, data, wide);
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

  const label = (id) => (wide && id === "series" ? humanize(wide.labelField) : humanize(id));
  const opt = (id, cur) => `<option value="${esc(id)}"${id === cur ? " selected" : ""}>${esc(label(id))}</option>`;
  $("#controls").innerHTML = !numericCols.length ? "" : `
    <div class="field"><label for="c-y">Value</label><select id="c-y">${numericCols.map((c) => opt(c, spec.y)).join("")}</select></div>
    <div class="field"><label for="c-x">Across</label><select id="c-x">${[...timeCols, ...catCols].filter((c, i, a) => a.indexOf(c) === i && c !== spec.y).map((c) => opt(c, spec.x)).join("")}</select></div>
    ${spec.xKind === "time" ? `<div class="field"><label for="c-s">Split by</label><select id="c-s"><option value="">None</option>${catCols.filter((c) => c !== spec.x).map((c) => opt(c, spec.series)).join("")}</select></div>` : ""}
    <div class="field"><label for="c-agg">Combine rows</label><select id="c-agg">${[["sum", "Sum"], ["mean", "Average"], ["count", "Count rows"]].map(([v, t]) => `<option value="${v}"${v === spec.agg ? " selected" : ""}>${t}</option>`).join("")}</select></div>
    ${spec.xKind === "time" ? `<div class="field seg" role="radiogroup" aria-label="Chart type">${["line", "bar"].map((t) => `<label><input type="radio" name="c-type" value="${t}"${spec.type === t ? " checked" : ""}><span>${t === "line" ? "Line" : "Columns"}</span></label>`).join("")}</div>` : ""}`;
  const update = (k, v) => { const q = parseHash().params; v ? q.set(k, v) : q.delete(k); setParams(q); drawFor(r, records, fields, prof, auto, data, wide); };
  $("#c-y")?.addEventListener("change", (e) => update("y", e.target.value));
  $("#c-x")?.addEventListener("change", (e) => { const q = parseHash().params; q.delete("s"); setParams(q); update("x", e.target.value); });
  $("#c-s")?.addEventListener("change", (e) => update("s", e.target.value || ""));
  $("#c-agg")?.addEventListener("change", (e) => update("agg", e.target.value));
  document.querySelectorAll("input[name=c-type]").forEach((i) => i.addEventListener("change", (e) => update("type", e.target.value)));
  if (p.has("s") && !spec.series) { /* explicit none */ }

  const state_ = $("#chart-state");
  if (!spec.y) {
    state_.innerHTML = `No numeric columns to chart here. <a href="${esc(CONFIG.datasetPage(r.id))}" target="_blank" rel="noopener">Explore it on data.gov.sg</a>.`;
    renderTable(fields, records.slice(0, 50), label);
    return;
  }
  const built = buildSeries(records, spec);
  const pts = built.series.reduce((a, s) => a + s.points.length, 0);
  if (!pts) { state_.textContent = "Nothing to plot with these settings. Try another value or column."; $("#chart").innerHTML = ""; return; }
  state_.innerHTML = "";
  state_.hidden = true;

  const unit = guessUnit(spec.y);
  const yLabel = label(spec.y) + (spec.agg === "mean" ? " (average)" : spec.agg === "count" ? " (rows)" : "");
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
  if (data.truncated) notes.push(`Showing the first ${data.records.length.toLocaleString()} of ${data.total.toLocaleString()} rows; download the CSV for the full set.`);
  if (built.foldedSeries > 0) notes.push(`${built.foldedSeries} smaller series hidden; showing the ${built.series.length} largest.`);
  if (built.truncated) notes.push("Showing the 20 largest categories.");
  if (wide) notes.push("This table lists periods as columns; it has been reshaped to chart over time.");
  $("#note").textContent = notes.join(" ");

  // Accessible table of exactly what's plotted.
  const tRows = built.kind === "time"
    ? [...new Set(built.series.flatMap((s) => s.points.map((q) => q.x)))].sort((a, b) => a - b).map((x) => [formatPeriod(x, built.grain), ...built.series.map((s) => formatNumber(s.points.find((q) => q.x === x)?.y))])
    : built.series[0].points.map((q) => [q.label, formatNumber(q.y)]);
  const heads = [xLabel, ...(built.series.length > 1 ? built.series.map((s) => s.name) : [yLabel])];
  $("#table").innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Chart data"><table><caption class="sr-only">${esc(describe)}</caption><thead><tr>${heads.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${tRows.map((row) => `<tr>${row.map((c, i) => (i ? `<td>${esc(c)}</td>` : `<th scope="row">${esc(c)}</th>`)).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function renderTable(fields, rows, label) {
  $("#table").innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Sample rows"><table><thead><tr>${fields.map((f) => `<th scope="col">${esc(label(f))}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${fields.map((f) => `<td>${esc(r[f])}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
  $("#table-view").open = true;
}

// ---------- global ----------
document.addEventListener("keydown", (e) => {
  if (e.key === "/" && !/input|select|textarea/i.test(document.activeElement.tagName)) {
    e.preventDefault();
    if (parseHash().name !== "home") location.hash = "#/";
    setTimeout(() => $("#q")?.focus(), 0);
  }
});

// theme toggle
const root = document.documentElement;
try { const t = localStorage.getItem("sgraphs:theme"); if (t) root.dataset.theme = t; } catch {}
$("#theme").addEventListener("click", () => {
  const dark = root.dataset.theme ? root.dataset.theme === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  root.dataset.theme = dark ? "light" : "dark";
  try { localStorage.setItem("sgraphs:theme", root.dataset.theme); } catch {}
});

render();
initCatalog();

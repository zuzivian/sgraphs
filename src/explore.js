// Explore (#/explore): browse the whole catalogue by topic, with facets, sorts, a coverage
// timeline and instant search. Everything runs on the catalogue snapshot already in memory.
import { annotate, filterDatasets, facetCounts, squarify, SORTS, FREQUENCIES, TOPICS, OTHER, topicLabel, timelineDomain, isTimeSeries } from "./discover.js";
import { buildIndex, search, niceTicks } from "./parse.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const PAGE = 60, TIMELINE_MAX = 150;
let cache = { src: null, list: [], index: [] };
let sparks = null, sparkLoad = null;

/** Sparklines precomputed by the build (dist/sparks.json); absent => typed placeholders. */
export function loadSparks() {
  sparkLoad ??= fetch("./sparks.json").then((r) => (r.ok ? r.json() : null)).then((j) => { sparks = j?.sparks || {}; return sparks; }).catch(() => (sparks = {}));
  return sparkLoad;
}
export const provenIds = () => Object.keys(sparks || {});

export function annotated(datasets) {
  if (cache.src !== datasets) cache = { src: datasets, list: annotate(datasets), index: null };
  return cache.list;
}

/** Read filters from URL params. */
export function readFilters(params) {
  return {
    q: params.get("q") || "",
    topic: params.get("topic") || "",
    agency: params.get("agency") || "",
    freq: params.get("freq") || "",
    series: params.get("series") === "1",
    deprecated: params.get("deprecated") === "1",
    sort: SORTS[params.get("sort")] ? params.get("sort") : "span",
    view: params.get("view") === "timeline" ? "timeline" : "list",
    n: Math.max(PAGE, Number(params.get("n")) || PAGE),
  };
}
const toParams = (f) => {
  const p = new URLSearchParams();
  if (f.q) p.set("q", f.q);
  if (f.topic) p.set("topic", f.topic);
  if (f.agency) p.set("agency", f.agency);
  if (f.freq) p.set("freq", f.freq);
  if (f.series) p.set("series", "1");
  if (f.deprecated) p.set("deprecated", "1");
  if (f.sort !== "span") p.set("sort", f.sort);
  if (f.view !== "list") p.set("view", f.view);
  if (f.n > PAGE) p.set("n", String(f.n));
  return p;
};

/**
 * Render (or refresh) the explore page into `view`. `all` is every dataset (deprecated included);
 * `status` is a short line about the catalogue (loading / partial / complete).
 */
let latest = null; // the newest renderExplore arguments (a late sparkline load re-renders with these)
export function renderExplore(view, all, params, { status = "", go } = {}) {
  latest = { view, all, status, go };
  const f = readFilters(params);
  // Listeners are attached once, so always merge into the filters in the URL right now.
  const current = () => readFilters(new URLSearchParams(location.hash.split("?")[1] || ""));
  const set = (patch, { replace = true } = {}) => go(toParams({ ...current(), ...patch, n: patch.n ?? PAGE }), replace);
  const list = annotated(all);
  if (!view.querySelector("#explore")) {
    view.innerHTML = `
      <nav class="crumbs"><a href="#/">← SGraphs</a></nav>
      <section id="explore" class="explore">
        <header class="ds-head"><h1 tabindex="-1" id="ex-title">Explore the catalogue</h1>
          <p class="lede" id="ex-lede"></p></header>
        <form class="searchbar" role="search" onsubmit="return false">
          <label for="ex-q" class="sr-only">Search within the selection</label>
          <svg aria-hidden="true" viewBox="0 0 24 24" class="icon"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          <input id="ex-q" type="search" autocomplete="off" spellcheck="false" placeholder="Search titles and agencies" />
        </form>
        <section class="panel topic-panel" aria-labelledby="map-h">
          <div class="map-head"><h2 id="map-h" class="section-h">Topics</h2><nav class="map-crumbs" id="map-crumbs" aria-label="Topic path"></nav></div>
          <p class="note" id="map-note"></p>
          <ul class="treemap" id="treemap" role="list"></ul>
        </section>
        <div class="facets" id="facets">
          <label>Agency <select id="ex-agency"></select></label>
          <label>Frequency <select id="ex-freq"></select></label>
          <label>Sort <select id="ex-sort"></select></label>
          <label class="check"><input type="checkbox" id="ex-series"> Time series only</label>
          <label class="check"><input type="checkbox" id="ex-dep"> Include deprecated</label>
          <span class="seg" role="radiogroup" aria-label="View">
            <label><input type="radio" name="ex-view" value="list"><span>List</span></label>
            <label><input type="radio" name="ex-view" value="timeline"><span>Timeline</span></label>
          </span>
        </div>
        <p class="status" id="ex-status" role="status" aria-live="polite"></p>
        <div id="ex-results"></div>
      </section>`;
    const q = view.querySelector("#ex-q");
    let t;
    q.addEventListener("input", () => { clearTimeout(t); t = setTimeout(() => set({ q: q.value }), 60); });
    view.querySelector("#ex-agency").addEventListener("change", (e) => set({ agency: e.target.value }));
    view.querySelector("#ex-freq").addEventListener("change", (e) => set({ freq: e.target.value }));
    view.querySelector("#ex-sort").addEventListener("change", (e) => set({ sort: e.target.value }));
    view.querySelector("#ex-series").addEventListener("change", (e) => set({ series: e.target.checked }));
    view.querySelector("#ex-dep").addEventListener("change", (e) => set({ deprecated: e.target.checked }));
    view.querySelectorAll("input[name=ex-view]").forEach((r) => r.addEventListener("change", () => set({ view: r.value })));
    document.title = "Explore · SGraphs";
    // Once sparklines arrive, redraw with the newest catalogue and status (not the ones captured
    // at mount: the catalogue may have finished loading in between).
    loadSparks().then(() => { const l = latest; if (l?.view.querySelector("#explore")) renderExplore(l.view, l.all, new URLSearchParams(location.hash.split("?")[1] || ""), { status: l.status, go: l.go }); });
  }
  const $ = (s) => view.querySelector(s);
  if (document.activeElement !== $("#ex-q")) $("#ex-q").value = f.q;

  // Facet pools: each facet's counts ignore that facet's own selection, so options never vanish.
  const base = { deprecated: f.deprecated, series: f.series };
  const matchQ = (pool) => (f.q.trim() ? search(buildIndex(pool), f.q, 100000) : pool);
  const sel = matchQ(filterDatasets(list, { ...base, topic: f.topic, agency: f.agency, freq: f.freq }));

  // Topic map (or agencies within the chosen topic).
  const mapPool = matchQ(filterDatasets(list, { ...base, freq: f.freq, ...(f.topic ? { topic: f.topic } : { agency: f.agency }) }));
  const level = f.topic ? "agency" : "topic";
  const counts = facetCounts(mapPool, level).filter(([v]) => v);
  const top = level === "agency" && counts.length > 14 ? [...counts.slice(0, 13), ["__more", counts.slice(13).reduce((a, [, n]) => a + n, 0)]] : counts;
  const W = Math.max(280, Math.round($("#treemap").clientWidth || view.clientWidth || 900)), H = W < 560 ? 300 : 340;
  const cells = squarify(top.map(([id, value]) => ({ id, value })), 0, 0, W, H);
  const total = mapPool.length;
  $("#treemap").style.height = `${H}px`;
  $("#treemap").innerHTML = cells.map((c) => {
    const more = c.id === "__more";
    const label = more ? `${counts.length - 13} more agencies` : level === "topic" ? topicLabel(c.id) : c.id;
    const active = level === "agency" && f.agency === c.id;
    const small = c.w < (W < 560 ? 110 : 90) || c.h < 44;
    return `<li style="left:${(c.x / W) * 100}%;top:${c.y}px;width:${(c.w / W) * 100}%;height:${c.h}px">
      <button type="button" class="tm-cell${active ? " active" : ""}${small ? " small" : ""}" data-level="${level}" data-id="${esc(c.id)}"${more ? " disabled" : ""}
        aria-label="${esc(label)}: ${c.value.toLocaleString("en-SG")} datasets (${Math.round((c.value / total) * 100)}%)${active ? ", selected" : ""}" title="${esc(label)} · ${c.value.toLocaleString("en-SG")}">
        <span class="tm-label">${esc(label)}</span><span class="tm-n">${c.value.toLocaleString("en-SG")}</span></button></li>`;
  }).join("") || `<li class="empty">No datasets match.</li>`;
  $("#treemap").querySelectorAll("button[data-id]").forEach((b) => b.addEventListener("click", () => {
    if (b.dataset.level === "topic") set({ topic: b.dataset.id, agency: "" }, { replace: false });
    else set({ agency: current().agency === b.dataset.id ? "" : b.dataset.id });
  }));
  $("#map-crumbs").innerHTML = f.topic
    ? `<a href="#/explore${qs({ ...f, topic: "", agency: "" })}">All topics</a> <span aria-hidden="true">›</span> <b>${esc(topicLabel(f.topic))}</b>`
    : "";
  $("#map-note").textContent = level === "topic"
    ? "Box area = number of datasets. Topics are matched from dataset titles and agencies, so a few datasets may sit in a neighbouring topic. Choose a topic to see its agencies."
    : "Box area = number of datasets from each agency in this topic. Choose one to filter.";

  // Facet selects.
  const aPool = matchQ(filterDatasets(list, { ...base, topic: f.topic, freq: f.freq }));
  $("#ex-agency").innerHTML = `<option value="">All agencies</option>` + facetCounts(aPool, "agency").filter(([v]) => v).sort((a, b) => a[0].localeCompare(b[0]))
    .map(([a, n]) => `<option value="${esc(a)}"${a === f.agency ? " selected" : ""}>${esc(a)} (${n})</option>`).join("");
  const fPool = facetCounts(matchQ(filterDatasets(list, { ...base, topic: f.topic, agency: f.agency })), "freq");
  const fc = new Map(fPool);
  $("#ex-freq").innerHTML = `<option value="">Any frequency</option>` + FREQUENCIES.filter((x) => fc.get(x)).map((x) => `<option value="${x}"${x === f.freq ? " selected" : ""}>${x[0].toUpperCase() + x.slice(1)} (${fc.get(x)})</option>`).join("") + (fc.get("") ? `<option value="" disabled>Not stated (${fc.get("")})</option>` : "");
  $("#ex-sort").innerHTML = Object.entries(SORTS).filter(([, s]) => !s.needs || s.needs(list)).map(([k, s]) => `<option value="${k}"${k === f.sort ? " selected" : ""}>${s.label}</option>`).join("");
  $("#ex-series").checked = f.series; $("#ex-dep").checked = f.deprecated;
  view.querySelectorAll("input[name=ex-view]").forEach((r) => { r.checked = r.value === f.view; });

  // Results.
  const sorted = f.q.trim() ? sel : sel.slice().sort(SORTS[f.sort].cmp);
  $("#ex-lede").textContent = `${list.filter((d) => !d.deprecated).length.toLocaleString("en-SG")} datasets, by topic, agency and how far back they go.`;
  const what = [f.topic && topicLabel(f.topic), f.agency, f.freq, f.series && "time series", f.q && `“${f.q}”`].filter(Boolean).join(" · ");
  $("#ex-status").innerHTML = `${sorted.length.toLocaleString("en-SG")} dataset${sorted.length === 1 ? "" : "s"}${what ? ` · ${esc(what)}` : ""}${f.q.trim() ? " · best matches first" : ` · ${esc(SORTS[f.sort].label.toLowerCase())}`}${status ? ` · ${status}` : ""}`;
  const out = $("#ex-results");
  if (!sorted.length) { out.innerHTML = `<p class="empty">No datasets match. Try removing a filter.</p>`; return; }
  if (f.view === "timeline") out.innerHTML = timeline(sorted);
  else {
    const shown = sorted.slice(0, f.n);
    out.innerHTML = `<ol class="results ex-list">${shown.map(card).join("")}</ol>` +
      (sorted.length > shown.length ? `<p class="more-row"><button type="button" class="btn" id="ex-more">Show ${Math.min(PAGE, sorted.length - shown.length)} more</button> <span class="note">${shown.length} of ${sorted.length.toLocaleString("en-SG")}</span></p>` : "");
    out.querySelector("#ex-more")?.addEventListener("click", () => set({ n: current().n + PAGE }));
  }
  wireTimelineTips(out);
}
const qs = (f) => { const s = toParams(f).toString(); return s ? `?${s}` : ""; };

export function sparkSvg(id, d) {
  const s = sparks?.[id];
  if (s?.points?.length > 1) {
    const ys = s.points, lo = Math.min(...ys), hi = Math.max(...ys);
    const pts = ys.map((v, i) => `${((i / (ys.length - 1)) * 116 + 2).toFixed(1)},${(30 - ((v - lo) / (hi - lo || 1)) * 26).toFixed(1)}`).join(" ");
    return `<svg class="spark" viewBox="0 0 120 32" role="img" aria-label="Sparkline of ${esc(s.label || "the main series")}${s.from ? `, ${esc(s.from)} to ${esc(s.to)}` : ""}"><polyline pathLength="1" points="${pts}"/></svg>`;
  }
  // Typed placeholder: honest about what we know without fetching rows.
  const kind = isTimeSeries(d) ? "series" : "table";
  return `<span class="spark-ph ${kind}" aria-hidden="true">${kind === "series"
    ? `<svg viewBox="0 0 120 32"><path d="M2 26 H118 M2 26 V4" /><text x="60" y="20" text-anchor="middle">time series</text></svg>`
    : `<svg viewBox="0 0 120 32"><path d="M2 6 H118 M2 16 H118 M2 26 H118 M40 2 V30 M80 2 V30" /></svg>`}</span>`;
}
export function card(d) {
  const span = d.span ? `${d.span[0]}${d.span[1] !== d.span[0] ? `–${d.span[1]}` : ""}` : "";
  return `<li><a class="card ex-card" href="#/d/${esc(d.id)}">
    ${sparkSvg(d.id, d)}
    <span class="card-title">${esc(d.name)}${d.deprecated ? ` <span class="badge">Deprecated</span>` : ""}</span>
    <span class="card-meta"><span class="agency">${esc(d.agency)}</span>${span ? `<span>${span}${d.years > 1 ? ` · ${d.years} yrs` : ""}</span>` : ""}${d.freq ? `<span>${esc(d.freq)}</span>` : ""}<span class="chip">${esc(topicLabel(d.topic))}</span></span>
  </a></li>`;
}

/** Coverage timeline: one bar per dataset from its first to last year (first TIMELINE_MAX). */
function timeline(list) {
  const withSpan = list.filter((d) => d.span);
  const rows = withSpan.slice(0, TIMELINE_MAX);
  const dom = timelineDomain(rows);
  if (!dom) return `<p class="empty">None of these datasets list a coverage period.</p>`;
  const ticks = niceTicks(dom[0], dom[1], 6).filter((t) => t >= dom[0] && t <= dom[1]);
  const pct = (y) => ((y - dom[0]) / (dom[1] - dom[0])) * 100;
  return `<p class="note">Each bar runs from the first to the last year a dataset covers (from the catalogue's coverage dates). ${withSpan.length > rows.length ? `Showing the first ${rows.length} of ${withSpan.length.toLocaleString("en-SG")}, in the current sort order.` : ""}${list.length > withSpan.length ? ` ${list.length - withSpan.length} without coverage dates are not shown.` : ""}</p>
  <div class="tl">
    <div class="tl-axis" aria-hidden="true">${ticks.map((t) => `<span style="left:${pct(t)}%">${t}</span>`).join("")}</div>
    <div class="tl-grid" aria-hidden="true">${ticks.map((t) => `<i style="left:${pct(t)}%"></i>`).join("")}</div>
    <ol class="tl-rows" aria-label="Coverage timeline">
    ${rows.map((d) => `<li class="tl-row"><a class="tl-name" href="#/d/${esc(d.id)}" title="${esc(d.name)}">${esc(d.name)}</a><span class="tl-track"><a href="#/d/${esc(d.id)}" class="tl-bar" tabindex="-1" style="left:${pct(d.span[0])}%;width:max(4px, ${pct(d.span[1] + 1) - pct(d.span[0])}%)"
        data-tip="${esc(`${d.name} · ${d.agency} · ${d.span[0]}–${d.span[1]}`)}" aria-label="${esc(d.name)}, ${d.span[0]} to ${d.span[1]}"></a></span></li>`).join("")}
    </ol>
  </div>`;
}
function wireTimelineTips(out) {
  const tl = out.querySelector(".tl");
  if (!tl) return;
  let tip = out.querySelector(".tooltip");
  if (!tip) { tip = document.createElement("div"); tip.className = "tooltip"; tip.setAttribute("aria-hidden", "true"); out.appendChild(tip); }
  tl.addEventListener("pointerover", (e) => {
    const b = e.target.closest(".tl-bar"); if (!b) return;
    tip.textContent = b.dataset.tip; tip.style.display = "block";
    const r = b.getBoundingClientRect(), o = out.getBoundingClientRect();
    tip.style.left = `${Math.min(o.width - tip.offsetWidth - 4, Math.max(4, r.left - o.left))}px`; tip.style.top = `${r.top - o.top - tip.offsetHeight - 6}px`;
  });
  tl.addEventListener("pointerout", () => { tip.style.display = "none"; });
}
export { TOPICS, OTHER };

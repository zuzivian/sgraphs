// Visual browse by topic: #/topics (a tile per topic with a mosaic of its sparklines) and
// #/topic/<id> (the topic's stories, then its datasets as a grid of sparkline cards).
// Uses only the catalogue snapshot and sparks.json, both already loaded: no API calls.
import { TOPICS, OTHER, topicLabel } from "./discover.js";
import { loadSparks, sparkSvg, card, annotated } from "./explore.js";
import { STORIES } from "./stories.js";
import { revealOnView } from "./motion.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const n = (v) => Number(v).toLocaleString("en-SG");
const ALL = [...TOPICS, OTHER];

/**
 * Per-topic summary: { id, label, count, withSpark, picks: [up to `k` datasets with a sparkline,
 * longest history first], stories }. Pure given the sparks map; exported for tests.
 */
export function topicSummaries(list, sparks, { k = 4 } = {}) {
  return ALL.map((t) => {
    const ds = list.filter((d) => d.topic === t.id && !d.deprecated);
    const withSpark = ds.filter((d) => sparks?.[d.id]?.points?.length > 1).sort((a, b) => (b.years || 0) - (a.years || 0) || a.name.localeCompare(b.name));
    return { id: t.id, label: t.label, count: ds.length, withSpark: withSpark.length, picks: withSpark.slice(0, k), stories: STORIES.filter((s) => s.topic === t.id) };
  }).filter((t) => t.count > 0);
}

function mosaic(t) {
  const cells = t.picks.map((d) => `<span class="mosaic-cell">${sparkSvg(d.id, d)}</span>`).join("");
  return `<span class="mosaic" aria-hidden="true">${cells || `<span class="mosaic-empty">No sparklines yet</span>`}</span>`;
}

/** Tile grid of topics (used on #/topics and, smaller, on the home page). */
export function topicTiles(summaries, { compact = false } = {}) {
  return `<ul class="topic-tiles${compact ? " compact" : ""}" role="list">${summaries.map((t) => `
    <li><a class="topic-tile" href="#/topic/${t.id}">
      ${mosaic(t)}
      <span class="tile-label">${esc(t.label)}</span>
      <span class="tile-meta">${n(t.count)} ${t.count === 1 ? "dataset" : "datasets"}${t.stories.length ? ` · ${t.stories.length} ${t.stories.length === 1 ? "story" : "stories"}` : ""}</span>
    </a></li>`).join("")}</ul>`;
}

export async function renderTopics(view, datasets, { status = "" } = {}) {
  document.title = "Topics · SGraphs";
  view.innerHTML = `<nav class="crumbs"><a href="#/">← SGraphs</a></nav>
    <header class="ds-head"><h1 id="tp-title" tabindex="-1">Browse by topic</h1>
      <p class="lede">Each tile shows a few of the topic's longest-running series. Open one to see them all.</p></header>
    <p class="status" role="status">${esc(status)}</p><div id="tp-grid"><div class="chart-state" role="status"><span class="spinner" aria-hidden="true"></span> Loading…</div></div>`;
  view.querySelector("#tp-title").focus({ preventScroll: true });
  const sparks = await loadSparks();
  const grid = view.querySelector("#tp-grid");
  if (!grid) return;
  const list = annotated(datasets);
  grid.innerHTML = list.length ? topicTiles(topicSummaries(list, sparks)) : `<p class="note">The catalogue is still loading.</p>`;
  revealOnView([...grid.querySelectorAll(".topic-tile")]);
}

export async function renderTopic(view, id, datasets, { status = "" } = {}) {
  const t = ALL.find((x) => x.id === id);
  if (!t) { view.innerHTML = `<p class="status">No such topic. <a href="#/topics">All topics</a></p>`; return; }
  document.title = `${t.label} · SGraphs`;
  const stories = STORIES.filter((s) => s.topic === id);
  view.innerHTML = `<nav class="crumbs"><a href="#/topics">← All topics</a></nav>
    <header class="ds-head"><p class="eyebrow">Topic</p><h1 id="tp-title" tabindex="-1">${esc(t.label)}</h1><p class="lede" id="tp-lede"></p></header>
    ${stories.length ? `<section aria-labelledby="tp-st"><h2 id="tp-st" class="section-h">Stories</h2><ul class="tp-stories" role="list">${stories.map((s) => `<li><a href="#/story/${s.slug}"><span class="eyebrow">${esc(s.kicker)}</span><span class="story-title">${esc(s.title)}</span><span class="story-teaser">${esc(s.teaser)}</span></a></li>`).join("")}</ul></section>` : ""}
    <section aria-labelledby="tp-ch"><h2 id="tp-ch" class="section-h">At a glance</h2>
      <p class="status" role="status">${esc(status)}</p><ol class="results tp-grid" id="tp-grid"></ol>
      <p class="note" id="tp-more"></p></section>`;
  view.querySelector("#tp-title").focus({ preventScroll: true });
  const sparks = await loadSparks();
  if (!view.querySelector("#tp-grid")) return;
  const list = annotated(datasets).filter((d) => d.topic === id && !d.deprecated);
  const withSpark = list.filter((d) => sparks?.[d.id]?.points?.length > 1).sort((a, b) => (b.years || 0) - (a.years || 0) || a.name.localeCompare(b.name));
  view.querySelector("#tp-lede").textContent = list.length ? `${n(list.length)} datasets; ${n(withSpark.length)} with a sparkline built from their newest rows.` : "The catalogue is still loading.";
  view.querySelector("#tp-grid").innerHTML = withSpark.slice(0, 60).map(card).join("");
  view.querySelector("#tp-more").innerHTML = `<a href="#/explore?topic=${encodeURIComponent(id)}">See all ${n(list.length)} ${esc(topicLabel(id).toLowerCase())} datasets in Explore →</a>`;
}

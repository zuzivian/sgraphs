// Story pages (#/story/<slug>) and the home-page Stories shelf. Story data is static JSON
// pre-built by `npm run build` (dist/stories/<slug>.json): no API calls at runtime.
import { STORIES, storyBySlug } from "./stories.js";
import { mountBubble } from "./bubble.js";
import { citeAPA } from "./research.js";
import { CONFIG } from "./config.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const cache = new Map();

/** Fetch a story's pre-built data; null if the build didn't produce it. */
export async function loadStory(slug, { signal } = {}) {
  if (cache.has(slug)) return cache.get(slug);
  try {
    const res = await fetch(`./stories/${encodeURIComponent(slug)}.json`, { signal });
    const v = res.ok ? await res.json() : null;
    cache.set(slug, v);
    return v;
  } catch (e) { if (e.name === "AbortError") throw e; return null; }
}

/** Home shelf: one card per story with a still of its last period. Hidden if no story data. */
export function renderStoryShelf(root, { signal } = {}) {
  root.innerHTML = `
    <section class="shelf stories-shelf" aria-labelledby="shelf-stories">
      <div class="shelf-head"><h2 id="shelf-stories">Stories</h2><p>Hand-picked datasets, animated</p></div>
      <ul class="story-row" role="list">${STORIES.map((s) => `
        <li class="story-card" data-slug="${s.slug}"><a href="#/story/${s.slug}">
          <span class="eyebrow">${esc(s.kicker)}</span>
          <span class="story-title">${esc(s.title)}</span>
          <span class="story-teaser">${esc(s.teaser)}</span>
          <span class="story-thumb" aria-hidden="true"></span>
          <span class="story-cta">Play the story <span aria-hidden="true">→</span></span>
        </a></li>`).join("")}</ul>
    </section>`;
  for (const li of root.querySelectorAll(".story-card")) {
    loadStory(li.dataset.slug, { signal }).then((d) => {
      if (!d) return li.remove();
      li.querySelector(".story-thumb").appendChild(thumb(d));
    }).catch(() => {});
  }
}

/** Tiny static scatter of the last period, for the shelf card. */
function thumb(d) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 240 90");
  const last = d.periods.length - 1;
  const pts = d.entities.map((e) => e.values[last]).filter(Boolean);
  const all = d.entities.flatMap((e) => e.values.filter(Boolean));
  const [ax, bx] = [Math.min(...all.map((v) => v[0])), Math.max(...all.map((v) => v[0]))];
  const [ay, by] = [Math.min(...all.map((v) => v[1])), Math.max(...all.map((v) => v[1]))];
  svg.setAttribute("viewBox", "0 0 240 104");
  svg.innerHTML = `<text x="4" y="12" class="thumb-label">${esc(d.periods[last])}</text>` +
    pts.map((v) => `<circle cx="${(8 + ((v[0] - ax) / (bx - ax || 1)) * 224).toFixed(1)}" cy="${(98 - ((v[1] - ay) / (by - ay || 1)) * 74).toFixed(1)}" r="4" class="thumb-dot"/>`).join("");
  return svg;
}

/** Render a story page into `view`. Returns a cleanup function. */
export async function renderStory(view, slug, { signal } = {}) {
  const s = storyBySlug(slug);
  if (!s) { view.innerHTML = `<p class="status">No such story. <a href="#/">Back to SGraphs</a></p>`; return () => {}; }
  document.title = `${s.title} · SGraphs`;
  view.innerHTML = `
    <nav class="crumbs"><a href="#/">← SGraphs</a></nav>
    <article class="story">
      <header class="ds-head"><p class="eyebrow">Story · ${esc(s.kicker)}</p><h1 id="story-title" tabindex="-1">${esc(s.title)}</h1>
        <div class="story-narrative" id="story-narrative"></div></header>
      <section class="panel"><div class="chart-wrap" id="story-chart"><div class="chart-state" role="status"><span class="spinner" aria-hidden="true"></span> Loading the story…</div></div>
        <p class="note" id="story-size"></p></section>
      <section class="story-notes" aria-labelledby="notice-h"><h2 id="notice-h" class="section-h">What to notice</h2><ul id="story-notice"></ul>
        <h2 class="section-h">Caveats</h2><ul>${s.caveats.map((c) => `<li>${esc(c)}</li>`).join("")}</ul></section>
      <section class="research" aria-labelledby="src-h"><h2 id="src-h" class="section-h">Sources</h2><ol class="sources" id="story-sources"></ol></section>
    </article>`;
  $("#story-title").focus({ preventScroll: true });
  const d = await loadStory(slug, { signal });
  if (signal?.aborted) return () => {};
  if (!d) {
    $("#story-chart").innerHTML = `<div class="chart-state cant"><div><strong>This story's data isn't in this build yet.</strong><br>It is computed when the site is built from data.gov.sg.</div></div>`;
    return () => {};
  }
  $("#story-narrative").innerHTML = (s.narrative(d.facts) || []).map((p) => `<p>${esc(p)}</p>`).join("");
  $("#story-notice").innerHTML = (s.notice(d.facts) || []).map((p) => `<li>${esc(p)}</li>`).join("");
  if (d.size?.note) $("#story-size").textContent = d.size.note;
  const accessed = new Date();
  $("#story-sources").innerHTML = s.sources.map((src) => `<li><a href="#/d/${esc(src.id)}">${esc(src.name)}</a> · <a href="${esc(CONFIG.datasetPage(src.id))}" target="_blank" rel="noopener">data.gov.sg <span aria-hidden="true">↗</span><span class="sr-only">(opens in a new tab)</span></a>
    <p class="cite">${esc(citeAPA({ id: src.id, name: src.name, agency: src.agency, updated: d.builtAt }, accessed))}</p></li>`).join("");
  $("#story-sources").insertAdjacentHTML("afterend", `<p class="r-note">Data prepared ${esc(d.builtAt ? new Date(d.builtAt).toLocaleDateString("en-SG", { day: "numeric", month: "short", year: "numeric" }) : "at build time")}: ${d.stats.entities} ${esc((s.entityLabel || "item").toLowerCase())}s, ${d.stats.periods} periods.</p>`);
  const chartRoot = $("#story-chart");
  chartRoot.innerHTML = "";
  const chart = mountBubble(chartRoot, d, { id: slug, entityLabel: s.entityLabel, describe: `${s.title}: ${d.x.label} against ${d.y.label}, ${d.periods[0]} to ${d.periods.at(-1)}` });
  return () => chart.destroy();
}
const $ = (s) => document.querySelector(s);

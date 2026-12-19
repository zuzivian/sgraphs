// Story pages (#/story/<slug>) and the home-page Stories shelf. Story data is static JSON
// pre-built by `npm run build` (dist/stories/<slug>.json): no API calls at runtime.
import { STORIES, storyBySlug, storyOfWeek, spotlightFor, momentsFor } from "./stories.js";
import { playPeriods, revealOnView, reducedMotion, easeInOut } from "./motion.js";
import { MOTION } from "./motiontokens.js";
import { createScene, bubbleFrame, groupColour } from "./thumbscene.js";
import { mountBubble, decodeHighlight, encodeHighlight } from "./bubble.js";
import { mountBarRace } from "./barrace.js";
import { mountPyramid } from "./pyramid.js";
import { mountHeatmap } from "./heatmap.js";
import { mountLines } from "./lines.js";
import { citeAPA } from "./research.js";
import { CONFIG } from "./config.js";
import { card, loadSparks } from "./explore.js";
import { topicLabel } from "./discover.js";
import { shareUrl, moreStories } from "./share.js";
import { renderPoke, pokeOrder } from "./poke.js";
import { syncCompareParam } from "./compare.js";
import { asOfText } from "./freshness.js";
import { storyPrompts } from "./prompts.js";
import { soundTracks, schedule, legendText, playSchedule } from "./sonify.js";
import { scrollCue } from "./scrollcue.js";
import { guessSeries, mountGuess, markGuessed, guessMode, setGuessMode } from "./guess.js";
import { renderThread, markCards, markExplored } from "./explored.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const cache = new Map();

/** Fetch a story's pre-built data; null if the build didn't produce it. */
export function loadStory(slug, { signal } = {}) {
  // Cache the promise, not the result, so callers racing for the same story share one request.
  if (cache.has(slug)) return cache.get(slug);
  const p = fetch(`./stories/${encodeURIComponent(slug)}.json`, { signal })
    .then((res) => (res.ok ? res.json() : null))
    .catch((e) => { cache.delete(slug); if (e.name === "AbortError") throw e; return null; });
  cache.set(slug, p);
  return p;
}

/**
 * Home shelf: Story of the week (rotates by ISO week, opens at its most dramatic period), then one
 * card per story with a still of its last period. Uses the same story JSON the cards load anyway,
 * so the weekly slot adds no requests. Cards whose data is missing are removed.
 */
export function renderStoryShelf(root, { signal, now = new Date() } = {}) {
  root.innerHTML = `
    <section class="shelf stories-shelf" aria-labelledby="shelf-stories">
      <div class="story-week" id="story-week" hidden></div>
      <div class="shelf-head"><h2 id="shelf-stories">Stories</h2><p>Hand-picked datasets, animated · <a href="#/year" class="tm-link">Time machine: every story in one year <span aria-hidden="true">→</span></a></p></div>
      <p class="thread" id="thread-home" hidden></p>
      <ul class="story-row" role="list">${storyCards(STORIES)}</ul>
    </section>`;
  fillStoryCards(root, { signal });
  renderThread(root.querySelector("#thread-home"));
  markCards(root);
  // Story of the week: try the rotation in order until a story's data loads and has a spotlight
  // (usually the first one), so the slot costs one request and never opens a missing story.
  (async () => {
    const order = [];
    for (let k = 0; k < STORIES.length; k++) { const w = storyOfWeek(now, STORIES, (x) => !order.includes(x)); if (!w) break; order.push(w.story); }
    for (const st of order) {
      let d = null;
      try { d = await loadStory(st.slug, { signal }); } catch { return; }
      if (signal?.aborted) return;
      if (!d || !spotlightFor(st, d)) continue;
      const wk = storyOfWeek(now, STORIES, (x) => x === st);
      // Poke the chart: the week's story as the big live chart; Shuffle walks the rotation.
      renderPoke(root.querySelector("#story-week"), { order: pokeOrder(st), week: wk.week, first: d, load: (slug) => loadStory(slug, { signal }), signal });
      return;
    }
  })();
}
/** Story cards (home shelf, "Keep exploring"): title, teaser and a thumbnail slot. */
const storyCards = (list) => list.map((s) => `
        <li class="story-card" data-slug="${s.slug}"><a href="#/story/${s.slug}">
          <span class="eyebrow">${esc(s.kicker)}</span>
          <span class="story-title">${esc(s.title)}</span>
          <span class="story-teaser">${esc(s.teaser)}</span>
          <span class="story-thumb" aria-hidden="true"></span>
          <span class="story-cta">Play the story <span aria-hidden="true">→</span></span>
        </a></li>`).join("");
/**
 * Thumbnails load as their cards come near the viewport (each is one static JSON file), so a page
 * doesn't fetch every story up front, then play in miniature. Cards whose data isn't in the build
 * are removed.
 */
function fillStoryCards(root, { signal } = {}) {
  const fill = (li) => loadStory(li.dataset.slug, { signal }).then((d) => {
    if (signal?.aborted || !li.isConnected) return;
    if (!d) return li.remove();
    const box = li.querySelector(".story-thumb");
    if (box.firstChild) return;
    // Each card plays its story in miniature while on screen: calm eased steps through about a
    // year at a time (every real period passes on the way), a rest, then a fade back to the start.
    const N = d.periods.length, svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    box.appendChild(svg);
    const scene = createScene(d, svg);
    const player = playPeriods(box, scene.draw, { from: 0, to: N - 1 });
    scrubbable(box, player, 0, N - 1);
    signal?.addEventListener("abort", () => player.stop());
  }).catch(() => {});
  const cards = [...root.querySelectorAll(".story-card")];
  revealOnView(cards);
  if (typeof IntersectionObserver === "function") {
    const io = new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); fill(e.target); } }, { rootMargin: "150px 0px" });
    cards.forEach((li) => io.observe(li));
    signal?.addEventListener("abort", () => io.disconnect());
  } else cards.forEach(fill);
}
/** Pointer scrubbing over a thumbnail: horizontal position picks the period; leaving resumes. */
function scrubbable(el, player, from, to, { onEnd } = {}) {
  el.addEventListener("pointermove", (e) => {
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    player.scrubTo(from + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (to - from));
  });
  el.addEventListener("pointerleave", () => { if (player.f >= to) onEnd?.(); player.resume(); });
}
/**
 * Small static picture of a story at one period (default: its last). Also redraws an existing
 * svg in place (opts.svg) for the home-page animations, where `at` may be fractional: bubbles
 * glide between periods, other kinds step. opts.window = [from, to] fixes a bubble chart's frame
 * over those periods (so an animation doesn't rescale every frame); opts.labels = false hides
 * the bubble names while moving.
 */
export function thumb(d, at = d.periods.length - 1, { big = false, svg: reuse = null, window: win = null, labels: showLabels = true } = {}) {
  const NS = "http://www.w3.org/2000/svg";
  const svg = reuse || document.createElementNS(NS, "svg");
  svg.setAttribute("viewBox", "0 0 240 104");
  const atF = Math.max(0, Math.min(d.periods.length - 1, at)), last = Math.round(atF);
  const label = `<text x="4" y="12" class="thumb-label">${esc(d.periods[last])}</text>`;
  const f1 = (v) => v.toFixed(1);
  if (d.kind === "barrace") {
    const valsOf = (e) => e.values ?? e.v?.[d.views?.[0]?.id] ?? [];
    const rows = d.entities.map((e) => [e, valsOf(e)[last]]).filter(([, v]) => v != null).sort((a, b) => b[1] - a[1]).slice(0, big ? 8 : 6);
    const max = rows[0]?.[1] || 1;
    if (big) {
      // Story of the week: names and values on the bars, so the big card reads on its own.
      svg.setAttribute("viewBox", "0 0 240 124");
      const short = (t) => (t.length > 18 ? `${t.slice(0, 17)}…` : t);
      const fmtv = (v) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e4 ? `${Math.round(v / 1e3)}K` : (Math.round(v * 10) / 10).toLocaleString("en-SG"));
      svg.innerHTML = label + rows.map(([e, v], i) => { const y = 16 + i * 13, w = Math.max(1, (Math.max(0, v) / max) * 120), c = groupColour(d, e.group); return `<text x="72" y="${y + 6.5}" text-anchor="end" class="thumb-name">${esc(short(e.short || e.label))}</text><rect x="76" y="${y}" width="${f1(w)}" height="9" rx="2" class="thumb-dot"${c ? ` style="fill:${c}"` : ""}/><text x="${f1(80 + w)}" y="${y + 6.5}" class="thumb-name val">${fmtv(v)}</text>`; }).join("");
      return svg;
    }
    svg.innerHTML = label + rows.map(([, v], i) => `<rect x="8" y="${20 + i * 13}" width="${f1((v / max) * 224)}" height="9" rx="2" class="thumb-dot"/>`).join("");
  } else if (d.kind === "pyramid") {
    const r = d.values[last], B = d.bands.length, max = Math.max(...r.M, ...r.F), h = 84 / B;
    svg.innerHTML = label + r.M.map((m, k) => { const y = 100 - (k + 1) * h; return `<rect x="${f1(120 - (m / max) * 100)}" y="${f1(y)}" width="${f1((m / max) * 100)}" height="${f1(h - 1)}" class="thumb-dot"/><rect x="120" y="${f1(y)}" width="${f1((r.F[k] / max) * 100)}" height="${f1(h - 1)}" class="thumb-dot alt"/>`; }).join("");
  } else if (d.kind === "lines") {
    const pn = d.panels[0], vals = pn.series.flatMap((x) => x.values).filter((v) => v != null), lo = Math.min(...vals), hi = Math.max(...vals), n = d.periods.length;
    svg.innerHTML = label + pn.series.map((x, j) => `<polyline fill="none" stroke-width="1.6" style="stroke:var(--series-${(j % 8) + 1})" points="${x.values.map((v, i) => (v == null || i > last ? "" : `${f1(8 + (i / (n - 1)) * 224)},${f1(98 - ((v - lo) / (hi - lo || 1)) * 78)}`)).filter(Boolean).join(" ")}"/>`).join("");
  } else if (d.kind === "heatmap") {
    const p = d.panels[0], n = p.values.length, w = 224 / 12, h = Math.min(4, 84 / n);
    const m = Math.max(0.5, ...p.values.flat().filter((v) => v != null).map(Math.abs));
    svg.innerHTML = label + p.values.map((row, i) => row.map((v, k) => (v == null || i > last ? "" : `<rect x="${f1(8 + k * w)}" y="${f1(18 + i * h)}" width="${f1(w - 1)}" height="${f1(h)}" fill="${v >= 0 ? `rgb(178 24 43 / ${Math.min(1, v / m).toFixed(2)})` : `rgb(33 102 172 / ${Math.min(1, -v / m).toFixed(2)})`}"/>`)).join("")).join("");
  } else {
    // Geometry shared with the animated scenes (thumbscene.bubbleFrame): big pictures scale to
    // this period's spread (or opts.window's), small cards keep one frame for every period.
    if (big) svg.setAttribute("viewBox", "0 0 240 124");
    const { order } = bubbleFrame(d, atF, { big, win });
    const dot = (o, top) => { const c = big ? groupColour(d, o.e.group) : null; return `<circle cx="${f1(o.x)}" cy="${f1(o.y)}" r="${f1(o.r)}" class="thumb-dot${top ? " labelled" : ""}"${c ? ` style="fill:${c}"` : ""}><title>${esc(o.e.label)}</title></circle>`; };
    if (!big) { svg.innerHTML = label + order.map((o) => dot(o)).join(""); return svg; }
    // Labels: the 3 largest bubbles and the most extreme on each axis (up to 5). Each label is
    // anchored to its own bubble, pushed away from the cluster's centre; it may not cover any
    // other bubble or label (else it is skipped), and gets a hairline leader if set apart.
    const pick = order.slice(0, 3);
    for (const f of [(o) => o.x, (o) => -o.x, (o) => -o.y, (o) => o.y]) { const m = order.slice().sort((p, q) => f(q) - f(p))[0]; if (m && !pick.includes(m) && pick.length < 5) pick.push(m); }
    const cx = order.reduce((a, o) => a + o.x, 0) / order.length, cy = order.reduce((a, o) => a + o.y, 0) / order.length;
    const hitsCircle = (b, self) => order.some((o) => o !== self && o.x + o.r > b.x0 && o.x - o.r < b.x1 && o.y + o.r > b.y0 && o.y - o.r < b.y1);
    const boxes = [], labels = [], labelled = new Set();
    for (const o of showLabels ? pick : []) {
      const name = o.e.label.length > 16 ? `${o.e.label.slice(0, 15)}…` : o.e.label, w = name.length * 3.1, h = 6;
      const away = Math.atan2(o.y - cy, o.x - cx);
      let done = null;
      for (const dist of [o.r + 2, o.r + 8, o.r + 14]) {
        for (const da of [0, 0.5, -0.5, 1, -1, 1.6, -1.6, Math.PI]) {
          const a = away + da, px = o.x + Math.cos(a) * dist, py = o.y + Math.sin(a) * dist;
          const right = Math.cos(a) >= 0;
          const b = { x0: right ? px : px - w, x1: right ? px + w : px, y0: py - h / 2, y1: py + h / 2 };
          if (b.x0 < 2 || b.x1 > 238 || b.y0 < 14 || b.y1 > 112) continue;
          if (hitsCircle(b, o) || boxes.some((q) => b.x0 < q.x1 && b.x1 > q.x0 && b.y0 < q.y1 && b.y1 > q.y0)) continue;
          done = { b, px, py, right, dist, a }; break;
        }
        if (done) break;
      }
      if (!done) continue;
      boxes.push(done.b); labelled.add(o);
      const lead = done.dist > o.r + 3 ? `<line x1="${f1(o.x + Math.cos(done.a) * o.r)}" y1="${f1(o.y + Math.sin(done.a) * o.r)}" x2="${f1(done.px)}" y2="${f1(done.py)}" class="thumb-leader"/>` : "";
      labels.push(`${lead}<text x="${f1(done.px)}" y="${f1(done.py + 2)}" text-anchor="${done.right ? "start" : "end"}" class="thumb-name bubble-name">${esc(name)}</text>`);
    }
    // Labelled bubbles are drawn last, on top; muted axis captions say what x and y are.
    const cap = (a) => `${a.label}${a.scale === "log" ? " (log)" : ""}`;
    const axes = d.x && d.y ? `<text x="236" y="121" text-anchor="end" class="thumb-axis">${esc(cap(d.x))} →</text><text x="4" y="21" class="thumb-axis">↑ ${esc(cap(d.y))}</text>` : "";
    svg.innerHTML = label + axes + order.filter((o) => !labelled.has(o)).map((o) => dot(o)).join("") + [...labelled].map((o) => dot(o, true)).join("") + labels.join("");
  }
  return svg;
}

/** Render a story page into `view`. Returns a cleanup function. */
export async function renderStory(view, slug, { signal } = {}) {
  const s = storyBySlug(slug);
  if (!s) { view.innerHTML = `<p class="status">No such story. <a href="#/">Back to SGraphs</a></p>`; return () => {}; }
  document.title = `${s.title} · SGraphs`;
  view.innerHTML = `
    <nav class="crumbs"><a href="#/">← SGraphs</a></nav>
    <p class="thread" id="thread-story" hidden></p>
    <article class="story">
      <header class="ds-head"><p class="eyebrow">Story · ${esc(s.kicker)}</p><h1 id="story-title" tabindex="-1">${esc(s.title)}</h1>
        <p class="guess-bar" id="guess-bar" hidden><button type="button" class="btn small guess-toggle" id="guess-toggle" aria-pressed="false">Guess first <span aria-hidden="true">?</span></button> <span class="guess-bar-hint">Hide the latest figure and guess it before you read on.</span></p>
        <section class="story-guess" id="story-guess" aria-label="Guess first" hidden></section>
        <div class="story-narrative" id="story-narrative"></div></header>
      <div class="scrolly" id="story-scrolly">
        <section class="panel scrolly-chart"><div class="story-spot" id="story-spot" hidden></div><div class="try-row" id="story-try" role="group" aria-label="Try a comparison" hidden></div><div class="chart-wrap" id="story-chart"><div class="chart-state" role="status"><span class="spinner" aria-hidden="true"></span> Loading the story…</div></div>
          <div class="hear-row" id="story-hear" hidden></div><p class="note" id="story-size"></p><p class="as-of" id="story-asof" hidden></p></section>
      </div>
      <section class="story-notes" aria-labelledby="notice-h"><h2 id="notice-h" class="section-h">What to notice</h2><ul id="story-notice"></ul>
        <h2 class="section-h">Caveats</h2><ul id="story-caveats"></ul></section>
      <section class="related" id="story-data" aria-labelledby="data-h" hidden></section>
      <section class="research" aria-labelledby="src-h"><h2 id="src-h" class="section-h">Sources</h2><ol class="sources" id="story-sources"></ol></section>
      <section class="shelf more-stories" id="more-stories" aria-labelledby="more-h">
        <div class="shelf-head"><h2 id="more-h">Keep exploring</h2><p>More stories, animated</p></div>
        <ul class="story-row" role="list">${storyCards(moreStories(slug))}</ul>
      </section>
    </article>`;
  fillStoryCards($("#more-stories"), { signal });
  $("#story-title").focus({ preventScroll: true });
  const d = await loadStory(slug, { signal });
  if (signal?.aborted) return () => {};
  if (!d) {
    $("#story-chart").innerHTML = `<div class="chart-state cant"><div><strong>This story's data isn't in this build yet.</strong><br>It is computed when the site is built from data.gov.sg.</div></div>`;
    return () => {};
  }
  markExplored(slug);
  renderThread($("#thread-story"), slug);
  markCards($("#more-stories"));
  $("#story-narrative").innerHTML = (s.narrative(d.facts, d) || []).map((p) => `<p>${esc(p)}</p>`).join("");
  $("#story-notice").innerHTML = (s.notice(d.facts, d) || []).map((p) => `<li>${esc(p)}</li>`).join("");
  $("#story-caveats").innerHTML = (typeof s.caveats === "function" ? s.caveats(d.facts, d) : s.caveats).map((c) => `<li>${esc(c)}</li>`).join("");
  if (d.size?.note) $("#story-size").textContent = d.size.note;
  if (d.footnotes?.length) $("#story-size").insertAdjacentHTML("afterend", `<ul class="story-footnotes">${d.footnotes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`);
  const sources = [...s.sources, ...(d.sources || [])].filter((x, i, a) => x?.id && a.findIndex((y) => y.id === x.id) === i);
  // A quiet "Data as of <period> · <source>" under the chart (the build records it in d.asOf).
  const asOf = asOfText(d, d.asOf?.sources?.length ? d.asOf.sources : sources);
  if (asOf) { $("#story-asof").textContent = asOf; $("#story-asof").hidden = false; }
  const accessed = new Date();
  $("#story-sources").innerHTML = sources.map((src) => `<li><a href="#/d/${esc(src.id)}">${esc(src.name)}</a>${src.role ? ` <span class="src-role">(${esc(src.role)})</span>` : ""} · <a href="${esc(CONFIG.datasetPage(src.id))}" target="_blank" rel="noopener">data.gov.sg <span aria-hidden="true">↗</span><span class="sr-only">(opens in a new tab)</span></a>
    <p class="cite">${esc(citeAPA({ id: src.id, name: src.name, agency: src.agency, updated: d.builtAt }, accessed))}</p></li>`).join("");
  $("#story-sources").insertAdjacentHTML("afterend", `<p class="r-note">Data prepared ${esc(d.builtAt ? new Date(d.builtAt).toLocaleDateString("en-SG", { day: "numeric", month: "short", year: "numeric" }) : "at build time")}: ${d.kind === "heatmap" ? "" : `${d.stats.entities} ${esc(s.entityPlural || `${(s.entityLabel || "item").toLowerCase()}s`)}, `}${d.stats.periods} ${d.kind === "heatmap" || d.kind === "pyramid" || /^\d{4}$/.test(d.periods[0]) ? "years" : d.kind === "barrace" || d.kind === "lines" ? "months" : "quarters"}.</p>`);
  // Explore the data behind this: each source as a dataset card (sparkline when the build has one).
  // The story draws them as series, so their cards say so, at the story's own grain.
  const p0 = String(d.periods[0] || ""), freq = /^\d{4}$/.test(p0) ? "annual" : /Q\d/.test(p0) ? "quarterly" : /^[A-Z][a-z]{2} \d{4}$/.test(p0) ? "monthly" : "";
  loadSparks().then(() => {
    const box = $("#story-data");
    if (!box || signal?.aborted || !sources.length) return;
    box.innerHTML = `<h2 id="data-h" class="section-h">Explore the data behind this story</h2>
      <p class="r-note">Open one to chart it your own way, see every column, or download it.</p>
      <ol class="results ex-list related-list">${sources.map((src) => card({ id: src.id, name: src.name, agency: src.agency || "", topic: s.topic, format: "CSV", freq, frequency: freq })).join("")}</ol>
      ${s.topic ? `<p class="rel-stories"><a href="#/topic/${esc(s.topic)}">More on ${esc(topicLabel(s.topic).toLowerCase())} <span aria-hidden="true">→</span></a></p>` : ""}`;
    box.hidden = false;
    revealOnView([...box.querySelectorAll(".related-list > li")]);
  });
  const chartRoot = $("#story-chart");
  chartRoot.innerHTML = "";
  const span = `${d.periods[0]} to ${d.periods.at(-1)}`;
  const mount = { bubble: mountBubble, barrace: mountBarRace, pyramid: mountPyramid, heatmap: mountHeatmap, lines: mountLines }[d.kind] || mountBubble;
  const describe = d.kind === "bubble" || !d.kind ? `${s.title}: ${d.x.label} against ${d.y.label}, ${span}` : `${s.title}, ${span}`;
  // Highlights and legend filters live in the URL (?hl=punggol,bishan&group=east) so a view can be shared.
  const params = () => new URLSearchParams(location.hash.split("?")[1] || "");
  const state = decodeHighlight(params(), d);
  // ?at=<period> opens the story paused at that period (Story of the week links here).
  const at = params().get("at"), startAt = at == null ? -1 : d.periods.indexOf(at);
  const onState = (st) => {
    const qs = encodeHighlight(params(), st).toString();
    history.replaceState(null, "", `#/story/${slug}${qs ? `?${qs}` : ""}`);
  };
  // ?a=<period>: compare with that moment (Compare two moments; not on calendar heatmaps).
  const aLabel = params().get("a"), aIdx = aLabel == null ? -1 : d.periods.indexOf(aLabel);
  const compare = d.kind === "heatmap" ? null : {
    at: d.kind === "barrace" ? (aIdx >= 0 ? aLabel : null) : aIdx,
    onChange: (x) => syncCompareParam(typeof x === "number" ? (x >= 0 ? d.periods[x] : null) : x),
  };
  const chart = mount(chartRoot, d, { id: slug, entityLabel: s.entityLabel, describe, state, onState, compare, ...(d.kind === "barrace" ? { onPin: () => {}, pins: (params().get("pin") || "").split(",").filter(Boolean) } : {}), ...(startAt >= 0 || aIdx >= 0 ? { autoplay: false } : {}) });
  if (startAt >= 0) {
    chart.setPeriod(startAt);
    const sp = spotlightFor(s, d), box = $("#story-spot");
    box.innerHTML = `<p>${sp && sp.at === at ? esc(sp.hook) : `Opened at ${esc(at)}.`}</p><button type="button" class="btn" id="play-from-start">Play from ${esc(d.periods[0])} <span aria-hidden="true">▶</span></button>`;
    box.hidden = false;
    $("#play-from-start").addEventListener("click", () => { chart.setPeriod(0, true); chart.play(); });
  }
  const walk = walkthrough($("#story-scrolly"), chart, momentsFor(s, d), d, s);
  tryPrompts($("#story-try"), chart, d, momentsFor(s, d));
  const hear = hearIt($("#story-hear"), chart, d);
  const guess = guessFirst(slug, s, d, chart);
  return () => { hear.destroy(); guess.destroy(); walk.destroy(); chart.destroy(); };
}

/**
 * Guided exploring: computed "Try" prompts above the chart. Each pins its answer (if any), sets
 * Compare's moment A and eases the chart to B (reduced motion: jumps), so the readout under the
 * controls gives the computed change. Buttons, so they work from the keyboard; one swipeable row
 * on phones.
 */
function tryPrompts(row, chart, d, moments) {
  const list = storyPrompts(d, moments);
  if (!row || !list.length || !chart.compare) return;
  row.innerHTML = `<span class="try-label">Try:</span>` + list.map((p) => `<button type="button" class="chip try-chip" data-id="${esc(p.id)}" aria-pressed="false">${esc(p.label)}</button>`).join("");
  row.hidden = false;
  scrollCue(row);
  row.addEventListener("click", (e) => {
    const b = e.target.closest(".try-chip");
    if (!b) return;
    const p = list.find((x) => x.id === b.dataset.id);
    row.querySelectorAll(".try-chip").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    chart.pause?.();
    if (p.pin) (d.kind === "barrace" ? chart.setPinned?.(p.pin) : chart.setHighlight?.(p.pin));
    chart.compare.set(p.a, { focus: false });
    chart.scrubTo(p.to);
  });
}

/**
 * Hear it: plays a series as notes (low values low, high values high), one per period, while the
 * chart steps along. A button, so it works from the keyboard; nothing plays until it's pressed.
 * The line under it says what the lowest and highest notes are, computed from the data.
 */
function hearIt(row, chart, d) {
  const pinned = d.kind === "barrace" ? chart.pinned || [] : chart.highlight?.hl || [];
  const tracks = soundTracks(d, { pinned });
  if (!row || !tracks.length || !(globalThis.AudioContext || globalThis.webkitAudioContext)) return { destroy() {} };
  row.innerHTML = `<button type="button" class="btn small hear-btn" aria-pressed="false"><span aria-hidden="true">♪</span> Hear it</button>
    ${tracks.length > 1 ? `<label class="hear-pick"><span class="sr-only">Series to hear</span><select class="hear-select">${tracks.map((t) => `<option value="${esc(t.id)}">${esc(t.label)}</option>`).join("")}</select></label>` : ""}
    <p class="hear-legend"></p>`;
  row.hidden = false;
  const btn = row.querySelector(".hear-btn"), sel = row.querySelector(".hear-select"), legend = row.querySelector(".hear-legend");
  let player = null;
  const track = () => tracks.find((t) => t.id === sel?.value) || tracks[0];
  const showLegend = () => { legend.textContent = legendText(track(), d.periods); };
  const stop = () => { player?.stop(); };
  const setPlaying = (on) => { btn.setAttribute("aria-pressed", String(on)); btn.innerHTML = on ? `<span aria-hidden="true">■</span> Stop` : `<span aria-hidden="true">♪</span> Hear it`; row.classList.toggle("playing", on); };
  showLegend();
  sel?.addEventListener("change", () => { stop(); showLegend(); });
  btn.addEventListener("click", () => {
    if (player) { stop(); return; }
    chart.pause?.();
    setPlaying(true);
    player = playSchedule(schedule(track().values), {
      onNote: (i) => chart.setPeriod(i),
      onEnd: () => { player = null; setPlaying(false); },
    });
  });
  return { destroy() { stop(); } };
}

/**
 * Guess first (optional; off by default, remembered on this device; ?guess=1 opens it): the story
 * hides its narrative, chart and notes while the reader guesses the latest figure of its headline
 * series, then comes back with the chart at that latest period.
 */
function guessFirst(slug, s, d, chart) {
  const series = guessSeries(s, d), bar = $("#guess-bar"), box = $("#story-guess"), btn = $("#guess-toggle"), article = $(".story");
  if (!series || !bar) return { destroy() {} };
  bar.hidden = false;
  let card = null;
  // Hidden parts are inert too (not focusable, not read out), as display: none made them.
  const hideStory = (on) => { for (const el of article.querySelectorAll(".story-narrative, .scrolly, .story-notes, #story-data")) el.inert = on; };
  const lastIdx = d.periods.indexOf(series.periods.at(-1));
  const set = (on) => {
    btn.setAttribute("aria-pressed", String(on));
    btn.innerHTML = on ? `Guess first: on <span aria-hidden="true">×</span>` : `Guess first <span aria-hidden="true">?</span>`;
    card?.destroy(); card = null;
    box.hidden = !on;
    article.classList.toggle("guessing", on);
    hideStory(on);
    if (!on) return;
    chart.pause?.();
    card = mountGuess(box, series, {
      onDone: ({ revealed }) => {
        if (revealed) markGuessed(slug);
        renderThread($("#thread-story"), slug);
        article.classList.remove("guessing");
        hideStory(false);
        article.classList.add("just-revealed");
        // The story comes back at the period that was guessed.
        // Next frame: the story appearing and the chart redrawing land on separate frames.
        if (lastIdx >= 0) requestAnimationFrame(() => chart.setPeriod(lastIdx));
      },
    });
  };
  btn.addEventListener("click", () => { const on = btn.getAttribute("aria-pressed") !== "true"; setGuessMode(on); set(on); if (on) box.querySelector(".guess-handle")?.focus(); });
  const q = new URLSearchParams(location.hash.split("?")[1] || "");
  if (q.get("guess") === "1" || guessMode()) set(true);
  return { destroy() { card?.destroy(); } };
}

/**
 * Scrollytelling: the story's moments as steps. Wide screens where the chart fits the viewport
 * get a sticky chart with the steps scrolling beside it; elsewhere (phones, tall charts) the steps
 * are a swipeable rail under the chart. Each step that becomes current glides the chart to its
 * period (reduced motion: jumps). The first and last cards set nothing, so autoplay and the
 * reader's own exploring are left alone.
 */
function walkthrough(root, chart, moments, d, story) {
  if (!moments.length) return { destroy() {} };
  const n = moments.length;
  const ol = document.createElement("ol");
  ol.className = "steps";
  ol.setAttribute("aria-label", `Walk-through: ${n} moments`);
  ol.innerHTML = `<li class="step intro"><div class="step-card"><p class="step-k">Walk-through · ${n} moments</p><p>Step through the story and the chart follows: <span class="if-v">scroll down</span><span class="if-r">swipe the cards</span>.</p></div></li>`
    + moments.map((m, k) => `<li class="step" data-i="${k}"><div class="step-card"><p class="step-k"><span class="step-n">${k + 1} of ${n}</span> <strong class="step-at">${esc(m.at)}</strong></p><p>${esc(m.text)}</p>${/\b(1[89]|20)\d\d\b/.test(m.at) ? `<a class="step-year" href="#/year/${m.at.match(/\b(1[89]|20)\d\d\b/)[0]}">Singapore in ${m.at.match(/\b(1[89]|20)\d\d\b/)[0]} <span aria-hidden="true">→</span></a>` : ""}<button type="button" class="btn small step-share" data-share="${k}" aria-label="Share moment ${k + 1}: ${esc(m.at)}">Share <span aria-hidden="true">↗</span></button></div></li>`).join("")
    + `<li class="step end"><div class="step-card"><p class="step-k">Your turn</p><p>Every period is in the chart: press Play, drag the slider, or focus the chart and use the arrow keys.</p><button type="button" class="btn small" data-act="play">Watch it all from ${esc(d.periods[0])} <span aria-hidden="true">▶</span></button></div></li>`;
  const nav = document.createElement("div");
  nav.className = "rail-nav";
  nav.innerHTML = `<button type="button" class="btn small" data-go="-1" aria-label="Previous moment">‹</button><span class="rail-pos" aria-hidden="true"></span><button type="button" class="btn small" data-go="1" aria-label="Next moment">›</button>`;
  const dock = document.createElement("div");
  dock.className = "rail-dock";
  dock.append(ol, nav);
  root.append(dock);
  const steps = [...ol.children], panel = root.querySelector(".scrolly-chart"), chartRoot = root.querySelector(".chart-wrap");
  let mode = "", io = null, active = null, raf = 0, cur = null;
  const index = () => cur ?? chart.index ?? chart.period ?? 0;
  const stopGlide = () => { cancelAnimationFrame(raf); raf = 0; };
  function glideTo(to) {
    stopGlide();
    const from = index();
    if (reducedMotion() || from === to) { cur = to; chart.setPeriod(to); return; }
    const ms = Math.min(MOTION.glideMaxMs, MOTION.glideMs + Math.abs(to - from) * 4); let t0 = 0;
    const step = (ts) => {
      t0 ||= ts;
      const t = Math.min(1, (ts - t0) / ms);
      cur = t < 1 ? from + (to - from) * easeInOut(t) : to;
      chart.setPeriod(cur, false, t < 1);
      raf = t < 1 ? requestAnimationFrame(step) : 0;
    };
    raf = requestAnimationFrame(step);
  }
  // The current moment is in the URL (?step=N, 1-based), so the address bar always shares it.
  const params = () => new URLSearchParams(location.hash.split("?")[1] || "");
  const syncUrl = (li) => {
    // Only while this story is still the page: a link just followed (render pending, e.g. during
    // a view transition) must not be overwritten.
    if (!location.hash.startsWith(`#/story/${story.slug}`)) return;
    const q = params();
    if (li.dataset.i != null) q.set("step", String(Number(li.dataset.i) + 1)); else q.delete("step");
    const qs = q.toString();
    history.replaceState(null, "", `#/story/${story.slug}${qs ? `?${qs}` : ""}`);
  };
  function activate(li, { jump = false } = {}) {
    if (li === active) return;
    active?.classList.remove("active"); active?.removeAttribute("aria-current");
    active = li; li.classList.add("active"); li.setAttribute("aria-current", "step");
    const k = steps.indexOf(li);
    nav.querySelector(".rail-pos").textContent = li.dataset.i != null ? `${Number(li.dataset.i) + 1} / ${n}` : "";
    nav.querySelector('[data-go="-1"]').disabled = k === 0;
    nav.querySelector('[data-go="1"]').disabled = k === steps.length - 1;
    if (!jump || li.dataset.i != null) syncUrl(li);
    if (li.dataset.i == null) return;
    chart.pause?.();
    if (jump) { stopGlide(); cur = moments[Number(li.dataset.i)].index; chart.setPeriod(cur); }
    else glideTo(moments[Number(li.dataset.i)].index);
  }
  // Rail: the current card is the one nearest the rail's centre (several can be in view at once).
  let sraf = 0;
  const onRailScroll = () => {
    if (sraf) return;
    sraf = requestAnimationFrame(() => {
      sraf = 0;
      const mid = ol.scrollLeft + ol.clientWidth / 2;
      activate(steps.reduce((b, li) => (Math.abs(li.offsetLeft + li.offsetWidth / 2 - mid) < Math.abs(b.offsetLeft + b.offsetWidth / 2 - mid) ? li : b)));
    });
  };
  function layout() {
    // Vertical when the chart fits the viewport, or nearly: up to 140 px of its top (the play
    // controls; each step names its period) may sit above the viewport while it sticks.
    // The site header is sticky too, so the chart sticks just below it.
    const head = document.querySelector("header.site")?.getBoundingClientRect().height || 0;
    const h = panel.getBoundingClientRect().height, over = h - (innerHeight - head - 24);
    const next = innerWidth >= 960 && over <= 140 ? "vertical" : "rail";
    panel.style.top = next === "vertical" ? `${Math.round(head + 12 - Math.max(0, over))}px` : "";
    if (next === mode) return;
    mode = next;
    root.classList.toggle("vertical", mode === "vertical");
    root.classList.toggle("rail", mode === "rail");
    io?.disconnect(); io = null;
    ol.removeEventListener("scroll", onRailScroll);
    if (mode === "vertical") {
      // Current step: the one across the middle of the viewport (two can touch the band at once).
      io = new IntersectionObserver(() => {
        const mid = innerHeight / 2;
        const hit = steps.find((li) => { const r = li.getBoundingClientRect(); return r.top <= mid && r.bottom > mid; });
        if (hit) activate(hit);
      }, { rootMargin: "-45% 0px -45% 0px" });
      steps.forEach((li) => io.observe(li));
    } else { ol.addEventListener("scroll", onRailScroll, { passive: true }); ol.scrollLeft = 0; }
  }
  // The reader taking over the chart (pointer or keys) ends any glide; the next step resumes it.
  const takeOver = () => { stopGlide(); cur = null; };
  chartRoot.addEventListener("pointerdown", takeOver);
  chartRoot.addEventListener("keydown", takeOver);
  nav.addEventListener("click", (e) => {
    const b = e.target.closest("[data-go]");
    if (!b) return;
    const li = steps[Math.max(0, Math.min(steps.length - 1, steps.indexOf(active) + Number(b.dataset.go)))];
    activate(li);
    ol.scrollTo({ left: li.offsetLeft - (ol.clientWidth - li.offsetWidth) / 2, behavior: reducedMotion() ? "auto" : "smooth" });
  });
  ol.querySelector('[data-act="play"]').addEventListener("click", () => { takeOver(); chart.setPeriod(0, true); chart.play(); });
  // Share a moment: the system share sheet on touch devices, else copy the link.
  ol.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-share]");
    if (!b) return;
    const k = Number(b.dataset.share), m = moments[k];
    const url = shareUrl({ slug: story.slug, step: k + 1, host: location.hostname, origin: location.origin, path: location.pathname });
    if (navigator.share && matchMedia("(pointer: coarse)").matches) { try { await navigator.share({ title: story.title, text: `${m.at}: ${m.text}`, url }); } catch {} return; }
    try { await navigator.clipboard.writeText(url); b.textContent = "Link copied"; }
    catch { prompt("Copy this link", url); }
    setTimeout(() => { if (b.isConnected) b.innerHTML = `Share <span aria-hidden="true">↗</span>`; }, 2000);
  });
  let rt = 0;
  const onResize = () => { clearTimeout(rt); rt = setTimeout(layout, 150); };
  addEventListener("resize", onResize);
  layout();
  // Opened at a moment (?step=N): go straight there, no glide.
  const at = Number(params().get("step"));
  const start = Number.isInteger(at) && at >= 1 && at <= n ? steps[at] : null;
  if (start) {
    activate(start, { jump: true });
    requestAnimationFrame(() => {
      if (mode === "vertical") window.scrollTo(0, start.getBoundingClientRect().top + scrollY - innerHeight / 2 + start.offsetHeight / 2);
      else {
        const head = document.querySelector("header.site")?.getBoundingClientRect().height || 0;
        // Phones: bring the plot itself (not the controls above it) just under the header, so
        // it shows between the header and the docked moments.
        const plot = panel.querySelector(".bubble-plot, .story-plot") || panel;
        window.scrollTo(0, plot.getBoundingClientRect().top + scrollY - head - 8);
        ol.scrollLeft = start.offsetLeft - (ol.clientWidth - start.offsetWidth) / 2;
      }
    });
  } else activate(steps[0]);
  return { destroy() { stopGlide(); cancelAnimationFrame(sraf); io?.disconnect(); removeEventListener("resize", onResize); clearTimeout(rt); } };
}
const $ = (s) => document.querySelector(s);

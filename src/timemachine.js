// Time machine (#/year/<YYYY>): one year across every story. Each tile shows its story's chart at
// the last period of that year and one fact computed from that period's data, in the story's own
// units. Nothing is interpolated or carried over: a story with no data for the year says so.
// Stories are the static JSON the build made; no API calls.
import { STORIES } from "./stories.js";
import { loadStory } from "./storypage.js";
import { createScene } from "./thumbscene.js";
import { MOTION, easeInOut } from "./motiontokens.js";
import { formatNumber } from "./parse.js";
import { reducedMotion, onMotionChange } from "./motion.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const yearOf = (label) => { const m = String(label).match(/\b(1[89]\d\d|2[01]\d\d)\b/); return m ? Number(m[1]) : null; };

/** Index of the last period in `year`, or -1. Pure. */
export function yearIndex(d, year) {
  for (let i = d.periods.length - 1; i >= 0; i--) if (yearOf(d.periods[i]) === year) return i;
  return -1;
}
/** [first, last] year a story covers. Pure. */
export function yearSpan(d) { return [yearOf(d.periods[0]), yearOf(d.periods.at(-1))]; }

/** A value in a story's unit: "S$…" money, "%" shares, else number + unit. Pure. */
export function fmtUnit(v, unit = "") {
  if (v == null || !Number.isFinite(v)) return "–";
  const u = String(unit || "").trim();
  const n = (x) => formatNumber(x, Math.abs(x) >= 1e6 ? "compact" : "full");
  if (/^S\$/.test(u)) { const rest = u.replace(/^S\$,?\s*/, ""); return `S$${n(v)}${rest && rest !== "nominal" ? ` ${rest}` : ""}`; }
  if (/^%/.test(u)) return `${v.toFixed(1)}%${u.length > 1 ? ` ${u.slice(1).trim()}` : ""}`;
  if (/^(number|people|visitors)$/i.test(u)) return n(v) + (/^number$/i.test(u) ? "" : ` ${u}`);
  if (/^0 = equal/.test(u)) return v.toFixed(3);
  return u ? `${n(v)} ${u}` : n(v);
}
const median = (xs) => { const a = xs.filter((x) => x != null && Number.isFinite(x)).sort((p, q) => p - q); return a.length ? (a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2) : null; };

/**
 * One fact for story data `d` at period index `i`, computed from that period only, in plain
 * neutral words. null if the data can't say. Pure.
 */
export function yearFact(story, d, i) {
  if (i < 0) return null;
  const plural = story.entityPlural || `${(story.entityLabel || "item").toLowerCase()}s`;
  if (!d.kind || d.kind === "bubble") {
    const pts = d.entities.map((e) => e.values[i]).filter(Boolean);
    if (pts.length < 3) return null;
    // "Median 4-room resale price" -> "4-room resale price"; "% of residents" -> "%".
    const name = (ax) => ax.label.replace(/^median\s+/i, "").replace(/^./, (c) => c.toLowerCase());
    const val = (v, ax) => (/^%/.test(ax.unit) ? `${v.toFixed(1)}%` : fmtUnit(v, ax.unit));
    return `Median across ${pts.length} ${plural}: ${name(d.x)}, ${val(median(pts.map((v) => v[0])), d.x)}; ${name(d.y)}, ${val(median(pts.map((v) => v[1])), d.y)}.`;
  }
  if (d.kind === "barrace") {
    const view = Array.isArray(d.views) ? d.views[0] : null;
    const valueOf = view ? (e) => e.v?.[view.id]?.[i] : (e) => e.values?.[i];
    const unit = view ? view.unit : d.value?.unit;
    const label = view ? view.label : d.value?.label;
    const rows = d.entities.map((e) => [e, valueOf(e)]).filter(([, v]) => v != null && Number.isFinite(v)).sort((a, b) => b[1] - a[1]);
    if (!rows.length) return null;
    return `${label}: highest ${rows[0][0].short || rows[0][0].label}, ${fmtUnit(rows[0][1], unit)}${rows[1] ? `; then ${rows[1][0].short || rows[1][0].label}, ${fmtUnit(rows[1][1], unit)}` : ""}.`;
  }
  if (d.kind === "pyramid") {
    const r = d.values[i];
    if (!r) return null;
    if (d.value?.unit === "%") {
      const k = Math.max(0, d.bands.indexOf("25–29"));
      return `${d.value.label}, ages ${d.bands[k]}: women ${r.F[k].toFixed(1)}%, men ${r.M[k].toFixed(1)}%.`;
    }
    const both = r.M.map((m, k) => m + r.F[k]), total = both.reduce((a, b) => a + b, 0);
    const k65 = d.bands.indexOf("65–69");
    if (!total || k65 < 0) return null;
    const over = (both.slice(k65).reduce((a, b) => a + b, 0) / total) * 100, under = (both.slice(0, 3).reduce((a, b) => a + b, 0) / total) * 100;
    return `${over.toFixed(1)}% of residents were 65 or over; ${under.toFixed(1)}% were under 15.`;
  }
  if (d.kind === "heatmap") {
    const parts = d.panels.map((p) => {
      const row = (p.values[i] || []).filter((v) => v != null);
      if (!row.length) return null;
      const months = row.length < 12 ? ` (${row.length} of 12 months)` : "";
      if (p.scale === "diverging") { const m = row.reduce((a, b) => a + b, 0) / row.length; return `temperature ${m > 0 ? "+" : ""}${m.toFixed(1)} ${p.unit} against the 1991–2020 average${months}`; }
      if (p.unit === "mm") return `rainfall ${formatNumber(Math.round(row.reduce((a, b) => a + b, 0)))} mm${months}`;
      return null;
    }).filter(Boolean);
    return parts.length ? `${parts.join("; ").replace(/^./, (c) => c.toUpperCase())}.` : null;
  }
  if (d.kind === "lines") {
    const pn = d.panels[0];
    const vals = pn.series.map((s) => [s.label, s.values[i]]).filter(([, v]) => v != null).slice(0, 3);
    if (!vals.length) return null;
    return `${pn.label}: ${vals.map(([l, v]) => `${pn.series.length > 1 ? `${l} ` : ""}${fmtUnit(v, pn.unit)}`).join(", ")}.`;
  }
  return null;
}

/**
 * Years to offer: from the first to the last year in which at least `min` stories have data
 * (counted from the periods each story really has, so gaps inside a story count as gaps), so
 * sparse years aren't a wall of "No data". Default: the latest year most stories cover. If no
 * year reaches `min`, every covered year is offered. Pure.
 */
export function yearRange(datas, { min = MIN_TILES } = {}) {
  const sets = datas.filter(Boolean).map((d) => new Set(d.periods.map(yearOf).filter(Boolean)));
  if (!sets.length) return null;
  const all = sets.flatMap((s) => [...s]);
  const first = Math.min(...all), last = Math.max(...all);
  const count = (y) => sets.filter((s) => s.has(y)).length;
  let lo = null, hi = null, best = last, n = -1;
  for (let y = first; y <= last; y++) { const c = count(y); if (c >= min) { lo ??= y; hi = y; } }
  if (lo == null) { lo = first; hi = last; }
  for (let y = hi; y >= lo; y--) { const c = count(y); if (c > n) { n = c; best = y; } }
  return { lo, hi, best, count };
}

export const MIN_TILES = 4;
/**
 * The year to show for a requested one: itself when offered, else the nearest offered year
 * (snapped: true, so the page can say so); no request means the default. Pure.
 */
export function snapYear(year, range) {
  if (!Number.isInteger(year)) return { year: range.best, snapped: false };
  if (year < range.lo) return { year: range.lo, snapped: true };
  if (year > range.hi) return { year: range.hi, snapped: true };
  return { year, snapped: false };
}

/** Render the time machine into `view`. Returns a cleanup function. */
export async function renderYear(view, year, { signal } = {}) {
  document.title = "Time machine · SGraphs";
  view.innerHTML = `
    <nav class="crumbs"><a href="#/">← SGraphs</a></nav>
    <header class="ds-head tm-head"><p class="eyebrow">Time machine</p><h1 id="tm-title" tabindex="-1">Singapore in <em id="tm-year">…</em></h1>
      <p class="tm-count" id="tm-count"></p><p class="tm-snap" id="tm-snap" hidden></p>
      <p class="lede">Every story at once, in one year. Each tile shows its own measure in its own units: they sit side by side, not as cause and effect.</p></header>
    <div class="tm-controls panel" role="group" aria-label="Choose a year">
      <button type="button" class="btn small" id="tm-prev" aria-label="Previous year">‹</button>
      <span class="tm-end" id="tm-lo" aria-hidden="true"></span><label class="slider"><span class="sr-only">Year</span><input type="range" id="tm-range" step="1" /></label><span class="tm-end" id="tm-hi" aria-hidden="true"></span>
      <button type="button" class="btn small" id="tm-next" aria-label="Next year">›</button>
      <button type="button" class="btn small" id="tm-play" aria-pressed="false">▶ Play through the years</button>
    </div>
    <p class="sr-only" aria-live="polite" id="tm-live"></p>
    <ul class="tm-grid" id="tm-grid" role="list"><li class="chart-state" role="status"><span class="spinner" aria-hidden="true"></span> Loading the stories…</li></ul>`;
  $("#tm-title").focus({ preventScroll: true });
  const loaded = await Promise.all(STORIES.map((s) => loadStory(s.slug, { signal }).catch(() => null)));
  if (signal?.aborted) return () => {};
  const items = STORIES.map((s, k) => ({ s, d: loaded[k] })).filter((x) => x.d);
  const range = yearRange(items.map((x) => x.d));
  const grid = $("#tm-grid");
  if (!range) { grid.innerHTML = `<li class="chart-state cant">No story data is in this build yet.</li>`; return () => {}; }
  const snap = snapYear(year, range);
  let y = snap.year;
  if (snap.snapped) {
    const box = $("#tm-snap");
    box.textContent = `${year} isn't offered: the time machine covers ${range.lo}–${range.hi}, the years in which at least ${MIN_TILES} stories have data. Showing ${y}, the nearest.`;
    box.hidden = false;
  }
  const input = $("#tm-range");
  Object.assign(input, { min: String(range.lo), max: String(range.hi), value: String(y) });
  $("#tm-lo").textContent = String(range.lo); $("#tm-hi").textContent = String(range.hi);
  grid.innerHTML = items.map(({ s }) => `<li class="tm-tile" data-slug="${s.slug}"><span class="eyebrow">${esc(s.kicker)}</span><span class="story-title">${esc(s.title)}</span>
      <span class="story-thumb" aria-hidden="true"></span><p class="tm-at"></p><p class="tm-fact"></p><a class="tm-open"></a></li>`).join("");
  // One scene per tile (nodes built once, updated in place), so a year change can glide.
  const scenes = new Map();
  const sceneFor = (s, d, box) => {
    if (!scenes.has(s.slug)) { const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"); box.appendChild(svg); scenes.set(s.slug, createScene(d, svg)); }
    return scenes.get(s.slug);
  };
  function show(next, { announce = false } = {}) {
    y = Math.max(range.lo, Math.min(range.hi, next));
    input.value = String(y); input.setAttribute("aria-valuetext", String(y));
    $("#tm-year").textContent = String(y);
    $("#tm-prev").disabled = y <= range.lo; $("#tm-next").disabled = y >= range.hi;
    history.replaceState(null, "", `#/year/${y}`);
    let shown = 0;
    for (const { s, d } of items) {
      const li = grid.querySelector(`[data-slug="${s.slug}"]`), i = yearIndex(d, y);
      const [a, b] = yearSpan(d);
      li.classList.toggle("none", i < 0);
      const box = li.querySelector(".story-thumb");
      if (i >= 0) {
        shown++;
        sceneFor(s, d, box).draw(i);
        box.hidden = false; box.style.opacity = "";
        li.querySelector(".tm-at").textContent = `Showing ${d.periods[i]}`;
        li.querySelector(".tm-fact").textContent = yearFact(s, d, i) || "";
        const open = li.querySelector(".tm-open");
        open.href = `#/story/${s.slug}?at=${encodeURIComponent(d.periods[i])}`;
        open.innerHTML = `Open at ${esc(d.periods[i])} <span aria-hidden="true">→</span>`;
        open.hidden = false;
      } else {
        box.hidden = true;
        li.querySelector(".tm-at").textContent = `No data for ${y}`;
        li.querySelector(".tm-fact").textContent = `This story covers ${a}–${b}.`;
        li.querySelector(".tm-open").hidden = true;
      }
    }
    const line = `${shown} of ${items.length} stories have ${y} data`;
    $("#tm-count").textContent = `${line}.`;
    if (announce) $("#tm-live").textContent = `${y}: ${line}.`;
  }
  // Play through the years: each tile glides from this year's period to the next year's (eased,
  // MOTION.yearMs), tiles gaining or losing data fade, then a short rest. Reduced motion: one
  // year per step, no glide. Any control stops it.
  let timer = 0, raf = 0;
  const playBtn = $("#tm-play");
  const stop = () => {
    const gliding = raf;
    clearTimeout(timer); cancelAnimationFrame(raf); timer = 0; raf = 0;
    playBtn.setAttribute("aria-pressed", "false"); playBtn.textContent = "▶ Play through the years";
    if (gliding) show(y); // don't leave tiles between two years
  };
  const glide = (from, to, done) => {
    const legs = items.map(({ s, d }) => {
      const box = grid.querySelector(`[data-slug="${s.slug}"] .story-thumb`), a = yearIndex(d, from), b = yearIndex(d, to);
      if (a < 0 && b < 0) return null;
      const r = box.getBoundingClientRect();
      if (r.bottom < -200 || r.top > innerHeight + 200) return null; // offscreen: show() sets it at the end
      if (b >= 0) { box.hidden = false; grid.querySelector(`[data-slug="${s.slug}"]`).classList.remove("none"); }
      return { scene: sceneFor(s, d, box), box, a, b };
    }).filter(Boolean);
    let t0 = 0;
    const frame = (ts) => {
      t0 ||= ts;
      const t = Math.min(1, (ts - t0) / MOTION.yearMs), e = easeInOut(t);
      for (const L of legs) {
        if (L.a >= 0 && L.b >= 0) L.scene.draw(L.a + (L.b - L.a) * e);
        else if (L.b >= 0) { L.scene.draw(L.b); L.box.style.opacity = e.toFixed(2); }
        else { L.scene.draw(L.a); L.box.style.opacity = (1 - e).toFixed(2); }
      }
      if (t < 1) raf = requestAnimationFrame(frame); else { raf = 0; done(); }
    };
    raf = requestAnimationFrame(frame);
  };
  const tick = () => {
    if (y >= range.hi) return stop();
    if (reducedMotion()) { show(y + 1); timer = setTimeout(tick, 1500); return; }
    glide(y, y + 1, () => { show(y + 1); timer = setTimeout(tick, MOTION.yearHoldMs); });
  };
  playBtn.addEventListener("click", () => {
    if (timer) { stop(); $("#tm-live").textContent = `Stopped at ${y}.`; return; }
    if (y >= range.hi) show(range.lo);
    playBtn.setAttribute("aria-pressed", "true"); playBtn.textContent = "❚❚ Stop";
    timer = setTimeout(tick, 400);
  });
  input.addEventListener("input", () => { stop(); show(Number(input.value), { announce: true }); });
  $("#tm-prev").addEventListener("click", () => { stop(); show(y - 1, { announce: true }); });
  $("#tm-next").addEventListener("click", () => { stop(); show(y + 1, { announce: true }); });
  const offMotion = onMotionChange((off) => { if (off && timer) stop(); });
  show(y);
  return () => { stop(); offMotion(); };
}
const $ = (s) => document.querySelector(s);

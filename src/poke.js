// Poke the chart: the home page leads with one big live story chart (the real one, with its
// timeline, tooltips, legend and data table). Drag the timeline and the chart eases after it;
// tap a mark to pin it and get a detail card with comparisons computed from the data; tap a
// second to compare the two; quick picks pin the biggest riser or today's top; Shuffle swaps in
// another story. Nothing is sent anywhere; every number comes from the story's static JSON.
import { STORIES, spotlightFor } from "./stories.js";
import { reducedMotion, easeInOut } from "./motion.js";
import { MOTION } from "./motiontokens.js";
import { mountBubble, encodeHighlight, HIGHLIGHT_COLOURS } from "./bubble.js";
import { mountBarRace, rankAt } from "./barrace.js";
import { mountPyramid } from "./pyramid.js";
import { mountHeatmap } from "./heatmap.js";
import { mountLines } from "./lines.js";
import { formatNumber } from "./parse.js";
import { scrollCue } from "./scrollcue.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const MOUNT = { bubble: mountBubble, barrace: mountBarRace, pyramid: mountPyramid, heatmap: mountHeatmap, lines: mountLines };
const kindOf = (d) => d.kind || "bubble";
/** Kinds whose marks can be pinned (named entities). */
export const pinnable = (d) => kindOf(d) === "bubble" || kindOf(d) === "barrace";

// ---------- computed comparisons (pure; exported for tests) ----------
const isPct = (unit) => /%/.test(String(unit || ""));
/** A ratio as people say it: 1.1×, 3.4×, 12×. */
export const ratioText = (r) => `${r >= 9.95 ? formatNumber(Math.round(r)) : r.toFixed(1)}×`;
/** A value with its unit, for the detail card. */
export function valueText(v, unit) {
  if (v == null || !Number.isFinite(v)) return "no figure";
  const u = String(unit || "");
  if (u === "S$") return `S$${formatNumber(Math.round(v))}`;
  if (/^S\$ ?bn$/.test(u)) return `S$${v < 10 ? v.toFixed(1) : formatNumber(Math.round(v))}bn`;
  if (u.startsWith("S$,")) return `S$${formatNumber(Math.round(v))} (${u.slice(3).trim()})`;
  if (u.startsWith("S$ ")) return `S$${v < 10 ? v.toFixed(1) : formatNumber(Math.round(v))} ${u.slice(3)}`;
  if (u.startsWith("%")) return `${v.toFixed(1)}${u}`;
  const n = Math.abs(v) >= 100 ? formatNumber(Math.round(v)) : formatNumber(Math.round(v * 10) / 10);
  return u ? `${n} ${u}` : n;
}
/**
 * Now against then, in neutral words: a ratio ("1.1× its 2009 Q1 level") for positive amounts,
 * a difference in points for percentages ("+4.2 points since 2011"). Null when not meaningful.
 */
export function sinceText(v, base, unit, since) {
  if (v == null || base == null || !Number.isFinite(v) || !Number.isFinite(base)) return null;
  if (isPct(unit)) { const d = v - base; return `${d >= 0 ? "+" : "−"}${Math.abs(d).toFixed(1)} points since ${since}`; }
  if (!(base > 0) || !(v > 0)) return null;
  const r = v / base;
  // Under a tenth, "0.0×" says nothing: say it as a share instead ("1% of its Jan 2008 level").
  return r < 0.095 ? `${pctOf(r)} of its ${since} level` : `${ratioText(r)} its ${since} level`;
}
const pctOf = (r) => (r < 0.01 ? "under 1%" : `${Math.round(r * 100)}%`);
/**
 * Two pinned marks at the same period, larger first: "Bishan is 1.7× Punggol", or for
 * percentages "A is 2.1 points above B".
 */
export function pairText(a, va, b, vb, unit) {
  if (va == null || vb == null) return null;
  if (isPct(unit)) { const d = va - vb; return `${a} is ${Math.abs(d).toFixed(1)} points ${d >= 0 ? "above" : "below"} ${b}`; }
  if (!(va > 0) || !(vb > 0)) return null;
  const [hi, vh, lo, vl] = va >= vb ? [a, va, b, vb] : [b, vb, a, va];
  return `${hi} is ${ratioText(vh / vl)} ${lo}`;
}
/** First period index with a figure (from `from`), or -1. */
export const firstWith = (get, N, from = 0) => { for (let k = from; k < N; k++) if (get(k) != null) return k; return -1; };
/** Last period index with a figure, or -1. */
export const lastWith = (get, N, from = 0) => { for (let k = N - 1; k >= from; k--) if (get(k) != null) return k; return -1; };
/**
 * The entity whose measure rose most from its first to its last figure: largest ratio for
 * amounts, largest difference in points for percentages. Returns { e, first, last } or null. Pure.
 */
export function biggestRise(entities, get, N, unit, from = 0) {
  let best = null, score = -Infinity;
  for (const e of entities) {
    const a = firstWith((k) => get(e, k), N, from), b = lastWith((k) => get(e, k), N, from);
    if (a < 0 || b <= a) continue;
    const va = get(e, a), vb = get(e, b);
    const s = isPct(unit) ? vb - va : va > 0 && vb > 0 ? vb / va : -Infinity;
    if (s > score) { score = s; best = { e, first: a, last: b }; }
  }
  return best;
}

/** What one story looks like in the card: its measure and how to read an entity's figure. */
function measureOf(d, chart) {
  if (kindOf(d) === "bubble") return { label: d.x.label, unit: d.x.unit, get: (e, k) => e.values[k]?.[0] ?? null, entities: d.entities, from: 0, second: { label: d.y.label, unit: d.y.unit, get: (e, k) => e.values[k]?.[1] ?? null } };
  if (kindOf(d) === "barrace") { const V = chart.view; return { label: V.label, unit: V.unit, get: V.valueOf, entities: V.entities, from: V.from, fmt: V.fmt, top: V.top }; }
  return null;
}

/**
 * Mount the card into `box`. order: the stories to offer, first one shown first (the Story of the
 * week); week: its ISO week; load(slug): the story's data (cached). Returns { destroy }.
 */
export function renderPoke(box, { order, week, first, load, signal }) {
  let k = 0, chart = null, d = null, s = null, cur = 0, glideRaf = 0, swapping = false;
  box.classList.add("poke");
  box.innerHTML = `
    <div class="poke-top">
      <div class="poke-titles"><p class="eyebrow" id="poke-k"></p><h2 id="poke-h" class="poke-title"></h2><p class="poke-hook" id="poke-hook"></p></div>
      <div class="poke-actions">
        <button type="button" class="btn" id="poke-shuffle">Shuffle <span aria-hidden="true">⟳</span><span class="sr-only"> to another story</span></button>
        <a class="btn primary" id="poke-open" href="#/">Open the story</a>
      </div>
    </div>
    <p class="poke-hint" id="poke-hint"></p>
    <div class="poke-chips" id="poke-chips" role="group" aria-label="Quick picks"></div>
    <div class="poke-stage" id="poke-stage"><div class="poke-chart chart-wrap" id="poke-chart"></div></div>
    <div class="poke-detail" id="poke-detail" aria-live="polite"></div>
    <p class="sr-only" aria-live="polite" id="poke-live"></p>`;
  box.hidden = false;
  const $ = (sel) => box.querySelector(sel);
  scrollCue($("#poke-chips"));
  const reduce = () => reducedMotion();

  const stopEntrance = () => { cancelAnimationFrame(glideRaf); glideRaf = 0; };
  const pins = () => (!chart ? [] : kindOf(d) === "bubble" ? chart.highlight.hl : kindOf(d) === "barrace" ? chart.pinned : []);
  const setPins = (ids) => (kindOf(d) === "bubble" ? chart.setHighlight(ids) : chart.setPinned(ids));
  const byId = () => new Map((d.entities || []).map((e) => [e.id, e]));
  const entityWord = () => (s.entityLabel || "item").toLowerCase();

  function openLink() {
    const at = d.periods[cur];
    const q = new URLSearchParams();
    q.set("at", at);
    const p = kindOf(d) === "bubble" ? encodeHighlight(q, { hl: pins() }) : q;
    const a = $("#poke-open");
    a.href = `#/story/${s.slug}?${p.toString()}`;
    a.innerHTML = `Open<span class="poke-wide"> the story</span> at ${esc(at)} <span aria-hidden="true">→</span>`;
  }

  function renderChips() {
    const el = $("#poke-chips");
    if (!pinnable(d)) { el.innerHTML = ""; el.hidden = true; return; }
    el.hidden = false;
    const m = measureOf(d, chart), on = pins(), ents = byId();
    el.innerHTML = on.map((id, j) => `<button type="button" class="chip poke-pin" data-id="${esc(id)}" style="--hl:${HIGHLIGHT_COLOURS[j]}" aria-label="Unpin ${esc(ents.get(id)?.label)}"><span class="hl-dot" aria-hidden="true"></span>${esc(ents.get(id)?.label)} <span aria-hidden="true">×</span></button>`).join("")
      + `<button type="button" class="chip" data-pick="rise" title="Largest rise in ${esc(m.label.toLowerCase())}, first figure to latest">Biggest rise</button>`
      + `<button type="button" class="chip" data-pick="top" title="Highest ${esc(m.label.toLowerCase())} in the period shown">Top now</button>`
      + `<label class="chip chip-select"><span>Find a ${esc(entityWord())}</span><select id="poke-find"><option value="">Choose…</option>${m.entities.slice().sort((a, b) => a.label.localeCompare(b.label)).map((e) => `<option value="${esc(e.id)}">${esc(e.label)}</option>`).join("")}</select></label>`;
    el.querySelectorAll(".poke-pin").forEach((b) => b.addEventListener("click", () => setPins(pins().filter((x) => x !== b.dataset.id))));
    el.addEventListener("pointerdown", stopEntrance, { once: true });
    el.addEventListener("keydown", stopEntrance, { once: true });
    el.querySelector('[data-pick="rise"]').addEventListener("click", () => {
      const r = biggestRise(m.entities, m.get, d.periods.length, m.unit, m.from);
      if (!r) return;
      setPins([r.e.id]);
      chart.scrubTo(r.last);
    });
    el.querySelector('[data-pick="top"]').addEventListener("click", () => {
      const top = rankAt(m.entities, m.get, cur, 1)[0];
      if (top) setPins([top.e.id]);
    });
    el.querySelector("#poke-find").addEventListener("change", (ev) => {
      const id = ev.target.value;
      if (id) setPins([...pins().filter((x) => x !== id), id].slice(-2));
    });
  }

  function renderDetail() {
    const el = $("#poke-detail");
    const m = measureOf(d, chart), N = d.periods.length, at = d.periods[cur];
    if (kindOf(d) === "lines") {
      const pn = d.panels[0], rows = pn.series.slice(0, 3).map((sr) => {
        const f0 = firstWith((k) => sr.values[k], N), v = sr.values[cur];
        const since = f0 >= 0 && f0 < cur ? sinceText(v, sr.values[f0], pn.unit, d.periods[f0]) : null;
        return `<li><b>${esc(sr.label)}</b>: ${esc(valueText(v, pn.unit))}${since ? ` <span class="cmp">${esc(since)}</span>` : ""}</li>`;
      });
      el.innerHTML = `<p class="poke-d-h"><b>${esc(pn.label)}</b> · ${esc(at)}</p><ul>${rows.join("")}</ul>`;
      el.hidden = false;
      return;
    }
    if (!m) { el.innerHTML = ""; el.hidden = true; return; }
    const on = pins(), ents = byId();
    el.hidden = false;
    if (!on.length) { el.innerHTML = `<p class="poke-d-empty">Tap a ${esc(entityWord())} in the chart to pin it, or use a quick pick.</p>`; return; }
    const card = (id, j) => {
      const e = ents.get(id); if (!e) return "";
      const v = m.get(e, cur), f0 = firstWith((k) => m.get(e, k), N, m.from);
      const since = f0 >= 0 && f0 < cur ? sinceText(v, m.get(e, f0), m.unit, d.periods[f0]) : null;
      const fmt = m.fmt || ((x) => valueText(x, m.unit));
      const rank = kindOf(d) === "barrace" && v != null ? rankAt(m.entities, m.get, cur, 999).findIndex((r) => r.e.id === id) + 1 : 0;
      const second = m.second ? `<br>${esc(m.second.label)}: ${esc(valueText(m.second.get(e, cur), m.second.unit))}` : "";
      return `<div class="poke-d-item" style="--hl:${HIGHLIGHT_COLOURS[j]}"><p class="poke-d-h"><span class="hl-dot" aria-hidden="true"></span><b>${esc(e.label)}</b> · ${esc(at)}</p>
        <p>${esc(m.label)}: <b>${v == null ? "no figure" : esc(fmt(v))}</b>${rank ? ` · #${rank} of ${rankAt(m.entities, m.get, cur, 999).length}` : ""}${second}</p>
        ${since ? `<p><span class="cmp">${esc(since)}</span></p>` : ""}</div>`;
    };
    let html = on.map(card).join("");
    if (on.length === 2) {
      const [a, b] = on.map((id) => ents.get(id));
      const pt = pairText(a.label, m.get(a, cur), b.label, m.get(b, cur), m.unit);
      if (pt) html += `<p class="poke-d-pair">In ${esc(at)}, by ${esc(m.label.toLowerCase())}: <span class="cmp">${esc(pt)}</span></p>`;
    } else html += `<p class="poke-d-more">Tap another ${esc(entityWord())} to compare.</p>`;
    el.innerHTML = html;
  }

  const onChange = () => { renderChips(); renderDetail(); openLink(); };
  function mount(i) {
    s = order[i].story; d = order[i].d;
    chart?.destroy(); chart = null; cancelAnimationFrame(glideRaf);
    const sp = spotlightFor(s, d);
    $("#poke-k").textContent = `Poke the chart · ${i === 0 && week ? `Story of the week · week ${week}` : "Shuffled"} · ${s.kicker}`;
    $("#poke-h").textContent = s.title;
    $("#poke-hook").textContent = sp?.hook || s.teaser;
    $("#poke-hint").textContent = pinnable(d)
      ? `Drag the timeline. Tap a ${entityWord()} to pin it; tap another to compare.`
      : kindOf(d) === "lines" ? "Drag the timeline; the readout below follows. Hover or focus the chart for exact figures." : "Drag the timeline. Hover or focus the chart for exact figures.";
    const root = $("#poke-chart");
    const span = `${d.periods[0]} to ${d.periods.at(-1)}`;
    const describe = kindOf(d) === "bubble" ? `${s.title}: ${d.x.label} against ${d.y.label}, ${span}` : `${s.title}, ${span}`;
    const to = sp ? sp.index : d.periods.length - 1;
    const from = Math.max(0, to - (kindOf(d) === "lines" ? 24 : 8));
    cur = from;
    chart = (MOUNT[kindOf(d)] || mountBubble)(root, d, {
      id: `poke-${s.slug}`, entityLabel: s.entityLabel, describe, autoplay: false, compact: true,
      onPeriod: (p) => { cur = p; if (chart) { renderDetail(); openLink(); } },
      onState: () => chart && onChange(), onPin: () => chart && onChange(),
    });
    chart.setPeriod(from);
    onChange();
    // Entrance: glide calmly into the spotlight moment (reduced motion: open there).
    if (reduce() || from === to) { chart.setPeriod(to); return; }
    const dur = Math.min(MOTION.glideMaxMs * 2, (to - from) * MOTION.weekStepMs * 0.5);
    let t0 = 0;
    const step = (ts) => {
      if (signal?.aborted || !root.isConnected) return;
      t0 ||= ts;
      const t = Math.min(1, (ts - t0) / dur);
      chart.setPeriod(from + (to - from) * easeInOut(t), false, t < 1);
      if (t < 1) glideRaf = requestAnimationFrame(step);
    };
    // Starts once the card is on screen (it is, on load, unless the page opened scrolled).
    const go = () => { glideRaf = requestAnimationFrame(step); };
    if (typeof IntersectionObserver === "function") {
      const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); go(); } });
      io.observe(root);
      signal?.addEventListener("abort", () => io.disconnect());
    } else go();
    // Any interaction ends the entrance where it is.
    root.addEventListener("pointerdown", stopEntrance, { once: true });
    root.addEventListener("keydown", stopEntrance, { once: true });
  }

  async function shuffle() {
    if (swapping) return;
    stopEntrance();
    swapping = true;
    const btn = $("#poke-shuffle");
    btn.setAttribute("aria-busy", "true");
    // The next story in the rotation whose data loads.
    let next = -1;
    for (let j = 1; j <= order.length && next < 0; j++) {
      const n = (k + j) % order.length;
      if (!order[n].d) { try { order[n].d = await load(order[n].story.slug); } catch { order[n].d = null; } }
      if (signal?.aborted) return;
      if (order[n].d && n !== k) next = n;
    }
    if (next < 0) { swapping = false; btn.removeAttribute("aria-busy"); return; }
    const stage = $("#poke-stage");
    if (!reduce()) { stage.classList.add("out"); await new Promise((r) => setTimeout(r, MOTION.shuffleMs)); }
    if (signal?.aborted) return;
    k = next;
    mount(k);
    stage.classList.remove("out");
    $("#poke-live").textContent = `Now showing: ${s.title}`;
    btn.removeAttribute("aria-busy");
    swapping = false;
  }
  $("#poke-shuffle").addEventListener("click", shuffle);

  order[0].d = first;
  mount(0);
  signal?.addEventListener("abort", () => { cancelAnimationFrame(glideRaf); chart?.destroy(); });
  return { destroy() { cancelAnimationFrame(glideRaf); chart?.destroy(); }, get chart() { return chart; }, get story() { return s; } };
}

/** The shuffle order: the week's story first, then the rest of the rotation. */
export function pokeOrder(weekStory) {
  const at = Math.max(0, STORIES.indexOf(weekStory));
  return STORIES.map((_, j) => ({ story: STORIES[(at + j) % STORIES.length], d: null }));
}

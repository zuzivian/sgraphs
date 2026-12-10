// Guess first (optional mode on story pages): the story's headline series is drawn up to the
// period before its latest figure; the reader drags a marker to guess that figure, then the real
// value is revealed with an eased line and a one-line result ("You were 13% low"). Everything is
// computed from the story's static JSON. Only "which stories I've guessed" is kept, on this device.
import { valueText, isPct } from "./delta.js";
import { reducedMotion, easeInOut } from "./motion.js";
import { MOTION } from "./motiontokens.js";
import { yearSummary } from "./pyramid.js";
import { STORIES } from "./stories.js";
import { niceTicks } from "./parse.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v); parent?.appendChild(n); return n; };
const median = (xs) => { const s = xs.filter((x) => x != null && Number.isFinite(x)).sort((a, b) => a - b); if (!s.length) return null; const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

// Which series a story asks about, where the default (the first) isn't the clearest question.
const PICK = { "household-income": { series: "5th" }, "women-at-work": { band: "30–34", sex: "F" } };

/**
 * The series to guess for a story: { label, note, unit, periods, values } where the last value is
 * the one to guess, or null when the story has no single headline series. Pure.
 */
export function guessSeries(story, d) {
  const kind = d.kind || "bubble", slug = story?.slug;
  const done = (label, unit, periods, values, note = "") => {
    // Drop trailing gaps: the question is about the latest figure there is.
    let n = values.length;
    while (n > 0 && values[n - 1] == null) n--;
    if (n < 3) return null;
    return { label, unit, note, periods: periods.slice(0, n), values: values.slice(0, n) };
  };
  if (kind === "lines") {
    const pn = d.panels[0], want = PICK[slug]?.series;
    const s = pn.series.find((x) => x.label === want) || pn.series[0];
    return done(pn.series.length > 1 ? `${pn.label}: ${s.label}` : pn.label, pn.unit, d.periods, s.values);
  }
  if (kind === "barrace") {
    if (d.total?.values) return done(d.value?.label ? `All ${d.value.label.charAt(0).toLowerCase()}${d.value.label.slice(1)}` : d.total.label, d.value?.unit || "", d.periods, d.total.values);
    const view = (d.views || []).find((v) => !isPct(v.unit)) || d.views?.[0];
    const e = d.entities[0];
    if (!view || !e) return null;
    return done(`${e.label}: ${view.axis || view.label}`, view.unit, d.periods, e.v?.[view.id] || []);
  }
  if (kind === "bubble") {
    const word = (story?.entityLabel || "item").toLowerCase();
    const values = d.periods.map((_, i) => median(d.entities.map((e) => e.values[i]?.[0])));
    return done(`${d.x.label} (middle ${word})`, d.x.unit, d.periods, values, `the median across the ${word}s with a figure that period`);
  }
  if (kind === "pyramid") {
    if (d.value?.unit === "%") {
      const pick = PICK[slug] || {}, k = Math.max(0, d.bands.indexOf(pick.band ?? d.bands[Math.floor(d.bands.length / 2)]));
      const sex = pick.sex || "F";
      return done(`${sex === "F" ? "Women" : "Men"} aged ${d.bands[k]}: ${d.value.label.toLowerCase()}`, "%", d.periods, d.values.map((r) => r[sex][k] ?? null));
    }
    return done("Residents aged 65 and over, share of all residents", "% of residents", d.periods, d.values.map((r) => yearSummary(r).over65));
  }
  if (kind === "heatmap") {
    const p = d.panels[0];
    // Whole years only: a partial year's average isn't comparable.
    const values = p.values.map((row) => (row.length === 12 && row.every((v) => v != null) ? row.reduce((a, b) => a + b, 0) / 12 : null));
    return done(`${p.label}, averaged over the year`, p.unit, d.periods, values, "complete years only");
  }
  return null;
}

/** Units where "how far off" is a difference (points, degrees), not a percentage. Pure. */
export const differenceUnit = (unit) => isPct(unit) || /°/.test(String(unit || ""));

/**
 * The result in neutral words: { off, verdict, text } where off is the signed error (a fraction,
 * or a difference for rates/degrees) and verdict is "13% low", "4.6 points high", "spot on". Pure.
 */
export function guessResult(guess, real, unit, fmt = (v) => valueText(v, unit)) {
  const out = (off, verdict) => ({ off, verdict, text: `It was ${fmt(real)}. You guessed ${fmt(guess)}${verdict ? `: ${verdict}` : ""}.` });
  if (differenceUnit(unit)) {
    const d = guess - real, mag = Math.abs(d), u = isPct(unit) ? "points" : String(unit).trim();
    return mag < 0.05 ? out(d, "spot on") : out(d, `${mag.toFixed(1)} ${u} ${d > 0 ? "high" : "low"}`);
  }
  if (!real) return out(null, "");
  const f = (guess - real) / Math.abs(real), pct = Math.abs(f) * 100;
  return pct < 2 ? out(f, "within 2%, spot on") : out(f, `${pct < 10 ? pct.toFixed(1) : Math.round(pct)}% ${f > 0 ? "high" : "low"}`);
}

/** A nice, guess-neutral y domain: from zero (or below the lowest known value) to twice the highest known. Pure. */
export function guessDomain(known, unit = "") {
  const v = known.filter((x) => x != null && Number.isFinite(x));
  const lo = Math.min(...v), hi = Math.max(...v);
  // Shares can't pass 100%.
  if (lo >= 0 && isPct(unit) && hi <= 100) return [0, Math.min(100, hi * 2)];
  if (lo >= 0) return [0, hi > 0 ? hi * 2 : 1];
  const span = (hi - lo) || 1;
  return [lo - span, hi + span];
}

// ---------- device-only "guessed" list ----------
const KEY = "sgraphs.guessed", MODE = "sgraphs.guessmode";
export function guessed(store = globalThis.localStorage) {
  let raw = [];
  try { raw = JSON.parse(store?.getItem(KEY) || "[]"); } catch { raw = []; }
  const seen = new Set(Array.isArray(raw) ? raw : []);
  return STORIES.map((s) => s.slug).filter((slug) => seen.has(slug));
}
export function markGuessed(slug, store = globalThis.localStorage) {
  const list = guessed(store);
  if (STORIES.some((s) => s.slug === slug) && !list.includes(slug)) list.push(slug);
  try { store?.setItem(KEY, JSON.stringify(list)); } catch { /* not kept */ }
  return guessed(store);
}
export function forgetGuessed(store = globalThis.localStorage) { try { store?.removeItem(KEY); } catch { /* nothing kept */ } }
export const guessMode = (store = globalThis.localStorage) => { try { return store?.getItem(MODE) === "on"; } catch { return false; } };
export const setGuessMode = (on, store = globalThis.localStorage) => { try { on ? store?.setItem(MODE, "on") : store?.removeItem(MODE); } catch { /* not kept */ } };

/**
 * The guess card. series from guessSeries; onDone({ revealed, guess }) after Reveal or Skip.
 * Returns { destroy }.
 */
export function mountGuess(box, series, { onDone } = {}) {
  const N = series.values.length, real = series.values[N - 1], last = series.periods[N - 1];
  const known = series.values.slice(0, N - 1), lastKnown = [...known].reverse().find((v) => v != null);
  const fmt = (v) => valueText(v, series.unit);
  // In the chart, values without their unit words (the question names the unit).
  const short = (v) => fmt(v).replace(/ [(a-z'].*$/i, "");
  let [y0, y1] = guessDomain(known, series.unit);
  // Round the scale to tidy steps (it still reaches at least twice the highest known value).
  { const t = niceTicks(y0, y1, 4); y0 = Math.min(y0, t[0]); y1 = Math.max(y1, t.at(-1)); if (isPct(series.unit) && y1 > 100 && Math.max(...known.filter((v) => v != null)) <= 100) y1 = 100; }
  let guess = lastKnown, moved = false, revealed = false, raf = 0, skippedIt = false;
  box.innerHTML = `
    <div class="guess-card" role="group" aria-labelledby="guess-h">
      <p class="eyebrow">Guess first</p>
      <h2 id="guess-h" class="guess-q">${esc(series.label)}: where was it in <span class="guess-at">${esc(last)}</span>?</h2>
      <p class="guess-hint">${esc(series.periods[0])} to ${esc(series.periods[N - 2])} are drawn. Drag the marker up or down (or use the arrow keys) to your guess for ${esc(last)}.${series.note ? ` <span class="guess-note">(${esc(series.note)})</span>` : ""}</p>
      <div class="guess-plot"></div>
      <p class="guess-result" aria-live="polite" hidden></p>
      <div class="guess-actions"><button type="button" class="btn primary guess-reveal" disabled>Reveal</button><button type="button" class="btn guess-skip">Skip: just show me</button></div>
      <p class="guess-kept">Your guess stays on this device. Nothing is sent anywhere.</p>
    </div>`;
  const plot = box.querySelector(".guess-plot"), revealBtn = box.querySelector(".guess-reveal"), result = box.querySelector(".guess-result");
  let W = 0, H = 0, M = null, svg, line, future, marker, handle, label, truth, truthDot, truthLabel, band;
  const X = (i) => M.l + (i / (N - 1)) * (W - M.l - M.r);
  const Y = (v) => M.t + (1 - (v - y0) / (y1 - y0 || 1)) * (H - M.t - M.b);
  const fromY = (py) => y0 + (1 - (py - M.t) / (H - M.t - M.b)) * (y1 - y0);
  function build() {
    W = Math.round(plot.clientWidth) || 600;
    const narrow = W < 560;
    H = narrow ? 240 : 280;
    M = { t: 18, r: narrow ? 120 : 140, b: 28, l: narrow ? 56 : 68 };
    plot.innerHTML = "";
    svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "chart guess-svg", role: "img", "aria-label": `${series.label}, ${series.periods[0]} to ${series.periods[N - 2]}; ${last} hidden` }, plot);
    const grid = el("g", { class: "grid" }, svg);
    for (const v of niceTicks(y0, y1, 4).filter((t) => t >= y0 - 1e-9 && t <= y1 + 1e-9)) { el("line", { x1: M.l, x2: W - M.r, y1: Y(v), y2: Y(v) }, grid); el("text", { x: M.l - 6, y: Y(v), dy: "0.32em", "text-anchor": "end", class: "tick" }, grid).textContent = short(v); }
    for (const i of [0, Math.floor((N - 1) / 2), N - 1]) el("text", { x: X(i), y: H - 8, "text-anchor": "middle", class: "tick" }, grid).textContent = series.periods[i];
    band = el("rect", { x: X(N - 2), y: M.t, width: X(N - 1) - X(N - 2) + 8, height: H - M.t - M.b, class: "guess-band" }, svg);
    const pts = known.map((v, i) => (v == null ? null : `${X(i).toFixed(1)},${Y(v).toFixed(1)}`)).filter(Boolean).join(" ");
    line = el("polyline", { points: pts, class: "guess-line" }, svg);
    future = el("line", { class: "guess-future" }, svg);
    truth = el("line", { class: "guess-truth", visibility: "hidden" }, svg);
    truthDot = el("circle", { r: 5, class: "guess-truth-dot", visibility: "hidden" }, svg);
    truthLabel = el("text", { class: "guess-truth-label", visibility: "hidden" }, svg);
    marker = el("circle", { r: 9, class: "guess-marker" }, svg);
    label = el("text", { class: "guess-label", dy: "0.32em" }, svg);
    // The handle: a 44 px target, a slider for keyboards and screen readers.
    handle = el("circle", { r: 22, class: "guess-handle", tabindex: revealed ? -1 : 0, role: "slider", "aria-label": `Your guess for ${last}`, "aria-valuemin": String(y0), "aria-valuemax": String(y1) }, svg);
    handle.addEventListener("pointerdown", (e) => { if (revealed) return; handle.setPointerCapture(e.pointerId); dragging = true; e.preventDefault(); });
    handle.addEventListener("pointermove", (e) => { if (!dragging) return; const r = svg.getBoundingClientRect(); setGuess(fromY(((e.clientY - r.top) / r.height) * H)); });
    handle.addEventListener("pointerup", () => { dragging = false; });
    handle.addEventListener("keydown", (e) => {
      if (revealed) return;
      const step = (y1 - y0) / 100, big = (y1 - y0) / 10;
      const d = { ArrowUp: step, ArrowRight: step, ArrowDown: -step, ArrowLeft: -step, PageUp: big, PageDown: -big }[e.key];
      if (d) { e.preventDefault(); setGuess(guess + d); }
      if (e.key === "Enter" && moved) reveal();
    });
    // Tapping anywhere in the hidden band also places the guess.
    band.addEventListener("pointerdown", (e) => { if (revealed) return; const r = svg.getBoundingClientRect(); setGuess(fromY(((e.clientY - r.top) / r.height) * H)); });
    paint(revealed ? 1 : 0);
  }
  let dragging = false;
  function setGuess(v) {
    guess = Math.max(y0, Math.min(y1, v));
    if (!moved) { moved = true; revealBtn.disabled = false; }
    paint(revealed ? 1 : 0);
  }
  /** t: reveal progress 0–1 (the true segment draws in, and the scale eases if the truth is off-scale). */
  function paint(t) {
    const gy = Y(guess), x = X(N - 1), xk = X(N - 2), yk = Y(lastKnown);
    for (const n of [future, marker, label]) n.setAttribute("visibility", skippedIt ? "hidden" : "visible");
    future.setAttribute("x1", xk); future.setAttribute("y1", yk); future.setAttribute("x2", x); future.setAttribute("y2", gy);
    marker.setAttribute("cx", x); marker.setAttribute("cy", gy); handle.setAttribute("cx", x); handle.setAttribute("cy", gy);
    label.setAttribute("x", x + 14); label.setAttribute("y", gy);
    label.textContent = `${revealed ? "You" : moved ? "Your guess" : "Drag me"}: ${short(guess)}`;
    handle.setAttribute("aria-valuenow", String(guess)); handle.setAttribute("aria-valuetext", fmt(guess));
    if (t > 0) {
      const ty = Y(real), ey = yk + (ty - yk) * t, ex = xk + (x - xk) * t;
      for (const n of [truth, truthDot, truthLabel]) n.setAttribute("visibility", "visible");
      truth.setAttribute("x1", xk); truth.setAttribute("y1", yk); truth.setAttribute("x2", ex); truth.setAttribute("y2", ey);
      truthDot.setAttribute("cx", ex); truthDot.setAttribute("cy", ey);
      truthLabel.setAttribute("x", x + 14); truthLabel.setAttribute("y", ty + (Math.abs(ty - gy) < 16 ? (ty < gy ? -12 : 14) : 0)); truthLabel.setAttribute("dy", "0.32em");
      truthLabel.textContent = `Real: ${short(real)}`;
      truthLabel.setAttribute("opacity", String(Math.min(1, t * 1.5)));
    }
  }
  function finish(skipped) {
    revealed = true;
    handle.setAttribute("tabindex", "-1");
    box.querySelector(".guess-card").classList.add("revealed");
    revealBtn.hidden = true;
    const skip = box.querySelector(".guess-skip");
    skip.textContent = "Back to the story";
    skip.onclick = () => document.querySelector("#story-chart")?.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
    result.hidden = false;
    const r = guessResult(guess, real, series.unit, fmt);
    result.innerHTML = `It was <b>${esc(fmt(real))}</b> in ${esc(last)}.` + (skipped ? "" : ` You guessed ${esc(fmt(guess))}${r.verdict ? `: <b>${esc(r.verdict)}</b>` : ""}.`);
    onDone?.({ revealed: !skipped, guess });
  }
  function reveal(skipped = false) {
    if (revealed) return;
    // If the truth is off the scale, the scale eases out to include it as the line draws.
    const from = [y0, y1], to = [Math.min(y0, real - (y1 - y0) * 0.05), Math.max(y1, real + (y1 - y0) * 0.05)];
    if (skipped) skippedIt = true;
    if (reducedMotion()) { [y0, y1] = to; finish(skipped); build(); return; }
    const dur = MOTION.glideMaxMs;
    let t0 = 0;
    revealed = true;
    const step = (ts) => {
      t0 ||= ts;
      const t = Math.min(1, (ts - t0) / dur), e = easeInOut(t);
      y0 = from[0] + (to[0] - from[0]) * e; y1 = from[1] + (to[1] - from[1]) * e;
      build(); paint(e);
      if (t < 1) raf = requestAnimationFrame(step);
      else { revealed = false; finish(skipped); build(); }
    };
    raf = requestAnimationFrame(step);
  }
  revealBtn.addEventListener("click", () => reveal(false));
  box.querySelector(".guess-skip").onclick = () => reveal(true);
  build();
  const ro = new ResizeObserver(() => { if (Math.round(plot.clientWidth) !== W) build(); });
  ro.observe(plot);
  return { destroy() { cancelAnimationFrame(raf); ro.disconnect(); box.innerHTML = ""; }, get guess() { return guess; }, get revealed() { return revealed; } };
}

// Shared timeline for animated story charts (bar race, pyramid, heatmap sweep): Play/Pause
// button, period slider, period readout, keyboard on the plot (Space, ←/→, Home/End), a polite
// live region, and reduced motion (no tweening: one period per step, slower).
// The chart supplies draw(f), where f is a fractional period index; it is called on every frame.
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * Mount controls + plot container into `root`.
 * opts: { labels, describe, msPerPeriod = 450, autoplay = true, start = 0, extraControls = "" , tween = true,
 *         times? }  times: a number per label (e.g. years). With times, the slider is spaced by real
 *         time, gaps longer than one step are hatched and labelled, and playback never tweens
 *         across a gap (it holds, then jumps), so no change is implied for years with no data.
 * Returns { plot, live, setPeriod, play, pause, playing, period, reducedMotion, destroy, onDraw(fn) }.
 */
import { reducedMotion, onMotionChange } from "./motion.js";
import { periodMs, playhead, approach, MOTION } from "./motiontokens.js";
import { mountCompare } from "./compare.js";

export function mountTimeline(root, opts) {
  const labels = opts.labels, N = labels.length;
  const reduce = () => reducedMotion();
  // One period = one calm eased step (motiontokens: 600–900 ms by grain); line charts sweep at
  // a constant speed with eased ramps instead (opts.sweep).
  const msPer = opts.msPerPeriod ?? periodMs(labels);
  const tween = () => opts.tween !== false && !reduce();
  let f = Math.max(0, Math.min(N - 1, opts.start ?? 0)), playing = false, raf = 0, lastTs = 0, stepTimer = 0, autoTimer = 0;
  let draw = () => {};
  // Scrubbing: the slider, arrow keys and callers' scrubTo() set a target the chart eases toward
  // (reduced motion: it jumps). While chasing, the slider shows the target, not the frame.
  let target = null, chaseRaf = 0, chaseTs = 0, lastI = -1;
  const times = Array.isArray(opts.times) && opts.times.length === N && opts.times.every(Number.isFinite) ? opts.times : null;
  const steps = times ? times.slice(1).map((t, i) => t - times[i]).sort((a, b) => a - b) : [];
  const unit = steps.length ? steps[Math.floor(steps.length / 2)] : 1;
  const gapAfter = (i) => Boolean(times && i < N - 1 && times[i + 1] - times[i] > unit * 1.5);
  const gaps = times ? times.map((t, i) => (gapAfter(i) ? [t, times[i + 1]] : null)).filter(Boolean) : [];
  const nearest = (t) => times.reduce((b, x, i) => (Math.abs(x - t) < Math.abs(times[b] - t) ? i : b), 0);
  root.innerHTML = `
    <div class="bubble-controls story-controls">
      <button type="button" class="btn small play" aria-label="Play" aria-pressed="false">▶ Play</button>
      <label class="slider"><span class="sr-only">Period</span>
        <input type="range" min="${times ? times[0] : 0}" max="${times ? times[N - 1] : N - 1}" step="1" value="${times ? times[f] : f}" aria-valuetext="${esc(labels[f])}">
      ${gaps.length ? `<span class="time-strip" aria-hidden="true">${gaps.map(([a, b]) => { const pos = (t) => ((t - times[0]) / (times[N - 1] - times[0])) * 100; return `<span class="gap" style="left:${pos(a)}%;width:${pos(b) - pos(a)}%"></span><span class="gap-label" style="left:${(pos(a) + pos(b)) / 2}%">no annual data</span>`; }).join("")}</span>` : ""}</label>
      <output class="period-out" aria-live="off">${esc(labels[f])}</output>
      ${opts.extraControls || ""}
    </div>
    <p class="gap-note" aria-live="off"></p>
    <div class="story-plot" tabindex="0" role="group" aria-label="${esc(opts.describe || "Animated chart")}. Space plays or pauses; left and right arrows step; Home and End jump."></div>
    <p class="sr-only" aria-live="polite" data-live></p>`;
  const plot = root.querySelector(".story-plot"), btn = root.querySelector(".play"), range = root.querySelector("input[type=range]");
  const out = root.querySelector(".period-out"), live = root.querySelector("[data-live]"), gapNote = root.querySelector(".gap-note");

  function render() {
    // Across a gap in the data, hold the earlier frame instead of tweening through missing years.
    const fi = Math.floor(f), held = gapAfter(fi) && f !== fi;
    const i = held ? fi : Math.round(f);
    const shown = target != null ? Math.round(target) : i;
    range.value = String(times ? times[shown] : shown);
    range.setAttribute("aria-valuetext", labels[shown]);
    out.textContent = labels[i];
    if (gapNote) {
      const g = gapAfter(i) ? [i, i + 1] : gapAfter(i - 1) ? [i - 1, i] : null;
      gapNote.textContent = g ? `No annual data between ${labels[g[0]]} and ${labels[g[1]]}: the chart jumps across those years rather than drawing a change.` : "";
    }
    draw(held ? fi : f);
    if (i !== lastI) { lastI = i; opts.onPeriod?.(i); }
  }
  function setPeriod(i, announce) {
    stopChase();
    f = Math.max(0, Math.min(N - 1, i));
    render();
    if (announce) live.textContent = labels[Math.round(f)];
  }
  function stopChase() { cancelAnimationFrame(chaseRaf); chaseRaf = 0; target = null; }
  /** Ease to period i (fractional ok); announces the period when it lands. */
  function scrubTo(i) {
    const t = Math.max(0, Math.min(N - 1, i));
    if (playing) pause();
    if (!tween()) return setPeriod(Math.round(t), true);
    target = t;
    if (chaseRaf) return;
    chaseTs = 0;
    const vmax = (N - 1) / MOTION.scrubFullMs;
    const step = (ts) => {
      const dt = chaseTs ? Math.min(64, ts - chaseTs) : 16;
      chaseTs = ts;
      f = approach(f, target, dt, { vmax });
      if (f === target) { const t2 = target; chaseRaf = 0; target = null; f = t2; render(); live.textContent = labels[Math.round(f)]; return; }
      render();
      chaseRaf = requestAnimationFrame(step);
    };
    chaseRaf = requestAnimationFrame(step);
  }
  const head = playhead({ N, stepMs: msPer, sweep: Boolean(opts.sweep) });
  function frame(ts) {
    if (!playing) return;
    const dt = lastTs ? Math.min(100, ts - lastTs) : 0;
    lastTs = ts;
    f = head.advance(dt);
    render();
    if (f >= N - 1) return pause();
    raf = requestAnimationFrame(frame);
  }
  function play() {
    if (playing) return;
    clearTimeout(autoTimer);
    stopChase();
    if (f >= N - 1) f = 0;
    playing = true;
    btn.textContent = "❚❚ Pause"; btn.setAttribute("aria-label", "Pause"); btn.setAttribute("aria-pressed", "true");
    if (!tween()) {
      // Reduced motion: whole periods, one per period duration (no tween).
      const wait = reduce() ? Math.max(700, msPer) : msPer;
      const tick = () => { if (!playing) return; setPeriod(Math.round(f) + 1); if (f >= N - 1) return pause(); stepTimer = setTimeout(tick, wait); };
      stepTimer = setTimeout(tick, wait);
    } else { lastTs = 0; head.reset(f); raf = requestAnimationFrame(frame); }
  }
  function pause() {
    clearTimeout(autoTimer);
    if (!playing) return;
    playing = false;
    cancelAnimationFrame(raf); clearTimeout(stepTimer);
    f = Math.round(f);
    btn.textContent = "▶ Play"; btn.setAttribute("aria-label", "Play"); btn.setAttribute("aria-pressed", "false");
    render();
    live.textContent = `Paused at ${labels[Math.round(f)]}`;
  }
  btn.addEventListener("click", () => (playing ? pause() : play()));
  // Compare two moments (opts.compare = { at, onChange(a) }): the chart reads tl.compare.a.
  const compare = opts.compare ? mountCompare(root.querySelector(".story-controls"), {
    labels, times, at: opts.compare.at ?? -1,
    current: () => Math.round(target ?? f),
    onChange: (a) => { opts.compare.onChange?.(a); render(); },
    swap: (to) => scrubTo(to),
    announce: (t) => { live.textContent = t; },
  }) : null;
  // "Reduce motion" stops a playing chart where it is.
  const offMotion = onMotionChange((off) => { clearTimeout(autoTimer); if (off && playing) pause(); });
  range.addEventListener("input", () => { if (playing) pause(); scrubTo(times ? nearest(Number(range.value)) : Number(range.value)); });
  plot.addEventListener("keydown", (e) => {
    if (e.target !== plot && e.key !== " ") return; // let focused marks handle their own keys
    if (e.key === " " || e.key === "Spacebar") { e.preventDefault(); playing ? pause() : play(); return; }
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (step) { e.preventDefault(); if (playing) pause(); scrubTo(Math.round(target ?? f) + step); return; }
    if (e.key === "Home" || e.key === "End") { e.preventDefault(); if (playing) pause(); scrubTo(e.key === "Home" ? 0 : N - 1); }
  });
  return {
    plot, live, root, scrubTo, compare,
    onDraw(fn) { draw = fn; render(); if (opts.autoplay !== false && !reduce()) autoTimer = setTimeout(play, 600); },
    redraw: render,
    setPeriod, play, pause,
    get playing() { return playing; },
    get period() { return Math.round(f); },
    gaps,
    get f() { return f; },
    get reducedMotion() { return reduce(); },
    destroy() { pause(); stopChase(); clearTimeout(autoTimer); offMotion(); compare?.destroy(); },
  };
}

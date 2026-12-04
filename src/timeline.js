// Shared timeline for animated story charts (bar race, pyramid, heatmap sweep): Play/Pause
// button, period slider, period readout, keyboard on the plot (Space, ←/→, Home/End), a polite
// live region, and reduced motion (no tweening: one period per step, slower).
// The chart supplies draw(f), where f is a fractional period index; it is called on every frame.
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/**
 * Mount controls + plot container into `root`.
 * opts: { labels, describe, msPerPeriod = 450, autoplay = true, start = 0, extraControls = "" , tween = true }
 * Returns { plot, live, setPeriod, play, pause, playing, period, reducedMotion, destroy, onDraw(fn) }.
 */
export function mountTimeline(root, opts) {
  const labels = opts.labels, N = labels.length;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const msPer = opts.msPerPeriod ?? 450;
  const tween = opts.tween !== false && !reduce;
  let f = Math.max(0, Math.min(N - 1, opts.start ?? 0)), playing = false, raf = 0, lastTs = 0, stepTimer = 0, autoTimer = 0;
  let draw = () => {};
  root.innerHTML = `
    <div class="bubble-controls story-controls">
      <button type="button" class="btn small play" aria-label="Play" aria-pressed="false">▶ Play</button>
      <label class="slider"><span class="sr-only">Period</span>
        <input type="range" min="0" max="${N - 1}" step="1" value="${f}" aria-valuetext="${esc(labels[f])}"></label>
      <output class="period-out" aria-live="off">${esc(labels[f])}</output>
      ${opts.extraControls || ""}
    </div>
    <div class="story-plot" tabindex="0" role="group" aria-label="${esc(opts.describe || "Animated chart")}. Space plays or pauses; left and right arrows step; Home and End jump."></div>
    <p class="sr-only" aria-live="polite" data-live></p>`;
  const plot = root.querySelector(".story-plot"), btn = root.querySelector(".play"), range = root.querySelector("input[type=range]");
  const out = root.querySelector(".period-out"), live = root.querySelector("[data-live]");

  function render() {
    const i = Math.round(f);
    range.value = String(i);
    range.setAttribute("aria-valuetext", labels[i]);
    out.textContent = labels[i];
    draw(f);
  }
  function setPeriod(i, announce) {
    f = Math.max(0, Math.min(N - 1, i));
    render();
    if (announce) live.textContent = labels[Math.round(f)];
  }
  function frame(ts) {
    if (!playing) return;
    const dt = lastTs ? ts - lastTs : 0;
    lastTs = ts;
    f = Math.min(N - 1, f + dt / msPer);
    render();
    if (f >= N - 1) return pause();
    raf = requestAnimationFrame(frame);
  }
  function play() {
    if (playing) return;
    clearTimeout(autoTimer);
    if (f >= N - 1) f = 0;
    playing = true;
    btn.textContent = "❚❚ Pause"; btn.setAttribute("aria-label", "Pause"); btn.setAttribute("aria-pressed", "true");
    if (!tween) {
      const wait = reduce ? Math.max(700, msPer * 2) : msPer;
      const tick = () => { if (!playing) return; setPeriod(Math.round(f) + 1); if (f >= N - 1) return pause(); stepTimer = setTimeout(tick, wait); };
      stepTimer = setTimeout(tick, wait);
    } else { lastTs = 0; raf = requestAnimationFrame(frame); }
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
  range.addEventListener("input", () => { if (playing) pause(); setPeriod(Number(range.value), true); });
  plot.addEventListener("keydown", (e) => {
    if (e.target !== plot && e.key !== " ") return; // let focused marks handle their own keys
    if (e.key === " " || e.key === "Spacebar") { e.preventDefault(); playing ? pause() : play(); return; }
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (step) { e.preventDefault(); if (playing) pause(); setPeriod(Math.round(f) + step, true); return; }
    if (e.key === "Home" || e.key === "End") { e.preventDefault(); if (playing) pause(); setPeriod(e.key === "Home" ? 0 : N - 1, true); }
  });
  return {
    plot, live, root,
    onDraw(fn) { draw = fn; render(); if (opts.autoplay !== false && !reduce) autoTimer = setTimeout(play, 600); },
    redraw: render,
    setPeriod, play, pause,
    get playing() { return playing; },
    get period() { return Math.round(f); },
    get f() { return f; },
    reducedMotion: reduce,
    destroy() { pause(); clearTimeout(autoTimer); },
  };
}

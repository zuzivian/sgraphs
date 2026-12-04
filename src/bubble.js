// Animated bubble chart (Gapminder-style), vanilla SVG, no dependencies.
// data: { periods: [...labels], entities: [{ id, label, values: [[x, y, size?] | null, ...] }],
//         x: { label, unit, scale }, y: { label, unit, scale }, guides?: [{ kind: "yield", value, label }],
//         size: { constant: true } | { constant: false, label, unit, max } }
// When sized, bubble AREA is proportional to the size value (radius ∝ √value).
import { niceTicks, formatNumber } from "./parse.js";

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  parent?.appendChild(n);
  return n;
};
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const money = (v, unit) => (unit === "S$" ? `S$${formatNumber(v)}` : `${formatNumber(v)}${unit ? " " + unit : ""}`);
const tickFmt = (v, unit) => (unit === "S$" ? `S$${formatNumber(v, "compact")}` : formatNumber(v, "compact"));

/** Log-scale ticks: 1, 2, 5 × 10^k inside [lo, hi]. Pure; exported for tests. */
export function logTicks(lo, hi) {
  const out = [];
  for (let k = Math.floor(Math.log10(lo)); k <= Math.ceil(Math.log10(hi)); k++)
    for (const m of [1, 2, 5]) { const v = m * 10 ** k; if (v >= lo * 0.999 && v <= hi * 1.001) out.push(v); }
  return out;
}
/** Value of an entity at fractional period f (linear tween); null if either end is missing. Pure. */
export function valueAt(values, f) {
  const i = Math.floor(f), t = f - i;
  const a = values[i], b = values[Math.min(i + 1, values.length - 1)];
  if (!a) return null;
  if (t === 0 || !b) return t === 0 ? a : null;
  const v = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  if (a.length > 2) v.push(a[2] == null || b[2] == null ? null : a[2] + (b[2] - a[2]) * t);
  return v;
}
/** Bubble radius for a size value: area ∝ value. Pure; exported for tests. */
export const radiusFor = (v, max, rMax) => (v == null || !(max > 0) ? null : Math.max(2, rMax * Math.sqrt(Math.max(0, v) / max)));
/** Legend sizes: round values near max, max/4 and max/16. Pure. */
export function legendSizes(max) {
  const nice = (v) => { const p = 10 ** Math.floor(Math.log10(v)); return Math.max(1, Math.round(v / p) * p); };
  return [...new Set([nice(max), nice(max / 4), nice(max / 16)])].filter((v) => v <= max);
}

/**
 * Mount the chart into `root`. Returns { destroy, setPeriod, play, pause }.
 * opts: { autoplay = true, msPerPeriod = 450, describe }
 */
export function mountBubble(root, data, opts = {}) {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const msPer = opts.msPerPeriod ?? 450;
  const N = data.periods.length;
  let f = 0, playing = false, raf = 0, lastTs = 0, stepTimer = 0;
  let pinned = null, hovered = null;
  const scale = { x: data.x.scale || "linear", y: data.y.scale || "linear" };
  const sized = data.size && data.size.constant === false && data.size.max > 0;
  const fmtN = (v) => `${formatNumber(Math.round(v))}${data.size?.unit ? " " + data.size.unit : ""}`;

  root.innerHTML = `
    <div class="bubble-controls">
      <button type="button" class="btn small play" aria-label="Play">▶ Play</button>
      <label class="slider"><span class="sr-only">Period</span>
        <input type="range" min="0" max="${N - 1}" step="1" value="0" aria-valuetext="${esc(data.periods[0])}"></label>
      <output class="period-out" aria-live="off">${esc(data.periods[0])}</output>
      <label class="check"><input type="checkbox" data-axis="x"${scale.x === "log" ? " checked" : ""}> Log x</label>
      <label class="check"><input type="checkbox" data-axis="y"${scale.y === "log" ? " checked" : ""}> Log y</label>
    </div>
    <div class="bubble-plot" tabindex="0" role="group" aria-label="${esc(opts.describe || "Animated bubble chart")}. Space plays or pauses; left and right arrows step; Home and End jump."></div>
    <p class="sr-only" aria-live="polite" data-live></p>
    <div class="tooltip" aria-hidden="true"></div>
    <details class="table-view"><summary>Data for this period</summary><div class="bubble-table"></div></details>`;
  const plot = root.querySelector(".bubble-plot"), btn = root.querySelector(".play"), range = root.querySelector("input[type=range]");
  const out = root.querySelector(".period-out"), tip = root.querySelector(".tooltip"), live = root.querySelector("[data-live]");

  // Fixed domains across ALL periods so movement means change, not rescaling.
  const all = data.entities.flatMap((e) => e.values.filter(Boolean));
  const ext = (i) => [Math.min(...all.map((v) => v[i])), Math.max(...all.map((v) => v[i]))];
  const [x0, x1] = ext(0), [y0, y1] = ext(1);

  let W = 0, H = 0, svg, X, Y, M, circles = new Map(), trail, trailDots, bgLabel, rMax = 26, orderAt = -1;
  function axis(kind, lo, hi, len, start, invert) {
    if (scale[kind] === "log") {
      const a = Math.log10(lo * 0.9), b = Math.log10(hi * 1.1);
      return { map: (v) => start + (invert ? -1 : 1) * ((Math.log10(v) - a) / (b - a)) * len, ticks: logTicks(lo * 0.9, hi * 1.1) };
    }
    const t = niceTicks(Math.min(0, lo) === 0 && lo > 0 ? lo * 0.9 : lo, hi * 1.05, 5);
    const a = t[0], b = t[t.length - 1];
    return { map: (v) => start + (invert ? -1 : 1) * ((v - a) / (b - a || 1)) * len, ticks: t };
  }
  function build() {
    W = Math.round(plot.clientWidth) || 600;
    const narrow = W < 560;
    rMax = narrow ? 18 : 26;
    H = (narrow ? 360 : 460) + (sized ? 2 * rMax + 30 : 0);
    // Sized: the legend sits in its own band above the plot, never over the data.
    M = { t: sized ? 2 * rMax + 46 : 16, r: 16, b: 52, l: narrow ? 74 : 84 };
    const iw = W - M.l - M.r, ih = H - M.t - M.b;
    const ax = axis("x", x0, x1, iw, M.l, false), ay = axis("y", y0, y1, ih, M.t + ih, true);
    X = ax.map; Y = ay.map;
    plot.innerHTML = "";
    svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "chart bubble-svg", role: "img", "aria-label": opts.describe || "" }, plot);
    bgLabel = el("text", { x: M.l + iw / 2, y: M.t + ih / 2, "text-anchor": "middle", "dominant-baseline": "middle", class: "bg-period" }, svg);
    const g = el("g", { class: "grid" }, svg);
    for (const t of ay.ticks) { el("line", { x1: M.l, x2: W - M.r, y1: Y(t), y2: Y(t) }, g); el("text", { x: M.l - 8, y: Y(t), dy: "0.32em", "text-anchor": "end", class: "tick" }, g).textContent = tickFmt(t, data.y.unit); }
    for (const t of ax.ticks) { el("line", { x1: X(t), x2: X(t), y1: M.t, y2: M.t + ih }, g); el("text", { x: X(t), y: M.t + ih + 18, "text-anchor": "middle", class: "tick" }, g).textContent = tickFmt(t, data.x.unit); }
    el("text", { x: M.l + iw / 2, y: H - 8, "text-anchor": "middle", class: "axis-label" }, svg).textContent = `${data.x.label} (${data.x.unit})${scale.x === "log" ? " · log scale" : ""}`;
    el("text", { x: 12, y: M.t + ih / 2, transform: `rotate(-90 12 ${M.t + ih / 2})`, "text-anchor": "middle", class: "axis-label" }, svg).textContent = `${data.y.label} (${data.y.unit})${scale.y === "log" ? " · log scale" : ""}`;
    // Iso-yield guides: rent = yield × price / 12. Straight on linear and on log-log axes.
    const clip = el("clipPath", { id: `clip-${opts.id || "b"}` }, el("defs", {}, svg));
    el("rect", { x: M.l, y: M.t, width: iw, height: ih }, clip);
    const guides = el("g", { class: "guides", "clip-path": `url(#clip-${opts.id || "b"})` }, svg);
    for (const gd of data.guides || []) {
      if (gd.kind !== "yield") continue;
      const pts = []; for (let i = 0; i <= 40; i++) { const px = x0 * 0.5 + ((x1 * 1.5 - x0 * 0.5) * i) / 40; pts.push(`${X(px).toFixed(1)},${Y((gd.value * px) / 12).toFixed(1)}`); }
      el("polyline", { points: pts.join(" "), class: "guide" }, guides);
      // label at the right edge where the line is inside the plot
      const lx = x1, ly = (gd.value * lx) / 12;
      if (Y(ly) > M.t && Y(ly) < M.t + ih) el("text", { x: X(lx) - 4, y: Y(ly) - 6, "text-anchor": "end", class: "guide-label" }, guides).textContent = gd.label;
    }
    trail = el("polyline", { class: "trail", fill: "none" }, svg);
    trailDots = el("g", { class: "trail-dots" }, svg);
    circles = new Map();
    const r = narrow ? 7 : 9;
    orderAt = -1;
    if (sized) {
      // Size legend, top-left inside the plot: nested circles sharing a baseline.
      const lg = el("g", { class: "size-legend", transform: `translate(${M.l},4)` }, svg);
      const sizes = legendSizes(data.size.max), big = radiusFor(sizes[0], data.size.max, rMax);
      el("text", { x: 0, y: 10, class: "legend-label" }, lg).textContent = data.size.label;
      let lx = 0;
      for (const v of sizes) {
        const rr = radiusFor(v, data.size.max, rMax);
        el("circle", { cx: lx + rr, cy: 14 + big * 2 - rr, r: rr, class: "legend-bubble" }, lg);
        el("text", { x: lx + rr, y: 14 + big * 2 + 12, "text-anchor": "middle", class: "tick" }, lg).textContent = formatNumber(v, "compact");
        lx += rr * 2 + 14;
      }
    }
    for (const e of data.entities) {
      const c = el("circle", { r, class: "bubble", tabindex: 0, role: "button", "data-id": e.id }, svg);
      c.addEventListener("pointerenter", () => { hovered = e; draw(); showTip(e, c); });
      c.addEventListener("pointerleave", () => { hovered = null; tip.style.display = "none"; draw(); });
      c.addEventListener("focus", () => { hovered = e; draw(); showTip(e, c); });
      c.addEventListener("blur", () => { hovered = null; tip.style.display = "none"; draw(); });
      c.addEventListener("click", () => { pinned = pinned === e ? null : e; draw(); });
      c.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); pinned = pinned === e ? null : e; draw(); } });
      circles.set(e.id, { c, e });
    }
    draw();
  }
  function showTip(e, c) {
    const v = valueAt(e.values, Math.round(f));
    if (!v) { tip.style.display = "none"; return; }
    const y = (v[1] * 12) / v[0];
    tip.innerHTML = `<strong>${esc(e.label)}</strong> · ${esc(data.periods[Math.round(f)])}<div>${esc(data.x.label)}: <b>${money(v[0], data.x.unit)}</b></div><div>${esc(data.y.label)}: <b>${money(v[1], data.y.unit)}</b></div>${sized ? `<div>${esc(data.size.label)}: <b>${v[2] == null ? "not available" : fmtN(v[2])}</b></div>` : ""}${data.guides?.length ? `<div>Gross yield: <b>${(y * 100).toFixed(1)}%</b></div>` : ""}`;
    tip.style.display = "block";
    const b = c.getBoundingClientRect(), rb = root.getBoundingClientRect();
    tip.style.left = `${Math.min(rb.width - tip.offsetWidth - 4, Math.max(4, b.left - rb.left + 14))}px`;
    tip.style.top = `${Math.max(4, b.top - rb.top - tip.offsetHeight - 6)}px`;
  }
  function draw() {
    const i = Math.round(f);
    if (sized && i !== orderAt && !(document.activeElement instanceof SVGCircleElement && svg.contains(document.activeElement))) {
      // Big bubbles behind small ones, so none is hidden.
      orderAt = i;
      const parent = [...circles.values()][0]?.c.parentNode;
      [...circles.values()].sort((a, b) => (b.e.values[i]?.[2] ?? 0) - (a.e.values[i]?.[2] ?? 0)).forEach(({ c }) => parent.appendChild(c));
    }
    bgLabel.textContent = data.periods[Math.floor(f)];
    for (const { c, e } of circles.values()) {
      const v = valueAt(e.values, f);
      if (!v) { c.setAttribute("visibility", "hidden"); continue; }
      c.setAttribute("visibility", "visible");
      c.setAttribute("cx", X(v[0]).toFixed(1)); c.setAttribute("cy", Y(v[1]).toFixed(1));
      if (sized) {
        const rr = radiusFor(v[2], data.size.max, rMax);
        c.setAttribute("r", (rr ?? 4).toFixed(1));
        c.classList.toggle("nocount", rr == null);
      }
      c.classList.toggle("active", e === pinned || e === hovered);
      c.classList.toggle("dim", Boolean((pinned || hovered) && e !== pinned && e !== hovered));
      const vi = e.values[i];
      c.setAttribute("aria-label", vi ? `${e.label}, ${data.periods[i]}: ${data.x.label} ${money(vi[0], data.x.unit)}, ${data.y.label} ${money(vi[1], data.y.unit)}${sized ? `, ${data.size.label} ${vi[2] == null ? "not available" : fmtN(vi[2])}` : ""}${pinned === e ? ", trail pinned" : ""}` : `${e.label}: no data for ${data.periods[i]}`);
    }
    const t = pinned || hovered;
    trailDots.innerHTML = "";
    if (t) {
      const pts = [];
      for (let k = 0; k <= Math.floor(f); k++) { const v = t.values[k]; if (v) { pts.push(`${X(v[0]).toFixed(1)},${Y(v[1]).toFixed(1)}`); el("circle", { cx: X(v[0]).toFixed(1), cy: Y(v[1]).toFixed(1), r: 2.5 }, trailDots); } }
      const cur = valueAt(t.values, f); if (cur) pts.push(`${X(cur[0]).toFixed(1)},${Y(cur[1]).toFixed(1)}`);
      trail.setAttribute("points", pts.join(" "));
    } else trail.setAttribute("points", "");
    range.value = String(i);
    range.setAttribute("aria-valuetext", data.periods[i]);
    out.textContent = data.periods[i];
    renderTable(i);
  }
  let tableAt = -1;
  function renderTable(i) {
    if (i === tableAt) return;
    tableAt = i;
    const rows = data.entities.map((e) => [e, e.values[i]]).filter(([, v]) => v).sort((a, b) => b[1][0] - a[1][0]);
    root.querySelector(".bubble-table").innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Values for ${esc(data.periods[i])}"><table><thead><tr><th scope="col">${esc(opts.entityLabel || "Name")}</th><th scope="col">${esc(data.x.label)}</th><th scope="col">${esc(data.y.label)}</th>${sized ? `<th scope="col">${esc(data.size.label)}</th>` : ""}</tr></thead><tbody>${rows.map(([e, v]) => `<tr><th scope="row">${esc(e.label)}</th><td>${money(v[0], data.x.unit)}</td><td>${money(v[1], data.y.unit)}</td>${sized ? `<td>${v[2] == null ? "–" : fmtN(v[2])}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
  }
  function setPeriod(i, announce) {
    f = Math.max(0, Math.min(N - 1, i));
    draw();
    if (announce) live.textContent = data.periods[Math.round(f)];
  }
  function frame(ts) {
    if (!playing) return;
    const dt = lastTs ? ts - lastTs : 0;
    lastTs = ts;
    f = Math.min(N - 1, f + dt / msPer);
    draw();
    if (f >= N - 1) return pause();
    raf = requestAnimationFrame(frame);
  }
  function play() {
    if (playing) return;
    if (f >= N - 1) f = 0;
    playing = true;
    btn.textContent = "❚❚ Pause"; btn.setAttribute("aria-label", "Pause"); btn.setAttribute("aria-pressed", "true");
    if (reduce) {
      // Reduced motion: step one period at a time, no tweening.
      const tick = () => { if (!playing) return; setPeriod(Math.round(f) + 1); if (f >= N - 1) return pause(); stepTimer = setTimeout(tick, Math.max(700, msPer * 2)); };
      stepTimer = setTimeout(tick, Math.max(700, msPer * 2));
    } else { lastTs = 0; raf = requestAnimationFrame(frame); }
  }
  function pause() {
    playing = false;
    cancelAnimationFrame(raf); clearTimeout(stepTimer);
    f = Math.round(f);
    btn.textContent = "▶ Play"; btn.setAttribute("aria-label", "Play"); btn.setAttribute("aria-pressed", "false");
    draw();
    live.textContent = `Paused at ${data.periods[Math.round(f)]}`;
  }
  btn.addEventListener("click", () => (playing ? pause() : play()));
  range.addEventListener("input", () => { if (playing) pause(); setPeriod(Number(range.value), true); });
  root.querySelectorAll("input[data-axis]").forEach((cb) => cb.addEventListener("change", () => { scale[cb.dataset.axis] = cb.checked ? "log" : "linear"; build(); }));
  plot.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Spacebar") { e.preventDefault(); playing ? pause() : play(); return; }
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (step) { e.preventDefault(); if (playing) pause(); setPeriod(Math.round(f) + step, true); return; }
    if (e.key === "Home" || e.key === "End") { e.preventDefault(); if (playing) pause(); setPeriod(e.key === "Home" ? 0 : N - 1, true); }
  });
  const ro = new ResizeObserver(() => { if (Math.round(plot.clientWidth) !== W) build(); });
  ro.observe(plot);
  build();
  if (opts.autoplay !== false && !reduce) setTimeout(play, 600);
  return {
    destroy() { pause(); ro.disconnect(); },
    setPeriod, play, pause,
    get playing() { return playing; },
    get period() { return Math.round(f); },
    reducedMotion: reduce,
  };
}

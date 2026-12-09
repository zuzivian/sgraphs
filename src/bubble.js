// Animated bubble chart (Gapminder-style), vanilla SVG, no dependencies.
// data: { periods: [...labels], entities: [{ id, label, values: [[x, y, size?] | null, ...] }],
//         x: { label, unit, scale }, y: { label, unit, scale }, guides?: [{ kind: "yield" | "ratio", value, label }],
//         size: { constant: true } | { constant: false, label, unit, max } }
// When sized, bubble AREA is proportional to the size value (radius ∝ √value).
import { reducedMotion, onMotionChange } from "./motion.js";
import { periodMs, playhead, approach, MOTION } from "./motiontokens.js";
import { niceTicks, formatNumber } from "./parse.js";
import { scrollCue } from "./scrollcue.js";
import { mountCompare } from "./compare.js";
import { deltaText } from "./delta.js";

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
 * Greedy label placement. items: [{ id, x, y, r, w, h, priority, force }]: a label is tried to the
 * right of its bubble, then to the left. Forced labels (highlighted / hovered) go first and always
 * stay; the rest go largest-priority first and are dropped when they would overlap a placed label
 * or leave `bounds`, or once `max` unforced labels are placed. Returns Map(id -> { x, y, anchor }).
 * Pure; exported for tests.
 */
export function placeLabels(items, { bounds = null, max = Infinity, obstacles = [] } = {}) {
  const placed = obstacles.slice(), out = new Map();
  const hit = (b) => placed.some((p) => b.x0 < p.x1 && b.x1 > p.x0 && b.y0 < p.y1 && b.y1 > p.y0);
  const inside = (b) => !bounds || (b.x0 >= bounds.x0 && b.x1 <= bounds.x1 && b.y0 >= bounds.y0 && b.y1 <= bounds.y1);
  const order = items.slice().sort((a, b) => (b.force ? 1 : 0) - (a.force ? 1 : 0) || b.priority - a.priority || String(a.id).localeCompare(String(b.id)));
  let free = 0;
  for (const it of order) {
    if (!it.force && free >= max) continue;
    const gap = 3, y0 = it.y - it.h / 2;
    const right = { x0: it.x + it.r + gap, x1: it.x + it.r + gap + it.w, y0, y1: y0 + it.h, anchor: "start", tx: it.x + it.r + gap };
    const left = { x0: it.x - it.r - gap - it.w, x1: it.x - it.r - gap, y0, y1: y0 + it.h, anchor: "end", tx: it.x - it.r - gap };
    const pick = [right, left].find((b) => !hit(b) && inside(b)) || (it.force ? right : null);
    if (!pick) continue;
    placed.push(pick);
    out.set(it.id, { x: pick.tx, y: it.y, anchor: pick.anchor });
    if (!it.force) free++;
  }
  return out;
}
/** Highlight state <-> URL params (?hl=punggol,bishan&group=east). Pure; exported for tests. */
export function decodeHighlight(params, data) {
  const ids = new Map((data.entities || []).map((e) => [String(e.id).toLowerCase(), e.id]));
  const groups = new Set((data.groups?.items || []).map((g) => g.id));
  const list = (k) => String(params.get(k) || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  return { hl: [...new Set(list("hl").map((x) => ids.get(x)).filter(Boolean))].slice(0, 3), groups: list("group").filter((g) => groups.has(g)) };
}
export function encodeHighlight(params, { hl = [], groups = [] }) {
  const p = new URLSearchParams(params);
  hl.length ? p.set("hl", hl.map((x) => String(x).toLowerCase()).join(",")) : p.delete("hl");
  groups.length ? p.set("group", groups.join(",")) : p.delete("group");
  return p;
}
export const HIGHLIGHT_COLOURS = ["#1b2326", "#b83a4b", "#6a4ce2"];

/**
 * Mount the chart into `root`. Returns { destroy, setPeriod, play, pause, highlight }.
 * opts: { autoplay = true, msPerPeriod = 450, describe, state: { hl, groups }, onState(state) }
 */
export function mountBubble(root, data, opts = {}) {
  const reduce = () => reducedMotion();
  // One period = one calm eased step (motiontokens, by grain).
  const msPer = opts.msPerPeriod ?? periodMs(data.periods);
  const head = playhead({ N: data.periods.length, stepMs: msPer });
  const N = data.periods.length;
  let moving = false, lastPos = new Map(), autoT = 0, target = null, chaseRaf = 0, lastI = -1; // moving: a caller is gliding; lastPos: bubble centres for touch taps; autoT: pending autoplay
  let f = 0, playing = false, raf = 0, lastTs = 0, stepTimer = 0;
  let hovered = null;
  // Highlighted entities (max 3, each its own colour) and legend groups; both shareable via URL.
  const byId = new Map(data.entities.map((e) => [e.id, e]));
  let hl = (opts.state?.hl || []).filter((id) => byId.has(id)).slice(0, 3);
  let groupsOn = new Set(opts.state?.groups || []);
  const groupItems = data.groups?.items || [];
  const groupIndex = new Map(groupItems.map((g, k) => [g.id, k]));
  const colourOf = (e) => (e.group === "other" ? "var(--ink-3)" : groupIndex.has(e.group) ? `var(--series-${(groupIndex.get(e.group) % 8) + 1})` : "var(--series-1)");
  const emit = () => opts.onState?.({ hl: hl.slice(), groups: [...groupsOn] });
  function toggleHl(id) {
    hl = hl.includes(id) ? hl.filter((x) => x !== id) : [...hl, id].slice(-3);
    renderTools(); draw(); emit();
  }
  /** Replace the highlighted entities (max 3) from outside, e.g. Poke the chart's quick picks. */
  function setHighlight(ids) {
    hl = [...new Set(ids)].filter((id) => byId.has(id)).slice(-3);
    renderTools(); draw(); emit();
  }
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
    <div class="bubble-tools">
      <label class="hl-pick">Highlight ${esc((opts.entityLabel || "item").toLowerCase())}
        <input type="search" list="hl-list-${opts.id || "b"}" placeholder="Type a name" autocomplete="off"></label>
      <datalist id="hl-list-${opts.id || "b"}">${data.entities.map((e) => `<option value="${esc(e.label)}"></option>`).join("")}</datalist>
      <span class="hl-chips" aria-live="polite"></span>
      <div class="group-legend" role="group" aria-label="${esc(data.groups?.label || "Colour")}"></div>
    </div>
    <div class="bubble-plot" tabindex="0" role="group" aria-label="${esc(opts.describe || "Animated bubble chart")}. Space plays or pauses; left and right arrows step; Home and End jump."></div>
    <p class="sr-only" aria-live="polite" data-live></p>
    <div class="tooltip" aria-hidden="true"></div>
    <details class="table-view"><summary>Data for this period</summary><div class="bubble-table"></div></details>`;
  const plot = root.querySelector(".bubble-plot"), btn = root.querySelector(".play"), range = root.querySelector("input[type=range]");
  const out = root.querySelector(".period-out"), tip = root.querySelector(".tooltip"), live = root.querySelector("[data-live]");
  const pick = root.querySelector(".hl-pick input"), chips = root.querySelector(".hl-chips"), legend = root.querySelector(".group-legend");
  scrollCue(legend);
  // Compare two moments (opts.compare = { at, onChange(a) }): ghosts of every bubble at A, a link
  // from A to now for the highlighted ones, and the change in a line under the controls.
  const compare = opts.compare ? mountCompare(root.querySelector(".bubble-controls"), {
    labels: data.periods, at: opts.compare.at ?? -1,
    current: () => Math.round(target ?? f),
    onChange: (a) => { opts.compare.onChange?.(a); drawGhosts(); draw(); },
    swap: (to) => scrubTo(to),
    announce: (t) => { live.textContent = t; },
  }) : null;
  pick.addEventListener("change", () => {
    const e = data.entities.find((x) => x.label.toLowerCase() === pick.value.trim().toLowerCase());
    if (e && !hl.includes(e.id)) toggleHl(e.id);
    pick.value = "";
  });
  function renderTools() {
    chips.innerHTML = hl.map((id, k) => `<button type="button" class="chip hl-chip" data-id="${esc(id)}" style="--hl:${HIGHLIGHT_COLOURS[k]}" aria-label="Remove highlight: ${esc(byId.get(id).label)}"><span class="hl-dot" aria-hidden="true"></span>${esc(byId.get(id).label)} <span aria-hidden="true">×</span></button>`).join("") +
      (hl.length ? `<button type="button" class="btn small hl-clear">Clear</button>` : "");
    chips.querySelectorAll(".hl-chip").forEach((b) => b.addEventListener("click", () => toggleHl(b.dataset.id)));
    chips.querySelector(".hl-clear")?.addEventListener("click", () => { hl = []; renderTools(); draw(); emit(); });
    legend.innerHTML = groupItems.length
      ? `<span class="legend-title">${esc(data.groups.label)}:</span>` + groupItems.map((g) => `<button type="button" class="legend-item" data-group="${esc(g.id)}" aria-pressed="${groupsOn.has(g.id)}"><span class="swatch" style="--c:${g.id === "other" ? "var(--ink-3)" : `var(--series-${(groupIndex.get(g.id) % 8) + 1})`}" aria-hidden="true"></span>${esc(g.label)}</button>`).join("") +
        (data.groups.unmapped?.length ? `<span class="note">Not mapped: ${esc(data.groups.unmapped.join(", "))}</span>` : "")
      : `<span class="note">One colour: no category in this data groups the ${esc((opts.entityLabel || "item").toLowerCase())}s.</span>`;
    legend.querySelectorAll(".legend-item").forEach((b) => b.addEventListener("click", () => {
      const g = b.dataset.group; groupsOn.has(g) ? groupsOn.delete(g) : groupsOn.add(g); renderTools(); draw(); emit();
    }));
  }
  renderTools();

  // Fixed domains across ALL periods so movement means change, not rescaling.
  const all = data.entities.flatMap((e) => e.values.filter(Boolean));
  const ext = (i) => [Math.min(...all.map((v) => v[i])), Math.max(...all.map((v) => v[i]))];
  const [x0, x1] = ext(0), [y0, y1] = ext(1);

  let W = 0, H = 0, svg, X, Y, M, circles = new Map(), trail, trailDots, bgLabel, rMax = 26, orderAt = -1, guideBoxes = [], ghostLayer = null, linkLayer = null;
  let labelLayer, labels = new Map(), narrowLabels = false, plotBounds = null, frameNo = 0, lastPlace = null;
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
    H = (opts.compact ? (narrow ? 300 : 420) : narrow ? 360 : 460) + (sized ? 2 * rMax + 30 : 0);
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
    guideBoxes = [];
    for (const gd of data.guides || []) {
      // yield: rent = yield × price / 12; ratio: y = value × x (e.g. 1 = balanced trade).
      const fy = gd.kind === "yield" ? (px) => (gd.value * px) / 12 : gd.kind === "ratio" ? (px) => gd.value * px : null;
      if (!fy) continue;
      const pts = []; for (let i = 0; i <= 40; i++) { const px = x0 * 0.5 + ((x1 * 1.5 - x0 * 0.5) * i) / 40; if (fy(px) > 0) pts.push(`${X(px).toFixed(1)},${Y(fy(px)).toFixed(1)}`); }
      el("polyline", { points: pts.join(" "), class: "guide" }, guides);
      // label at the right edge where the line is inside the plot
      // Label at the last point of the line still inside the plot (right edge or top edge).
      let lab = null;
      for (let i = 40; i >= 0 && !lab; i--) { const px = x0 * 0.5 + ((x1 * 1.5 - x0 * 0.5) * i) / 40, py = fy(px); if (py > 0 && X(px) <= M.l + iw && Y(py) >= M.t + 12 && Y(py) <= M.t + ih) lab = [X(px), Y(py)]; }
      // In the left half of the plot the label runs rightwards from the line, so it never clips.
      if (lab) {
        const w = gd.label.length * 6.4, left = lab[0] + 6 + w <= M.l + iw || lab[0] - 4 - w < M.l, tx = lab[0] + (left ? 6 : -4), ty = lab[1] + (left ? 4 : -6);
        el("text", { x: tx, y: ty, "text-anchor": left ? "start" : "end", class: "guide-label" }, guides).textContent = gd.label;
        // Bubble names keep clear of guide labels ("4% gross yield"), so the two never print over each other.
        guideBoxes.push({ x0: left ? tx : tx - w, x1: left ? tx + w : tx, y0: ty - 10, y1: ty + 3 });
      }
    }
    ghostLayer = el("g", { class: "cmp-ghosts", "aria-hidden": "true" }, svg);
    linkLayer = el("g", { class: "cmp-links", "aria-hidden": "true" }, svg);
    trail = el("g", { class: "trails" }, svg);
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
      const c = el("circle", { r, class: "bubble", tabindex: 0, role: "button", "data-id": e.id, style: `--c:${colourOf(e)}`, ...(e.group ? { "data-group": e.group } : {}) }, svg);
      c.addEventListener("pointerenter", () => { hovered = e; draw(); showTip(e, c); });
      c.addEventListener("pointerleave", () => { hovered = null; tip.style.display = "none"; draw(); });
      c.addEventListener("focus", () => { hovered = e; draw(); showTip(e, c); });
      c.addEventListener("blur", () => { hovered = null; tip.style.display = "none"; draw(); });
      c.addEventListener("click", () => toggleHl(e.id));
      c.addEventListener("keydown", (ev) => { if (ev.key === "Enter") { ev.preventDefault(); toggleHl(e.id); } });
      circles.set(e.id, { c, e });
    }
    labelLayer = el("g", { class: "bubble-labels", "aria-hidden": "true" }, svg);
    drawGhosts();
    labels = new Map(data.entities.map((e) => [e.id, el("text", { class: "bubble-label", dy: "0.32em" }, labelLayer)]));
    labels.forEach((t, id) => { t.textContent = byId.get(id).label; });
    narrowLabels = narrow;
    plotBounds = { x0: M.l, x1: W - M.r, y0: M.t, y1: H - M.b };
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
  /** Moment A: an outline of every bubble where it was then (redrawn when A or the scales change). */
  function drawGhosts() {
    if (!ghostLayer) return;
    ghostLayer.innerHTML = "";
    const A = compare?.a ?? -1;
    if (A < 0) return;
    for (const e of data.entities) {
      const v = e.values[A];
      if (!v) continue;
      const r = sized ? radiusFor(v[2], data.size.max, rMax) ?? 4 : 6;
      el("circle", { cx: X(v[0]).toFixed(1), cy: Y(v[1]).toFixed(1), r: r.toFixed(1), class: "bubble-ghost cmp-ghost", "data-id": e.id }, ghostLayer);
    }
  }
  function compareLine(A, i) {
    const head = `<b>${esc(data.periods[A])} → ${esc(data.periods[i])}</b>`;
    if (A === i) return `${head}: move the timeline to compare with moment A.`;
    if (!hl.length) return `${head}: outlines show where each ${esc((opts.entityLabel || "item").toLowerCase())} was at moment A. Tap one to see its change.`;
    return `${head}: ` + hl.map((id) => {
      const e = byId.get(id), a = e.values[A], b = e.values[i];
      if (!a || !b) return `${esc(e.label)} has no figure for one of them`;
      return `${esc(e.label)}: ${esc(data.x.label.toLowerCase())} ${esc(deltaText(a[0], b[0], data.x.unit, (v) => money(v, data.x.unit)))}; ${esc(data.y.label.toLowerCase())} ${esc(deltaText(a[1], b[1], data.y.unit, (v) => money(v, data.y.unit)))}`;
    }).join(" · ");
  }
  function draw() {
    const i = Math.round(f);
    if (sized && i !== orderAt && !(document.activeElement instanceof SVGCircleElement && svg.contains(document.activeElement))) {
      // Big bubbles behind small ones, so none is hidden.
      orderAt = i;
      const parent = [...circles.values()][0]?.c.parentNode;
      [...circles.values()].sort((a, b) => (b.e.values[i]?.[2] ?? 0) - (a.e.values[i]?.[2] ?? 0)).forEach(({ c }) => parent.insertBefore(c, labelLayer));
    }
    bgLabel.textContent = data.periods[Math.floor(f)];
    const focus = hl.length || groupsOn.size;
    const isOn = (e) => hl.includes(e.id) || (groupsOn.size && groupsOn.has(e.group));
    const pos = new Map();
    lastPos = pos;
    for (const { c, e } of circles.values()) {
      const v = valueAt(e.values, f);
      if (!v) { c.setAttribute("visibility", "hidden"); continue; }
      c.setAttribute("visibility", "visible");
      const cx = X(v[0]), cy = Y(v[1]);
      c.setAttribute("cx", cx.toFixed(1)); c.setAttribute("cy", cy.toFixed(1));
      let rr = Number(c.getAttribute("r"));
      if (sized) {
        const rs = radiusFor(v[2], data.size.max, rMax);
        rr = rs ?? 4;
        c.setAttribute("r", rr.toFixed(1));
        c.classList.toggle("nocount", rs == null);
      }
      pos.set(e.id, { x: cx, y: cy, r: rr, size: sized ? v[2] ?? 0 : 0 });
      const k = hl.indexOf(e.id);
      c.classList.toggle("active", e === hovered || k >= 0);
      c.style.setProperty("--ring", k >= 0 ? HIGHLIGHT_COLOURS[k] : "var(--ink)");
      c.classList.toggle("dim", Boolean(focus ? !isOn(e) && e !== hovered : hovered && e !== hovered));
      const vi = e.values[i];
      const ariaKey = `${i}|${k}`;
      if (c.__aria !== ariaKey) { c.__aria = ariaKey; c.setAttribute("aria-label", vi ? `${e.label}, ${data.periods[i]}: ${data.x.label} ${money(vi[0], data.x.unit)}, ${data.y.label} ${money(vi[1], data.y.unit)}${sized ? `, ${data.size.label} ${vi[2] == null ? "not available" : fmtN(vi[2])}` : ""}${e.group && groupIndex.has(e.group) ? `, ${groupItems[groupIndex.get(e.group)].label}` : ""}${k >= 0 ? ", highlighted" : ""}` : `${e.label}: no data for ${data.periods[i]}`); }
    }
    // Labels: every frame when paused or stepping; every 3rd frame while tweening.
    if (!(playing || moving) || reduce() || frameNo++ % 3 === 0 || !lastPlace) {
      const items = [];
      for (const [id, p] of pos) {
        const e = byId.get(id), t = labels.get(id);
        // Label text never changes: measure it once (measuring forces layout).
        const w = t.__w ??= t.getComputedTextLength?.() || e.label.length * 6.2;
        items.push({ id, x: p.x, y: p.y, r: p.r, w: w + 2, h: 14, priority: sized ? p.size : -p.y, force: hl.includes(id) || e === hovered });
      }
      // Highlighted bubbles are obstacles: other labels never sit on top of them.
      // Guide labels too.
      const obstacles = [...guideBoxes, ...hl.map((id) => pos.get(id)).filter(Boolean).map((p) => ({ x0: p.x - p.r, x1: p.x + p.r, y0: p.y - p.r, y1: p.y + p.r }))];
      // With marks pinned, fewer other names compete with theirs (and those are dimmed).
      const max = hl.length ? (narrowLabels ? 3 : 10) : narrowLabels ? 6 : Infinity;
      lastPlace = placeLabels(items, { bounds: plotBounds, max, obstacles });
    }
    for (const [id, t] of labels) {
      const p = pos.get(id), at = lastPlace.get(id);
      if (!p || !at) { t.setAttribute("visibility", "hidden"); continue; }
      // While tweening between placements, follow the bubble.
      const dx = at.anchor === "start" ? p.r + 3 : -(p.r + 3);
      t.setAttribute("visibility", "visible");
      t.setAttribute("x", (p.x + dx).toFixed(1)); t.setAttribute("y", p.y.toFixed(1));
      t.setAttribute("text-anchor", at.anchor);
      const k = hl.indexOf(id);
      t.classList.toggle("on", k >= 0 || byId.get(id) === hovered);
      t.style.setProperty("--ring", k >= 0 ? HIGHLIGHT_COLOURS[k] : "var(--ink)");
      t.classList.toggle("dim", Boolean(focus && !isOn(byId.get(id)) && byId.get(id) !== hovered));
    }
    // Trails: one per highlighted entity in its colour, plus the hovered one.
    trail.innerHTML = ""; trailDots.innerHTML = "";
    const trailFor = [...hl.map((id, k) => [byId.get(id), HIGHLIGHT_COLOURS[k]]), ...(hovered && !hl.includes(hovered.id) ? [[hovered, "var(--accent)"]] : [])];
    for (const [t, colour] of trailFor) {
      const pts = [];
      for (let k = 0; k <= Math.floor(f); k++) { const v = t.values[k]; if (v) { pts.push(`${X(v[0]).toFixed(1)},${Y(v[1]).toFixed(1)}`); el("circle", { cx: X(v[0]).toFixed(1), cy: Y(v[1]).toFixed(1), r: 2.5, style: `fill:${colour}` }, trailDots); } }
      const cur = valueAt(t.values, f); if (cur) pts.push(`${X(cur[0]).toFixed(1)},${Y(cur[1]).toFixed(1)}`);
      el("polyline", { points: pts.join(" "), class: "trail", fill: "none", "data-id": t.id, style: `stroke:${colour}` }, trail);
    }
    const shown = target != null ? Math.round(target) : i; // while chasing, the slider shows where it's going
    // Moment A: link each highlighted bubble from where it was then to where it is now.
    const A = compare?.a ?? -1;
    if (linkLayer) {
      linkLayer.innerHTML = "";
      if (A >= 0) for (const [k, id] of hl.entries()) {
        const a = byId.get(id).values[A], p = pos.get(id);
        if (!a || !p) continue;
        el("line", { x1: X(a[0]).toFixed(1), y1: Y(a[1]).toFixed(1), x2: p.x.toFixed(1), y2: p.y.toFixed(1), class: "cmp-link", style: `stroke:${HIGHLIGHT_COLOURS[k]}` }, linkLayer);
      }
      ghostLayer?.querySelectorAll(".bubble-ghost").forEach((g) => g.classList.toggle("on", hl.includes(g.dataset.id)));
    }
    compare?.setDelta(A >= 0 ? compareLine(A, i) : "");
    range.value = String(shown);
    range.setAttribute("aria-valuetext", data.periods[shown]);
    out.textContent = data.periods[i];
    renderTable(i);
    if (i !== lastI) { lastI = i; opts.onPeriod?.(i); }
  }
  let tableAt = -1;
  function renderTable(i) {
    if (i === tableAt) return;
    tableAt = i;
    const rows = data.entities.map((e) => [e, e.values[i]]).filter(([, v]) => v).sort((a, b) => b[1][0] - a[1][0]);
    root.querySelector(".bubble-table").innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Values for ${esc(data.periods[i])}"><table><thead><tr><th scope="col">${esc(opts.entityLabel || "Name")}</th><th scope="col">${esc(data.x.label)}</th><th scope="col">${esc(data.y.label)}</th>${sized ? `<th scope="col">${esc(data.size.label)}</th>` : ""}</tr></thead><tbody>${rows.map(([e, v]) => `<tr><th scope="row">${esc(e.label)}</th><td>${money(v[0], data.x.unit)}</td><td>${money(v[1], data.y.unit)}</td>${sized ? `<td>${v[2] == null ? "–" : fmtN(v[2])}</td>` : ""}</tr>`).join("")}</tbody></table></div>`;
  }
  // moving: a caller is gliding (e.g. the walk-through), so draw like playback.
  function setPeriod(i, announce, glide = false) {
    stopChase();
    f = Math.max(0, Math.min(N - 1, i));
    moving = glide;
    draw();
    if (announce) live.textContent = data.periods[Math.round(f)];
  }
  function stopChase() { cancelAnimationFrame(chaseRaf); chaseRaf = 0; target = null; }
  /** Scrubbing (slider, arrow keys, callers): ease to period i (reduced motion: jump). */
  function scrubTo(i) {
    const t = Math.max(0, Math.min(N - 1, i));
    if (playing) pause();
    if (reduce()) return setPeriod(Math.round(t), true);
    target = t;
    if (chaseRaf) return;
    let ts0 = 0;
    const vmax = (N - 1) / MOTION.scrubFullMs;
    const step = (ts) => {
      const dt = ts0 ? Math.min(64, ts - ts0) : 16;
      ts0 = ts;
      f = approach(f, target, dt, { vmax });
      if (f === target) { chaseRaf = 0; target = null; moving = false; draw(); live.textContent = data.periods[Math.round(f)]; return; }
      moving = true;
      draw();
      chaseRaf = requestAnimationFrame(step);
    };
    chaseRaf = requestAnimationFrame(step);
  }
  function frame(ts) {
    if (!playing) return;
    const dt = lastTs ? Math.min(100, ts - lastTs) : 0;
    lastTs = ts;
    f = head.advance(dt);
    draw();
    if (f >= N - 1) return pause();
    raf = requestAnimationFrame(frame);
  }
  function play() {
    if (playing) return;
    stopChase();
    if (f >= N - 1) f = 0;
    playing = true;
    btn.textContent = "❚❚ Pause"; btn.setAttribute("aria-label", "Pause"); btn.setAttribute("aria-pressed", "true");
    if (reduce()) {
      // Reduced motion: step one period at a time, no tweening.
      const tick = () => { if (!playing) return; setPeriod(Math.round(f) + 1); if (f >= N - 1) return pause(); stepTimer = setTimeout(tick, Math.max(700, msPer)); };
      stepTimer = setTimeout(tick, Math.max(700, msPer));
    } else { lastTs = 0; head.reset(f); raf = requestAnimationFrame(frame); }
  }
  function pause() {
    clearTimeout(autoT); // a pause (e.g. the walk-through taking over) also cancels a pending autoplay
    playing = false;
    cancelAnimationFrame(raf); clearTimeout(stepTimer);
    f = Math.round(f);
    btn.textContent = "▶ Play"; btn.setAttribute("aria-label", "Play"); btn.setAttribute("aria-pressed", "false");
    draw();
    live.textContent = `Paused at ${data.periods[Math.round(f)]}`;
  }
  btn.addEventListener("click", () => (playing ? pause() : play()));
  // Touch: bubbles keep their true sizes, so a tap picks the nearest bubble within 22 px
  // (a 44 px target for even the smallest one).
  plot.addEventListener("pointerup", (ev) => {
    if (ev.pointerType === "mouse" || ev.target.closest?.("circle")) return;
    const ctm = svg?.getScreenCTM?.();
    if (!ctm) return;
    const pt = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(ctm.inverse());
    let best = null, bd = 22;
    for (const [id, p] of lastPos) { const dd = Math.hypot(p.x - pt.x, p.y - pt.y) - p.r; if (dd < bd) { bd = dd; best = id; } }
    if (best) toggleHl(best);
  });
  range.addEventListener("input", () => { if (playing) pause(); scrubTo(Number(range.value)); });
  root.querySelectorAll("input[data-axis]").forEach((cb) => cb.addEventListener("change", () => { scale[cb.dataset.axis] = cb.checked ? "log" : "linear"; build(); }));
  plot.addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Spacebar") { e.preventDefault(); playing ? pause() : play(); return; }
    const step = { ArrowRight: 1, ArrowLeft: -1, ArrowUp: 1, ArrowDown: -1 }[e.key];
    if (step) { e.preventDefault(); if (playing) pause(); scrubTo(Math.round(target ?? f) + step); return; }
    if (e.key === "Home" || e.key === "End") { e.preventDefault(); if (playing) pause(); scrubTo(e.key === "Home" ? 0 : N - 1); }
  });
  const ro = new ResizeObserver(() => { if (Math.round(plot.clientWidth) !== W) build(); });
  ro.observe(plot);
  build();
  autoT = opts.autoplay !== false && !reduce() ? setTimeout(play, 600) : 0;
  // "Reduce motion" stops a playing chart where it is.
  const offMotion = onMotionChange((off) => { clearTimeout(autoT); if (off && playing) pause(); });
  return {
    destroy() { pause(); stopChase(); ro.disconnect(); offMotion(); clearTimeout(autoT); compare?.destroy(); },
    get compare() { return compare; },
    setPeriod, play, pause, scrubTo, setHighlight,
    get highlight() { return { hl: hl.slice(), groups: [...groupsOn] }; },
    get playing() { return playing; },
    get period() { return Math.round(f); },
    get reducedMotion() { return reduce(); },
  };
}

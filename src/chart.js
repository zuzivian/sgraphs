// Dependency-free SVG charts: time line/column charts and horizontal category bars.
import { niceTicks, formatNumber, formatPeriod } from "./parse.js";

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v);
  parent?.appendChild(n);
  return n;
};
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const fmtY = (v, unit) => (unit === "%" ? `${formatNumber(v)}%` : unit === "S$" ? `S$${formatNumber(v)}` : formatNumber(v));
const fmtTick = (v, unit) => (unit === "%" ? `${formatNumber(v, "compact")}%` : formatNumber(v, "compact"));

/**
 * Render a chart into `root` (a div). Returns a cleanup function.
 * data: output of buildSeries(); opts: { type: 'line'|'bar', yLabel, unit, describe }
 */
export function renderChart(root, data, opts) {
  root.innerHTML = "";
  const ro = new ResizeObserver(() => draw());
  let lastW = 0;
  function draw() {
    const w = Math.round(root.clientWidth);
    if (!w || w === lastW) return;
    lastW = w;
    root.querySelector("svg")?.remove();
    if (data.kind === "category") drawBars(root, data, opts, w);
    else drawTime(root, data, opts, w);
  }
  ro.observe(root);
  draw();
  return () => ro.disconnect();
}

function legend(root, series) {
  if (series.length < 2) return;
  const ul = document.createElement("ul");
  ul.className = "legend";
  ul.setAttribute("aria-label", "Series");
  series.forEach((s, i) => {
    const li = document.createElement("li");
    li.innerHTML = `<span class="swatch" style="background:var(--series-${i + 1})"></span>${esc(s.name)}`;
    ul.appendChild(li);
  });
  root.prepend(ul);
}

function tooltipEl(root) {
  let t = root.querySelector(".tooltip");
  if (!t) {
    t = document.createElement("div");
    t.className = "tooltip";
    t.setAttribute("aria-hidden", "true");
    root.appendChild(t);
  }
  return t;
}

// ---------- time series ----------
function drawTime(root, data, opts, W) {
  if (!root.querySelector(".legend")) legend(root, data.series);
  const narrow = W < 560;
  const H = narrow ? 300 : 400;
  const m = { top: 16, right: data.series.length > 1 && data.series.length <= 4 && !narrow ? 120 : 20, bottom: 36, left: narrow ? 48 : 64 };
  const iw = W - m.left - m.right, ih = H - m.top - m.bottom;

  const xs = [...new Set(data.series.flatMap((s) => s.points.map((p) => p.x)))].sort((a, b) => a - b);
  const ys = data.series.flatMap((s) => s.points.map((p) => p.y));
  const asBars = opts.type === "bar";
  let lo = Math.min(...ys), hi = Math.max(...ys);
  if (asBars || lo > 0 && lo < hi * 0.35) lo = Math.min(0, lo); // bars always start at zero
  const yt = niceTicks(lo, hi, narrow ? 4 : 5);
  const y0 = yt[0], y1 = yt[yt.length - 1];
  const Y = (v) => m.top + ih - ((v - y0) / (y1 - y0 || 1)) * ih;
  const x0 = xs[0], x1 = xs[xs.length - 1];
  const band = asBars ? iw / xs.length : 0;
  const X = asBars
    ? (v) => m.left + xs.indexOf(v) * band + band / 2
    : (v) => m.left + (x1 === x0 ? iw / 2 : ((v - x0) / (x1 - x0)) * iw);

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": opts.describe, class: "chart" });
  root.appendChild(svg);

  // grid + y axis
  const g = el("g", { class: "grid" }, svg);
  for (const t of yt) {
    el("line", { x1: m.left, x2: W - m.right, y1: Y(t), y2: Y(t), class: t === 0 ? "zero" : "" }, g);
    el("text", { x: m.left - 8, y: Y(t), dy: "0.32em", "text-anchor": "end", class: "tick" }, g).textContent = fmtTick(t, opts.unit);
  }
  // x ticks: pick ~N evenly spaced points
  const maxTicks = Math.max(2, Math.floor(iw / (data.grain === "year" ? 48 : 80)));
  const stepI = Math.max(1, Math.ceil(xs.length / maxTicks));
  for (let i = 0; i < xs.length; i += stepI) {
    el("text", { x: X(xs[i]), y: H - m.bottom + 22, "text-anchor": "middle", class: "tick" }, g).textContent = formatPeriod(xs[i], data.grain);
  }

  // marks
  data.series.forEach((s, si) => {
    const color = `var(--series-${si + 1})`;
    if (asBars) {
      const bw = Math.max(1, (band - 2) / data.series.length);
      for (const p of s.points) {
        const bx = X(p.x) - band / 2 + 1 + si * bw;
        const top = Y(Math.max(0, p.y)), bot = Y(Math.min(0, p.y));
        el("rect", { x: bx, y: top, width: Math.max(1, bw - (data.series.length > 1 ? 1 : 2)), height: Math.max(1, bot - top), rx: Math.min(3, bw / 3), fill: color }, svg);
      }
    } else {
      const d = linePath(s.points, X, Y, iw);
      el("path", { d, fill: "none", stroke: color, "stroke-width": 2, "stroke-linejoin": "round", "stroke-linecap": "round" }, svg);
      if (s.points.length <= 40 && iw / s.points.length > 14) for (const p of s.points) el("circle", { cx: X(p.x), cy: Y(p.y), r: 3, fill: color, class: "dot" }, svg);
      // direct end label for <= 4 series on wide screens
      if (data.series.length > 1 && data.series.length <= 4 && !narrow) {
        const lp = s.points[s.points.length - 1];
        el("text", { x: X(lp.x) + 8, y: Y(lp.y), dy: "0.32em", class: "direct" }, svg).textContent = truncate(s.name, 16);
      }
    }
  });

  // crosshair + tooltip, mouse and keyboard
  const cross = el("line", { class: "cross", y1: m.top, y2: m.top + ih, visibility: "hidden" }, svg);
  const hit = el("rect", { x: m.left, y: m.top, width: iw, height: ih, fill: "transparent", tabindex: 0, class: "hit", "aria-label": "Chart: use left and right arrow keys to read values" }, svg);
  const tip = tooltipEl(root);
  const live = root.closest(".chart-wrap")?.querySelector("[data-live]");
  let idx = -1;
  const show = (i, announce) => {
    idx = Math.max(0, Math.min(xs.length - 1, i));
    const xv = xs[idx];
    cross.setAttribute("x1", X(xv)); cross.setAttribute("x2", X(xv)); cross.setAttribute("visibility", "visible");
    const rows = data.series.map((s, si) => {
      const p = s.points.find((q) => q.x === xv);
      return p ? { name: s.name, y: p.y, si } : null;
    }).filter(Boolean);
    const label = formatPeriod(xv, data.grain);
    tip.innerHTML = `<strong>${esc(label)}</strong>` + rows.map((r) =>
      `<div>${data.series.length > 1 ? `<span class="swatch" style="background:var(--series-${r.si + 1})"></span>${esc(truncate(r.name, 28))}: ` : ""}<b>${esc(fmtY(r.y, opts.unit))}</b></div>`).join("");
    tip.style.display = "block";
    const px = (X(xv) / W) * root.clientWidth;
    tip.style.left = `${Math.min(root.clientWidth - tip.offsetWidth - 4, Math.max(4, px + 12))}px`;
    tip.style.top = `${m.top + 8}px`;
    if (announce && live) live.textContent = `${label}: ` + rows.map((r) => `${data.series.length > 1 ? r.name + " " : ""}${fmtY(r.y, opts.unit)}`).join(", ");
  };
  const hide = () => { cross.setAttribute("visibility", "hidden"); tip.style.display = "none"; };
  const nearest = (px) => {
    let best = 0, bd = Infinity;
    xs.forEach((v, i) => { const d = Math.abs(X(v) - px); if (d < bd) { bd = d; best = i; } });
    return best;
  };
  hit.addEventListener("pointermove", (e) => {
    const r = svg.getBoundingClientRect();
    show(nearest(((e.clientX - r.left) / r.width) * W));
  });
  hit.addEventListener("pointerleave", hide);
  hit.addEventListener("focus", () => show(idx < 0 ? xs.length - 1 : idx, true));
  hit.addEventListener("blur", hide);
  hit.addEventListener("keydown", (e) => {
    const k = { ArrowLeft: -1, ArrowRight: 1, Home: -Infinity, End: Infinity }[e.key];
    if (k == null) return;
    e.preventDefault();
    show(k === -Infinity ? 0 : k === Infinity ? xs.length - 1 : idx + k, true);
  });
}

// ---------- categories (horizontal bars) ----------
function drawBars(root, data, opts, W) {
  const s = data.series[0];
  const narrow = W < 560;
  const labelW = Math.min(narrow ? 130 : 240, W * 0.4);
  const row = 28;
  const m = { top: 8, right: 64, bottom: 28, left: labelW + 12 };
  const H = m.top + m.bottom + row * s.points.length;
  const iw = W - m.left - m.right;
  const vals = s.points.map((p) => p.y);
  const xt = niceTicks(Math.min(0, ...vals), Math.max(0, ...vals), narrow ? 3 : 5);
  const a = xt[0], b = xt[xt.length - 1];
  const X = (v) => m.left + ((v - a) / (b - a || 1)) * iw;

  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: "img", "aria-label": opts.describe, class: "chart" });
  root.appendChild(svg);
  const g = el("g", { class: "grid" }, svg);
  for (const t of xt) {
    el("line", { x1: X(t), x2: X(t), y1: m.top, y2: H - m.bottom, class: t === 0 ? "zero" : "" }, g);
    el("text", { x: X(t), y: H - m.bottom + 18, "text-anchor": "middle", class: "tick" }, g).textContent = fmtTick(t, opts.unit);
  }
  s.points.forEach((p, i) => {
    const y = m.top + i * row;
    const x = X(Math.min(0, p.y)), w = Math.abs(X(p.y) - X(0));
    const grp = el("g", { class: "bar", tabindex: 0, role: "listitem", "aria-label": `${p.label}: ${fmtY(p.y, opts.unit)}` }, svg);
    el("title", {}, grp).textContent = `${p.label}: ${fmtY(p.y, opts.unit)}`;
    el("rect", { x: m.left - labelW - 12, y, width: W, height: row, fill: "transparent" }, grp);
    el("text", { x: m.left - 10, y: y + row / 2, dy: "0.32em", "text-anchor": "end", class: "cat" }, grp).textContent = truncate(p.label, narrow ? 18 : 34);
    el("rect", { x, y: y + 5, width: Math.max(1, w), height: row - 10, rx: 3, fill: "var(--series-1)" }, grp);
    el("text", { x: X(Math.max(0, p.y)) + 6, y: y + row / 2, dy: "0.32em", class: "val" }, grp).textContent = fmtTick(p.y, opts.unit);
  });
}

/**
 * SVG path for a line, thinned to at most ~2 vertices per pixel column (keeping each column's
 * min and max), so a long monthly series stays cheap to draw without losing its spikes.
 */
export function linePath(points, X, Y, widthPx) {
  const pts = points.length > widthPx * 2 ? thin(points, X, widthPx) : points;
  return pts.map((p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join("");
}
function thin(points, X, widthPx) {
  const out = [];
  let col = null, lo = null, hi = null, first = null;
  const flush = () => { if (!first) return; const pair = [lo, hi].sort((a, b) => a.x - b.x); out.push(...(lo === hi ? [lo] : pair)); };
  for (const p of points) {
    const c = Math.floor(X(p.x));
    if (c !== col) { flush(); col = c; lo = hi = first = p; continue; }
    if (p.y < lo.y) lo = p;
    if (p.y > hi.y) hi = p;
  }
  flush();
  if (out[out.length - 1] !== points[points.length - 1]) out.push(points[points.length - 1]);
  return out;
}

const truncate = (s, n) => (String(s).length > n ? String(s).slice(0, n - 1) + "…" : String(s));

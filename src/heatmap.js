// Calendar heatmaps (rows = years, columns = months), one per measure, side by side: never two
// measures on one scale. Play reveals the years one by one; the current year is outlined and read
// out in words below.
import { mountTimeline } from "./timeline.js";
import { formatNumber } from "./parse.js";

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v); parent?.appendChild(n); return n; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => { const A = hex(a), B = hex(b); return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(" ")})`; };
// Diverging: blue (cooler) <- grey (average) -> red (warmer). Sequential: one hue, light -> dark.
const DIV = ["#2166ac", "#6ea6d4", "#efefef", "#e58a74", "#b2182b"];
const SEQ = ["#eef4fb", "#b8d3ef", "#6aa1dc", "#2c6cb8", "#0b3a75"];
/** Colour for t in [0, 1] along a stop list. Pure; exported for tests. */
export function ramp(stops, t) {
  const x = Math.max(0, Math.min(1, t)) * (stops.length - 1), i = Math.min(stops.length - 2, Math.floor(x));
  return mix(stops[i], stops[i + 1], x - i);
}
/** Symmetric domain for the diverging scale, rounded up to 0.5. Pure. */
export const divDomain = (values) => { const m = Math.max(0.5, ...values.flat().filter((v) => v != null).map(Math.abs)); return Math.ceil(m * 2) / 2; };

export function mountHeatmap(root, data, opts = {}) {
  const wrap = document.createElement("div");
  root.innerHTML = "";
  root.appendChild(wrap);
  const readout = document.createElement("p"); readout.className = "pyramid-readout"; root.appendChild(readout);
  const tip = document.createElement("div"); tip.className = "tooltip"; tip.setAttribute("aria-hidden", "true"); root.appendChild(tip);
  const table = document.createElement("details"); table.className = "table-view"; table.innerHTML = `<summary>Data for this year</summary><div class="hm-table"></div>`; root.appendChild(table);
  const N = data.periods.length;
  const tl = mountTimeline(wrap, { labels: data.periods, msPerPeriod: opts.msPerPeriod, autoplay: opts.autoplay, onPeriod: opts.onPeriod, start: opts.start ?? 0, describe: opts.describe || "Calendar heatmap" });
  const scales = data.panels.map((p) => {
    if (p.scale === "diverging") { const d = divDomain(p.values); return { color: (v) => ramp(DIV, (v + d) / (2 * d)), lo: -d, hi: d, stops: DIV, fmt: (v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}` }; }
    const hi = Math.max(...p.values.flat().filter((v) => v != null));
    const top = Math.ceil(hi / 100) * 100;
    return { color: (v) => ramp(SEQ, v / top), lo: 0, hi: top, stops: SEQ, fmt: (v) => formatNumber(Math.round(v)) };
  });
  let W = 0, parts = null, tableAt = -1;
  function build() {
    W = Math.round(tl.plot.clientWidth) || 600;
    const stack = W < 640, gap = 28, yl = 34, T = stack ? 48 : 34; // T: top of the grid (two-line titles when stacked)
    const pw = stack ? W - yl : (W - yl * 2 - gap) / 2;
    const cw = pw / 12, ch = Math.max(5, Math.min(11, Math.floor((stack ? 300 : 420) / N)));
    const ph = T + N * ch + 56;
    const H = stack ? ph * 2 + 8 : ph;
    tl.plot.innerHTML = "";
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "chart heatmap-svg", role: "img", "aria-label": opts.describe || "" }, tl.plot);
    const panels = data.panels.map((p, pi) => {
      const ox = stack ? yl : yl + pi * (pw + yl + gap), oy = stack ? pi * (ph + 8) : 0;
      const g = el("g", { transform: `translate(${ox},${oy})` }, svg);
      const title = el("text", { x: stack ? -yl : 0, y: 12, class: "axis-label" }, g);
      if (stack) {
        // Wrap the title by words to the width available (about 6.6 px per character).
        const max = Math.max(16, Math.floor(W / 6.6)), lines = [""];
        for (const w of `${p.label} (${p.unit})`.split(" ")) { if ((lines.at(-1) + " " + w).trim().length > max) lines.push(w); else lines[lines.length - 1] = (lines.at(-1) + " " + w).trim(); }
        lines.slice(0, 2).forEach((l, k) => { el("tspan", { x: -yl, dy: k ? "1.2em" : null }, title).textContent = l; });
      }
      else title.textContent = `${p.label} (${p.unit})`;
      data.months.forEach((m, k) => { if (!stack || k % 2 === 0) el("text", { x: k * cw + cw / 2, y: T - 6, "text-anchor": "middle", class: "tick" }, g).textContent = m; });
      const rows = [];
      for (let i = 0; i < N; i++) {
        const y = T + i * ch;
        if (i % 5 === 0 || i === N - 1) el("text", { x: -6, y: y + ch / 2, dy: "0.32em", "text-anchor": "end", class: "tick" }, g).textContent = data.periods[i];
        const cells = p.values[i].map((v, k) => el("rect", { x: k * cw + 0.5, y: y + 0.5, width: Math.max(1, cw - 1), height: Math.max(1, ch - 1), fill: v == null ? "transparent" : scales[pi].color(v), class: v == null ? "hm-cell empty" : "hm-cell" }, g));
        rows.push(cells);
      }
      const mark = el("rect", { x: -1, width: 12 * cw + 2, height: ch + 1, class: "hm-current" }, g);
      // Colour legend.
      const ly = T + N * ch + 14, lw = Math.min(12 * cw, 220);
      const grad = el("linearGradient", { id: `hm-grad-${opts.id || "h"}-${pi}` }, el("defs", {}, g));
      scales[pi].stops.forEach((c, k) => el("stop", { offset: `${(k / (scales[pi].stops.length - 1)) * 100}%`, "stop-color": c }, grad));
      el("rect", { x: 0, y: ly, width: lw, height: 10, fill: `url(#hm-grad-${opts.id || "h"}-${pi})`, rx: 2 }, g);
      el("text", { x: 0, y: ly + 24, class: "tick" }, g).textContent = `${scales[pi].fmt(scales[pi].lo)} ${p.unit}`;
      el("text", { x: lw, y: ly + 24, "text-anchor": "end", class: "tick" }, g).textContent = `${scales[pi].fmt(scales[pi].hi)} ${p.unit}`;
      if (p.scale === "diverging") el("text", { x: lw / 2, y: ly + 24, "text-anchor": "middle", class: "tick" }, g).textContent = "average";
      g.addEventListener("pointermove", (ev) => {
        const pt = svg.createSVGPoint(); pt.x = ev.clientX; pt.y = ev.clientY;
        const loc = pt.matrixTransform(g.getScreenCTM().inverse());
        const k = Math.floor(loc.x / cw), i = Math.floor((loc.y - T) / ch);
        if (k < 0 || k > 11 || i < 0 || i >= N || i > tl.period) { tip.style.display = "none"; return; }
        const v = p.values[i][k], raw = p.raw?.[i][k];
        tip.innerHTML = `<strong>${esc(data.months[k])} ${esc(data.periods[i])}</strong><div>${v == null ? "no figure" : p.scale === "diverging" ? `<b>${scales[pi].fmt(v)} ${p.unit}</b> vs average${raw != null ? ` (${raw.toFixed(1)} ${p.unit})` : ""}` : `<b>${scales[pi].fmt(v)} ${p.unit}</b>`}</div>`;
        tip.style.display = "block";
        const rb = root.getBoundingClientRect();
        tip.style.left = `${Math.min(rb.width - tip.offsetWidth - 4, Math.max(4, ev.clientX - rb.left + 12))}px`;
        tip.style.top = `${Math.max(4, ev.clientY - rb.top - tip.offsetHeight - 10)}px`;
      });
      g.addEventListener("pointerleave", () => { tip.style.display = "none"; });
      return { rows, mark, ch, T };
    });
    return { panels };
  }
  tl.onDraw((f) => {
    if (!W || !parts) parts = build();
    const cur = Math.round(f), base = Math.floor(f), frac = f - base;
    for (const { rows, mark, ch, T } of parts.panels) {
      rows.forEach((cells, i) => {
        const op = i <= base ? 1 : i === base + 1 ? frac : 0, show = op > 0 ? "visible" : "hidden";
        if (cells[0].getAttribute("visibility") !== show) cells.forEach((c) => c.setAttribute("visibility", show));
        const o = op.toFixed(2);
        if (cells[0].getAttribute("opacity") !== o) cells.forEach((c) => c.setAttribute("opacity", o));
      });
      // The year marker glides with the playhead.
      mark.setAttribute("transform", `translate(0 ${((f - cur) * ch).toFixed(2)})`);
      mark.setAttribute("y", T + cur * ch - 0.5);
    }
    const t = data.panels.find((p) => p.id === "temp"), r = data.panels.find((p) => p.id === "rain");
    const tv = t.raw[cur].filter((v) => v != null), rv = r.values[cur].filter((v) => v != null);
    const partial = tv.length < 12 || rv.length < 12;
    const avgAnom = t.values[cur].filter((v) => v != null);
    readout.innerHTML = `<b>${esc(data.periods[cur])}</b>${partial ? ` (${Math.min(tv.length, rv.length)} months so far)` : ""}: mean temperature <b>${tv.length ? (tv.reduce((a, b) => a + b, 0) / tv.length).toFixed(1) : "–"} °C</b>` +
      (avgAnom.length ? `, ${Math.abs(avgAnom.reduce((a, b) => a + b, 0) / avgAnom.length).toFixed(1)} °C ${avgAnom.reduce((a, b) => a + b, 0) >= 0 ? "above" : "below"} the 1991–2020 average` : "") +
      ` · rainfall <b>${formatNumber(Math.round(rv.reduce((a, b) => a + b, 0)))} mm</b>${partial ? " so far" : ""}`;
    if (cur !== tableAt) {
      tableAt = cur;
      table.querySelector(".hm-table").innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Monthly values, ${esc(data.periods[cur])}"><table><thead><tr><th scope="col">Month</th><th scope="col">Mean temperature (°C)</th><th scope="col">vs 1991–2020 (°C)</th><th scope="col">Rainfall (mm)</th></tr></thead><tbody>${data.months.map((m, k) => `<tr><th scope="row">${m}</th><td>${t.raw[cur][k] ?? "–"}</td><td>${t.values[cur][k] == null ? "–" : (t.values[cur][k] > 0 ? "+" : "") + t.values[cur][k].toFixed(1)}</td><td>${r.values[cur][k] ?? "–"}</td></tr>`).join("")}</tbody></table></div>`;
    }
  });
  const ro = new ResizeObserver(() => { if (Math.round(tl.plot.clientWidth) !== W) { parts = null; W = 0; tl.redraw(); } });
  ro.observe(tl.plot);
  return {
    destroy() { tl.destroy(); ro.disconnect(); },
    get playing() { return tl.playing; }, get period() { return tl.period; },
    play: tl.play, pause: tl.pause, setPeriod: tl.setPeriod, scrubTo: tl.scrubTo, get reducedMotion() { return tl.reducedMotion; },
  };
}

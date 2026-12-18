// Animated line chart(s), vanilla SVG: the lines draw themselves up to the current period. One
// panel per measure (small multiples, each with its own labelled y axis: never a dual axis), with
// several series per panel coloured in fixed order and labelled at their leading point.
// data: { periods: [labels], panels: [{ id, label, unit, series: [{ id, label, values: [n|null] }],
//   money? (values are S$), digits? (fixed decimals, e.g. a Gini), zero? (false: axis fits the data and says so),
//   small? (a shorter panel) }] }
import { sweepMs } from "./motiontokens.js";
import { mountTimeline } from "./timeline.js";
import { niceTicks, formatNumber } from "./parse.js";
import { deltaText } from "./delta.js";

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v); parent?.appendChild(n); return n; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const isMoney = (pn) => pn.money || pn.unit === "S$";
/** Value with its unit, for the readout and table. */
const fmt = (v, pn) => (isMoney(pn) ? `S$${formatNumber(Math.round(v))}` : pn.digits != null ? v.toFixed(pn.digits) : `${formatNumber(v >= 100 ? Math.round(v) : v, v >= 1e5 ? "compact" : "full")}${pn.unit ? ` ${pn.unit}` : ""}`);
/** Value only (the unit is in the panel title), for leading-point labels. */
const fmtShort = (v, pn) => (isMoney(pn) ? `S$${formatNumber(Math.round(v))}` : pn.digits != null ? v.toFixed(pn.digits) : formatNumber(v >= 1e5 ? v : Math.round(v), v >= 1e5 ? "compact" : "full"));

/** Path "d" for values[0..upto] (fractional upto tweens the last segment); gaps break the line. Pure. */
export function linePath(values, upto, X, Y) {
  let d = "", pen = false;
  const last = Math.floor(upto), t = upto - last;
  for (let i = 0; i <= last && i < values.length; i++) {
    const v = values[i];
    if (v == null) { pen = false; continue; }
    d += `${pen ? "L" : "M"}${X(i).toFixed(1)},${Y(v).toFixed(1)}`; pen = true;
  }
  const a = values[last], b = values[last + 1];
  if (t > 0 && a != null && b != null) d += `L${X(last + t).toFixed(1)},${Y(a + (b - a) * t).toFixed(1)}`;
  return d;
}

export function mountLines(root, data, opts = {}) {
  const wrap = document.createElement("div");
  root.innerHTML = "";
  root.appendChild(wrap);
  const readout = document.createElement("p"); readout.className = "pyramid-readout"; root.appendChild(readout);
  const table = document.createElement("details"); table.className = "table-view"; table.innerHTML = `<summary>Data for this period</summary><div class="lines-table"></div>`; root.appendChild(table);
  const N = data.periods.length;
  const tl = mountTimeline(wrap, { labels: data.periods, msPerPeriod: opts.msPerPeriod ?? sweepMs(N), sweep: true, autoplay: opts.autoplay, onPeriod: opts.onPeriod, describe: opts.describe || "Animated line chart", compare: opts.compare });
  let W = 0, parts = null, tableAt = -1;
  function build() {
    W = Math.round(tl.plot.clientWidth) || 600;
    const narrow = W < 560;
    const gap = 18, M = { t: narrow ? 44 : 28, r: narrow ? 104 : 140, b: 30, l: narrow ? 52 : 64 };
    const heightOf = (pn) => (pn.small ? (narrow ? 150 : 170) : narrow ? 230 : 280);
    const H = data.panels.reduce((a, pn) => a + heightOf(pn) + gap, 0);
    let oy = 0;
    tl.plot.innerHTML = "";
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "chart lines-svg", role: "img", "aria-label": opts.describe || "" }, tl.plot);
    // Fixed x and y domains over the whole series, so the lines grow into a fixed frame.
    const X = (i) => M.l + (i / Math.max(1, N - 1)) * (W - M.l - M.r);
    const yearTicks = []; let lastYear = null;
    data.periods.forEach((p, i) => { const y = String(p).match(/\d{4}/)?.[0]; if (y && y !== lastYear) { lastYear = y; yearTicks.push([i, y]); } });
    const step = Math.ceil(yearTicks.length / (narrow ? 5 : 9));
    const panels = data.panels.map((pn) => {
      const ph = heightOf(pn);
      const g = el("g", { transform: `translate(0,${oy})` }, svg);
      oy += ph + gap;
      const vals = pn.series.flatMap((s) => s.values).filter((v) => v != null);
      const ticks = niceTicks(pn.zero === false ? Math.min(...vals) : Math.min(0, ...vals), Math.max(...vals), pn.small ? 3 : 4), y0 = ticks[0], y1 = ticks.at(-1);
      const Y = (v) => M.t + (1 - (v - y0) / (y1 - y0 || 1)) * (ph - M.t - M.b);
      // Title, then unit (and a non-zero-baseline note); on narrow screens the unit gets its own line.
      const t1 = el("text", { x: 0, y: 14, class: "axis-label" }, g), unitText = `(${pn.unit})${pn.zero === false && y0 > 0 ? " · axis does not start at 0" : ""}`;
      if (narrow) { el("tspan", { x: 0 }, t1).textContent = pn.label; el("tspan", { x: 0, dy: "1.25em" }, t1).textContent = unitText; }
      else t1.textContent = `${pn.label} ${unitText}`;
      const grid = el("g", { class: "grid" }, g);
      for (const t of ticks) { el("line", { x1: M.l, x2: W - M.r, y1: Y(t), y2: Y(t) }, grid); el("text", { x: M.l - 6, y: Y(t), dy: "0.32em", "text-anchor": "end", class: "tick" }, grid).textContent = isMoney(pn) ? `S$${formatNumber(t, "compact")}` : pn.digits != null ? String(+t.toFixed(4)) : formatNumber(t, "compact"); }
      yearTicks.forEach(([i, y], n) => { if (n % step === 0) { el("line", { x1: X(i), x2: X(i), y1: M.t, y2: ph - M.b, class: "vgrid" }, grid); el("text", { x: X(i), y: ph - M.b + 16, "text-anchor": "middle", class: "tick" }, grid).textContent = y; } });
      const lines = pn.series.map((s, j) => {
        const path = el("path", { class: "line", style: `stroke:var(--series-${(j % 8) + 1})`, fill: "none" }, g);
        const dot = el("circle", { r: 3.5, class: "line-dot", style: `fill:var(--series-${(j % 8) + 1})` }, g);
        const lab = el("text", { class: "line-label", dy: "0.32em" }, g);
        // Moment A: a ring on the line where it was then.
        const ring = el("circle", { r: 4.5, class: "cmp-ring", style: `stroke:var(--series-${(j % 8) + 1})`, visibility: "hidden" }, g);
        return { s, path, dot, lab, ring };
      });
      // Moment A: a dashed vertical marker, labelled.
      const marker = el("g", { class: "cmp-marker", visibility: "hidden" }, g);
      const mline = el("line", { y1: M.t, y2: ph - M.b }, marker);
      const mtext = el("text", { y: M.t - 4, "text-anchor": "middle", class: "cmp-marker-label" }, marker);
      mtext.textContent = "A";
      return { pn, Y, lines, marker, mline, mtext };
    });
    return { panels, X, narrow };
  }
  tl.onDraw((f) => {
    if (!W || !parts) parts = build();
    const { panels, X, narrow: narrowNow } = parts;
    const i = Math.round(f), A = tl.compare?.a ?? -1;
    for (const { pn, Y, lines, marker, mline, mtext } of panels) {
      if (A >= 0) {
        const xa = X(A).toFixed(1);
        marker.setAttribute("visibility", "visible"); mline.setAttribute("x1", xa); mline.setAttribute("x2", xa); mtext.setAttribute("x", xa);
        if (!marker.classList.contains("cmp-ghost")) marker.classList.add("cmp-ghost");
      } else { marker.setAttribute("visibility", "hidden"); marker.classList.remove("cmp-ghost"); }
      for (const L of lines) {
        const v = A >= 0 ? L.s.values[A] : null;
        if (v == null) { L.ring.setAttribute("visibility", "hidden"); continue; }
        L.ring.setAttribute("visibility", "visible"); L.ring.setAttribute("cx", X(A).toFixed(1)); L.ring.setAttribute("cy", Y(v).toFixed(1));
      }
      // Leading points: place labels top to bottom without overlap (12px apart).
      const lead = [];
      for (const L of lines) {
        L.path.setAttribute("d", linePath(L.s.values, f, X, Y));
        let k = Math.min(Math.floor(f), L.s.values.length - 1);
        while (k >= 0 && L.s.values[k] == null) k--;
        if (k < 0) { L.dot.setAttribute("visibility", "hidden"); L.lab.setAttribute("visibility", "hidden"); continue; }
        const a = L.s.values[k], b = L.s.values[k + 1], t = f - Math.floor(f);
        const xv = k === Math.floor(f) && b != null && t > 0 ? k + t : k, yv = k === Math.floor(f) && b != null && t > 0 ? a + (b - a) * t : a;
        L.dot.setAttribute("visibility", "visible"); L.dot.setAttribute("cx", X(xv).toFixed(1)); L.dot.setAttribute("cy", Y(yv).toFixed(1));
        lead.push({ L, x: X(xv), y: Y(yv), v: L.s.values[Math.min(i, L.s.values.length - 1)] ?? a });
      }
      lead.sort((p, q) => p.y - q.y);
      let prev = -Infinity;
      for (const p of lead) {
        const y = Math.max(p.y, prev + 12); prev = y;
        p.L.lab.setAttribute("visibility", "visible"); p.L.lab.setAttribute("x", (p.x + 7).toFixed(1)); p.L.lab.setAttribute("y", y.toFixed(1));
        // Unit is in the panel title; labels carry the value only (S$ kept, it is short).
        // Narrow screens: a long name drops its value (it is in the readout below) rather than clip.
        const full = `${p.L.s.label} ${fmtShort(p.v, pn)}`;
        p.L.lab.textContent = narrowNow && full.length > 15 ? p.L.s.label : full;
      }
    }
    if (tl.compare) tl.compare.setDelta(A < 0 ? "" : A === i ? `<b>${esc(data.periods[A])}</b>: move the timeline to compare with moment A.`
      : `<b>${esc(data.periods[A])} → ${esc(data.periods[i])}</b>: ` + data.panels.flatMap((pn) => pn.series.map((s) => { const t = deltaText(s.values[A], s.values[i], pn.unit, (v) => fmt(v, pn)); return t ? `${esc(s.label)} ${esc(t)}` : null; })).filter(Boolean).join(" · "));
    readout.innerHTML = `<b>${esc(data.periods[i])}</b>: ` + data.panels.map((pn) => pn.series.map((s) => `${esc(s.label)} <b>${s.values[i] == null ? "–" : esc(fmt(s.values[i], pn))}</b>`).join(" · ")).join(" · ");
    if (i !== tableAt) {
      tableAt = i;
      table.querySelector(".lines-table").innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Values for ${esc(data.periods[i])}"><table><thead><tr><th scope="col">Series</th><th scope="col">${esc(data.periods[i])}</th></tr></thead><tbody>${data.panels.flatMap((pn) => pn.series.map((s) => `<tr><th scope="row">${esc(s.label)} (${esc(pn.unit)})</th><td>${s.values[i] == null ? "–" : esc(fmt(s.values[i], pn))}</td></tr>`)).join("")}</tbody></table></div>`;
    }
  });
  const ro = new ResizeObserver(() => { if (Math.round(tl.plot.clientWidth) !== W) { parts = null; W = 0; tl.redraw(); } });
  ro.observe(tl.plot);
  return {
    destroy() { tl.destroy(); ro.disconnect(); },
    get playing() { return tl.playing; }, get period() { return tl.period; },
    play: tl.play, pause: tl.pause, setPeriod: tl.setPeriod, scrubTo: tl.scrubTo, get reducedMotion() { return tl.reducedMotion; },
    get compare() { return tl.compare; },
  };
}

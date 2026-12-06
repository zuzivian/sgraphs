// Thumbnail scenes for the animated story previews (home cards, Story of the week, Time machine).
// A scene builds its SVG nodes once and then only updates them each frame (positions as
// transforms, lengths and opacity as attributes), so a glide costs no DOM rebuild. Values at a
// fractional period are interpolated between the two real periods around it; the label always
// names the nearest real period. storypage.thumb() draws the same pictures statically.

const NS = "http://www.w3.org/2000/svg";
const f1 = (v) => (Math.round(v * 10) / 10).toString();
const node = (tag, attrs, parent) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs || {})) n.setAttribute(k, v); parent?.appendChild(n); return n; };
const clampF = (d, at) => Math.max(0, Math.min(d.periods.length - 1, at));

/** Colour of a group, from the story's own grouping (series palette), or null. */
export function groupColour(d, g) {
  if (g === "other") return "var(--ink-3)";
  const k = (d.groups?.items || []).findIndex((x) => x.id === g);
  return k >= 0 ? `var(--series-${(k % 8) + 1})` : null;
}

/**
 * Bubble positions at fractional period `atF`, in the thumbnail's 240-wide frame. Pure.
 * big: Story of the week (sized by data, log axes, 124 tall); win = [from, to] fixes the frame
 * over those periods (no rescaling while animating); small cards use one frame for all periods.
 */
export function bubbleFrame(d, atF, { big = false, win = null } = {}) {
  const N = d.periods.length, a = clampF(d, atF);
  const i0 = Math.floor(a), i1 = Math.min(N - 1, i0 + 1), t = a - i0;
  const valAt = (e) => { const p = e.values[i0], q = e.values[i1]; return p && q ? p.map((v, k) => (v == null || q[k] == null ? v : v + (q[k] - v) * t)) : (t < 0.5 ? p || q : q || p); };
  const ents = d.entities.filter((e) => valAt(e));
  const pts = ents.map(valAt);
  const all = win ? d.entities.flatMap((e) => e.values.slice(win[0], win[1] + 1).filter(Boolean)) : big ? pts : d.entities.flatMap((e) => e.values.filter(Boolean));
  const log = (axis) => big && d[axis]?.scale === "log";
  const tx = (v, ax) => (log(ax) ? Math.log10(Math.max(v, 1e-9)) : v);
  const xs = all.map((v) => tx(v[0], "x")), ys = all.map((v) => tx(v[1], "y"));
  const pad = (lo, hi) => { const p = (hi - lo || 1) * (big ? 0.08 : 0); return [lo - p, hi + p]; };
  const [ax, bx] = pad(Math.min(...xs), Math.max(...xs)), [ay, by] = pad(Math.min(...ys), Math.max(...ys));
  const sized = big && d.size && d.size.constant === false && d.size.max > 0;
  const smax = sized ? Math.max(...all.map((v) => v[2] || 0)) || 1 : 1;
  const r = (v) => (sized && v[2] ? 2 + 8 * Math.sqrt(v[2] / smax) : big ? 4.5 : 4);
  const H0 = big ? 110 : 98, HH = big ? 84 : 74;
  const at_ = (v) => ({ x: 10 + ((tx(v[0], "x") - ax) / (bx - ax || 1)) * 220, y: H0 - ((tx(v[1], "y") - ay) / (by - ay || 1)) * HH });
  const order = ents.map((e, i) => ({ e, v: pts[i], ...at_(pts[i]), r: r(pts[i]) })).sort((p, q) => (q.v[2] || 0) - (p.v[2] || 0));
  return { order, label: d.periods[Math.round(a)] };
}

/** Bar-race rows at fractional period f: [{ e, v, rank, fade }] (rank interpolated). Pure. */
export function raceFrame(d, f, n) {
  const N = d.periods.length, a = clampF(d, f), i = Math.floor(a), j = Math.min(N - 1, i + 1), t = a - i;
  const vals = (e) => e.values ?? e.v?.[d.views?.[0]?.id] ?? [];
  const rank = (k) => d.entities.map((e) => [e, vals(e)[k]]).filter(([, v]) => v != null).sort((p, q) => q[1] - p[1]).slice(0, n);
  const ri = new Map(rank(i).map(([e], k) => [e.id, k])), rj = new Map(rank(j).map(([e], k) => [e.id, k]));
  const out = [];
  for (const e of d.entities) {
    const a1 = ri.get(e.id), b1 = rj.get(e.id);
    if (a1 == null && b1 == null) continue;
    const va = vals(e)[i], vb = vals(e)[j];
    const v = va != null && vb != null ? va + (vb - va) * t : (va ?? vb);
    const r = (a1 ?? n) + ((b1 ?? n) - (a1 ?? n)) * t;
    const fade = a1 == null ? t : b1 == null ? 1 - t : 1;
    out.push({ e, v, rank: r, fade });
  }
  return out.sort((p, q) => p.rank - q.rank);
}

/**
 * A scene for story data `d` drawing into `svg`. opts: { big, win }. Returns { draw(f), svg }.
 * Kinds: bubble, barrace, pyramid, lines, heatmap (as storypage.thumb draws them).
 */
export function createScene(d, svg, { big = false, win = null } = {}) {
  svg.innerHTML = "";
  const kind = d.kind || "bubble";
  svg.setAttribute("viewBox", big && (kind === "bubble" || kind === "barrace") ? "0 0 240 124" : "0 0 240 104");
  const label = node("text", { x: 4, y: 12, class: "thumb-label" }, svg);
  const setLabel = (f) => { const s = d.periods[Math.round(clampF(d, f))]; if (label.textContent !== s) label.textContent = s; };

  if (kind === "bubble") {
    if (big && d.x && d.y) {
      const cap = (a) => `${a.label}${a.scale === "log" ? " (log)" : ""}`;
      node("text", { x: 236, y: 121, "text-anchor": "end", class: "thumb-axis" }, svg).textContent = `${cap(d.x)} →`;
      node("text", { x: 4, y: 21, class: "thumb-axis" }, svg).textContent = `↑ ${cap(d.y)}`;
    }
    const layer = node("g", {}, svg), dots = new Map();
    // Stack largest first (as the static picture does), fixed for the whole animation.
    const size = (e) => Math.max(0, ...e.values.filter(Boolean).map((v) => v[2] || 0));
    for (const e of d.entities.slice().sort((p, q) => size(q) - size(p))) {
      const c = big ? groupColour(d, e.group) : null;
      const dot = node("circle", { cx: 0, cy: 0, r: 4, class: "thumb-dot", ...(c ? { style: `fill:${c}` } : {}), visibility: "hidden" }, layer);
      node("title", {}, dot).textContent = e.label;
      dots.set(e.id, dot);
    }
    return { svg, draw(f) {
      setLabel(f);
      const { order } = bubbleFrame(d, f, { big, win });
      const seen = new Set();
      for (const o of order) {
        const dot = dots.get(o.e.id); seen.add(o.e.id);
        dot.setAttribute("transform", `translate(${f1(o.x)} ${f1(o.y)})`); dot.setAttribute("r", f1(o.r)); dot.setAttribute("visibility", "visible");
      }
      for (const [id, dot] of dots) if (!seen.has(id)) dot.setAttribute("visibility", "hidden");
    } };
  }
  if (kind === "barrace") {
    const n = big ? 8 : 6, rowH = 13, y0 = big ? 16 : 20, rows = new Map();
    const short = (s) => (s.length > 18 ? `${s.slice(0, 17)}…` : s);
    const fmtv = (v) => (Math.abs(v) >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : Math.abs(v) >= 1e4 ? `${Math.round(v / 1e3)}K` : (Math.round(v * 10) / 10).toLocaleString("en-SG"));
    const layer = node("g", {}, svg);
    for (const e of d.entities) {
      const g = node("g", { visibility: "hidden" }, layer), c = big ? groupColour(d, e.group) : null;
      const bar = node("rect", { x: big ? 76 : 8, y: 0, height: 9, rx: 2, class: "thumb-dot", ...(c ? { style: `fill:${c}` } : {}) }, g);
      const name = big ? node("text", { x: 72, y: 6.5, "text-anchor": "end", class: "thumb-name" }, g) : null;
      if (name) name.textContent = short(e.short || e.label);
      const val = big ? node("text", { y: 6.5, class: "thumb-name val" }, g) : null;
      rows.set(e.id, { g, bar, val });
    }
    return { svg, draw(f) {
      setLabel(f);
      // Scale to the longest visible bar (the leader), as the static picture does.
      const fr = raceFrame(d, f, n), max = Math.max(1e-9, ...fr.filter((r) => r.rank <= n - 0.5).map((r) => r.v));
      const seen = new Set();
      for (const r of fr) {
        if (r.rank > n - 0.5) continue;
        const row = rows.get(r.e.id); seen.add(r.e.id);
        const w = Math.max(1, (Math.max(0, r.v) / max) * (big ? 120 : 224));
        row.g.setAttribute("visibility", "visible"); row.g.setAttribute("opacity", f1(Math.max(0, Math.min(1, r.fade))));
        row.g.setAttribute("transform", `translate(0 ${f1(y0 + r.rank * rowH)})`);
        row.bar.setAttribute("width", f1(w));
        if (row.val) { row.val.setAttribute("x", f1(80 + w)); row.val.textContent = fmtv(r.v); }
      }
      for (const [id, row] of rows) if (!seen.has(id)) row.g.setAttribute("visibility", "hidden");
    } };
  }
  if (kind === "pyramid") {
    const B = d.bands.length, h = 84 / B, bars = { M: [], F: [] };
    for (let k = 0; k < B; k++) {
      const y = 100 - (k + 1) * h;
      bars.M.push(node("rect", { y: f1(y), height: f1(h - 1), class: "thumb-dot" }, svg));
      bars.F.push(node("rect", { x: 120, y: f1(y), height: f1(h - 1), class: "thumb-dot alt" }, svg));
    }
    return { svg, draw(f) {
      setLabel(f);
      const a = clampF(d, f), i = Math.floor(a), j = Math.min(d.periods.length - 1, i + 1), t = a - i;
      const lerp = (p, q) => p + (q - p) * t;
      const M = d.values[i].M.map((v, k) => lerp(v, d.values[j].M[k])), F = d.values[i].F.map((v, k) => lerp(v, d.values[j].F[k]));
      const max = Math.max(...M, ...F) || 1;
      for (let k = 0; k < B; k++) {
        const wm = (M[k] / max) * 100, wf = (F[k] / max) * 100;
        bars.M[k].setAttribute("x", f1(120 - wm)); bars.M[k].setAttribute("width", f1(wm));
        bars.F[k].setAttribute("width", f1(wf));
      }
    } };
  }
  if (kind === "lines") {
    const pn = d.panels[0], vals = pn.series.flatMap((x) => x.values).filter((v) => v != null);
    const lo = Math.min(...vals), hi = Math.max(...vals), n = d.periods.length;
    const X = (i) => 8 + (i / (n - 1)) * 224, Y = (v) => 98 - ((v - lo) / (hi - lo || 1)) * 78;
    const lines = pn.series.map((x, k) => ({ x, el: node("polyline", { fill: "none", "stroke-width": 1.6, style: `stroke:var(--series-${(k % 8) + 1})` }, svg) }));
    return { svg, draw(f) {
      setLabel(f);
      const a = clampF(d, f), i = Math.floor(a), t = a - i;
      for (const { x, el } of lines) {
        const pts = [];
        for (let k = 0; k <= i; k++) if (x.values[k] != null) pts.push(`${f1(X(k))},${f1(Y(x.values[k]))}`);
        const p = x.values[i], q = x.values[i + 1];
        if (t > 0 && p != null && q != null) pts.push(`${f1(X(i + t))},${f1(Y(p + (q - p) * t))}`);
        el.setAttribute("points", pts.join(" "));
      }
    } };
  }
  if (kind === "heatmap") {
    const p = d.panels[0], n = p.values.length, w = 224 / 12, h = Math.min(4, 84 / n);
    const m = Math.max(0.5, ...p.values.flat().filter((v) => v != null).map(Math.abs));
    const rows = p.values.map((row, i) => {
      const g = node("g", { visibility: "hidden" }, svg);
      row.forEach((v, k) => { if (v != null) node("rect", { x: f1(8 + k * w), y: f1(18 + i * h), width: f1(w - 1), height: f1(h), fill: v >= 0 ? `rgb(178 24 43 / ${Math.min(1, v / m).toFixed(2)})` : `rgb(33 102 172 / ${Math.min(1, -v / m).toFixed(2)})` }, g); });
      return g;
    });
    return { svg, draw(f) {
      setLabel(f);
      const a = clampF(d, f), i = Math.floor(a), t = a - i;
      rows.forEach((g, k) => {
        const op = k <= i ? 1 : k === i + 1 ? t : 0;
        g.setAttribute("visibility", op > 0 ? "visible" : "hidden");
        g.setAttribute("opacity", f1(op));
      });
    } };
  }
  return { svg, draw: setLabel };
}

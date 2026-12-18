// Animated bar race, vanilla SVG. Two views of the same monthly numbers:
//  - "arrivals": visitors in the month, top N countries;
//  - "recovery": the month as % of the same month in 2019 (removes seasonality), larger markets only.
// Bars share one colour: identity is the direct label on every bar, never colour.
import { mountTimeline } from "./timeline.js";
import { niceTicks, formatNumber } from "./parse.js";
import { recoveryAt } from "./storyutil.js";
import { HIGHLIGHT_COLOURS } from "./bubble.js";
import { scrollCue } from "./scrollcue.js";
import { deltaText } from "./delta.js";

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v); parent?.appendChild(n); return n; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const monthOf = (label) => MONTHS.indexOf(String(label).slice(0, 3));

/** Rank entities at period i by value (desc), nulls dropped. Pure; exported for tests. */
export function rankAt(entities, valueOf, i, n) {
  return entities.map((e) => ({ e, v: valueOf(e, i) })).filter((r) => r.v != null).sort((a, b) => b.v - a.v || a.e.label.localeCompare(b.e.label)).slice(0, n);
}

const fmtFor = (unit) => (unit === "%" ? (v) => `${v.toFixed(1)}%` : unit === "S$bn" ? (v) => `S$${v < 10 ? v.toFixed(1) : formatNumber(Math.round(v))}bn` : unit === "S$" ? (v) => `S$${formatNumber(v, "compact")}` : (v) => formatNumber(Math.round(v), "compact"));
/**
 * data.views (generic races): [{ id, label, axis, unit, top? }], each entity carrying e.v[id] (one
 * value per period). Without data.views the race is the visitor-arrivals story (two fixed views).
 */
export function mountBarRace(root, data, opts = {}) {
  const views = Array.isArray(data.views) ? Object.fromEntries(data.views.map((v) => [v.id, {
    label: v.label, from: 0, valueOf: (e, i) => e.v?.[v.id]?.[i] ?? null, entities: data.entities, top: v.top ?? 12,
    fmt: fmtFor(v.unit), axis: v.axis, pct: v.unit === "%", unit: v.unit,
  }])) : {
    arrivals: { label: "Visitors", from: 0, valueOf: (e, i) => e.values[i], entities: data.entities, top: 12, fmt: (v) => formatNumber(Math.round(v), "compact"), axis: `${data.value.label} (${data.value.unit})` },
    recovery: {
      label: "% of 2019", from: Math.max(0, data.periods.findIndex((p) => /2019$/.test(p))),
      valueOf: (e, i) => recoveryAt(e, i, monthOf(data.periods[i])),
      entities: data.entities.filter((e) => e.base2019.every((v) => v != null) && e.base2019.reduce((a, b) => a + b, 0) >= (data.facts?.minBase ?? 0)),
      top: 30, fmt: (v) => `${Math.round(v)}%`, axis: `${data.recovery.label} · 100% = back to 2019`, ref: 100, cap: 200,
    },
  };
  let mode = opts.mode && views[opts.mode] ? opts.mode : Object.keys(views)[0], tl = null, W = 0, built = null, ro = null, tlMounted = false;
  // Compare two moments: A is kept as a period label, so it survives switching views.
  let cmpLabel = opts.compare?.at ?? null;
  const wrap = document.createElement("div");
  root.innerHTML = "";
  root.appendChild(wrap);
  const tip = document.createElement("div"); tip.className = "tooltip"; tip.setAttribute("aria-hidden", "true"); root.appendChild(tip);
  // Colour = world region (from the table's own grouping); the legend highlights regions.
  const groupItems = data.groups?.items || [];
  const gIndex = new Map(groupItems.map((g, k) => [g.id, k]));
  const colourOf = (id) => (id === "other" ? "var(--ink-3)" : gIndex.has(id) ? `var(--series-${(gIndex.get(id) % 8) + 1})` : "var(--series-1)");
  let groupsOn = new Set((opts.state?.groups || []).filter((g) => gIndex.has(g)));
  // Pinned bars (max 2; Poke the chart): a click or tap on a row toggles its pin. Each gets a ring
  // in its highlight colour. The data table and the caller's picker are the keyboard route.
  const ids = new Set(data.entities.map((e) => e.id));
  let pins = (opts.pins || []).filter((id) => ids.has(id)).slice(-2);
  const setPins = (next) => { pins = [...new Set(next)].filter((id) => ids.has(id)).slice(-2); tl?.redraw(); opts.onPin?.(pins.slice()); };
  const legend = document.createElement("div"); legend.className = "group-legend race-legend"; legend.setAttribute("role", "group"); legend.setAttribute("aria-label", data.groups?.label || "Colour");
  root.insertBefore(legend, wrap);
  scrollCue(legend);
  function renderLegend() {
    legend.innerHTML = groupItems.length
      ? `<span class="legend-title">${esc(data.groups.label)}:</span>` + groupItems.map((g) => `<button type="button" class="legend-item" data-group="${esc(g.id)}" aria-pressed="${groupsOn.has(g.id)}"><span class="swatch" style="--c:${colourOf(g.id)}" aria-hidden="true"></span>${esc(g.label)}</button>`).join("")
      : Array.isArray(data.views) ? "" : `<span class="note">One colour: the table doesn't group these countries.</span>`;
    legend.querySelectorAll(".legend-item").forEach((b) => b.addEventListener("click", () => {
      const g = b.dataset.group; groupsOn.has(g) ? groupsOn.delete(g) : groupsOn.add(g);
      renderLegend(); tl?.redraw(); opts.onState?.({ hl: [], groups: [...groupsOn] });
    }));
  }
  renderLegend();
  const table = document.createElement("details"); table.className = "table-view"; table.innerHTML = `<summary>Data for this ${Array.isArray(data.views) && /^\d{4}$/.test(data.periods[0]) ? "year" : "month"}</summary><div class="race-table"></div>`; root.appendChild(table);

  function mount(keepLabel) {
    tl?.destroy(); ro?.disconnect();
    const V = views[mode];
    const labels = data.periods.slice(V.from);
    let start = keepLabel ? labels.indexOf(keepLabel) : -1;
    if (start < 0) start = 0;
    tl = mountTimeline(wrap, {
      labels, start, msPerPeriod: opts.msPerPeriod, autoplay: opts.autoplay !== false && !tlMounted,
      onPeriod: (i) => opts.onPeriod?.(i + V.from),
      compare: opts.compare ? { at: cmpLabel == null ? -1 : labels.indexOf(cmpLabel), onChange: (a) => { cmpLabel = a >= 0 ? labels[a] : null; opts.compare.onChange?.(cmpLabel); } } : null,
      describe: `${opts.describe || "Bar race"} (${V.label} view)`,
      extraControls: `<span class="seg" role="radiogroup" aria-label="Measure">${Object.entries(views).map(([k, v]) => `<label><input type="radio" name="race-mode-${opts.id || "r"}" value="${k}"${k === mode ? " checked" : ""}><span>${esc(v.label)}</span></label>`).join("")}</span>`,
    });
    wrap.querySelectorAll("input[type=radio]").forEach((r) => r.addEventListener("change", () => {
      const at = labels[tl.period]; mode = r.value;
      mount(data.periods.indexOf(at) >= views[mode].from ? at : null);
      wrap.querySelector(`input[value="${mode}"]`)?.focus();
    }));
    W = 0; built = null; tlMounted = true;
    tl.onDraw((f) => draw(f + V.from));
    ro = new ResizeObserver(() => { if (Math.round(tl.plot.clientWidth) !== W) { W = 0; tl.redraw(); } });
    ro.observe(tl.plot);
  }

  function build(V) {
    W = Math.round(tl.plot.clientWidth) || 600;
    const narrow = W < 560, rowH = narrow ? 24 : 28, n = Math.min(V.top, V.entities.length);
    const M = { t: 26, r: narrow ? 52 : 64, b: 40, l: narrow ? 112 : 150 };
    const H = M.t + n * rowH + M.b, iw = W - M.l - M.r;
    // Fixed domain over every period in this view, so a bar's length always means the same number.
    let max = 0, min = 0; // negatives (e.g. prices falling in a year) draw left of a zero line
    for (let i = V.from; i < data.periods.length; i++) for (const r of rankAt(V.entities, V.valueOf, i, n)) { max = Math.max(max, Math.min(V.cap ?? Infinity, r.v)); min = Math.min(min, r.v); }
    if (V.ref) max = Math.max(max, V.ref * 1.1);
    const ticks = niceTicks(min, max, narrow ? (V.unit === "S$bn" ? 2 : 3) : 6), x0 = Math.min(0, ticks[0]), x1 = ticks.at(-1);
    const X = (v) => M.l + ((Math.max(x0, Math.min(v, x1)) - x0) / (x1 - x0)) * iw;
    tl.plot.innerHTML = "";
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "chart race-svg", role: "img", "aria-label": opts.describe || "" }, tl.plot);
    const bg = el("text", { x: M.l + iw - 4, y: M.t + n * rowH - 10, "text-anchor": "end", class: "bg-period" }, svg);
    const g = el("g", { class: "grid" }, svg);
    for (const t of ticks) { el("line", { x1: X(t), x2: X(t), y1: M.t - 6, y2: M.t + n * rowH }, g); el("text", { x: X(t), y: M.t + n * rowH + 16, "text-anchor": "middle", class: "tick" }, g).textContent = V.ref || V.pct ? `${t}%` : V.unit === "S$" ? `S$${formatNumber(t, "compact")}` : V.unit === "S$bn" ? `S$${formatNumber(t)}bn` : formatNumber(t, "compact"); }
    el("text", { x: M.l + iw / 2, y: H - 6, "text-anchor": "middle", class: "axis-label" }, svg).textContent = V.axis;
    if (V.ref) { el("line", { x1: X(V.ref), x2: X(V.ref), y1: M.t - 10, y2: M.t + n * rowH, class: "ref-line" }, svg); el("text", { x: X(V.ref) + 4, y: M.t - 12, class: "guide-label" }, svg).textContent = "2019 level"; }
    if (x0 < 0) el("line", { x1: X(0), x2: X(0), y1: M.t - 6, y2: M.t + n * rowH, class: "zero-line" }, svg);
    const total = el("text", { x: narrow ? 0 : M.l, y: 14, class: "race-total" }, svg);
    const bars = new Map();
    const layer = el("g", {}, svg);
    for (const e of V.entities) {
      const gg = el("g", { class: "race-row", "data-id": e.id, visibility: "hidden", ...(e.group ? { "data-group": e.group } : {}) }, layer);
      const r = el("rect", { x: M.l, height: rowH - 8, rx: 3, class: "race-bar", style: `--c:${colourOf(e.group)}` }, gg);
      // Moment A: a dashed outline at the bar's length then.
      const ghost = el("rect", { x: M.l, y: M.t + 4, height: rowH - 8, rx: 3, class: "race-ghost", visibility: "hidden", "pointer-events": "none" }, gg);
      const name = el("text", { x: M.l - 8, "text-anchor": "end", dy: "0.32em", class: "race-name" }, gg); // Long names are shortened to fit the label column; the full name is in the title and table.
      const maxCh = Math.floor((M.l - 12) / 6.9), lab = e.short && (narrow || e.label.length > maxCh) ? e.short : e.label;
      name.textContent = lab.length > maxCh ? `${lab.slice(0, maxCh - 1).trimEnd()}…` : lab;
      if (name.textContent !== e.label) el("title", {}, name).textContent = e.label;
      const val = el("text", { dy: "0.32em", class: "race-val" }, gg);
      const over = el("text", { dy: "0.32em", class: "race-over", "text-anchor": "end" }, gg);
      gg.addEventListener("pointerenter", () => { hover = e; tl.redraw(); });
      gg.addEventListener("pointerleave", () => { hover = null; tip.style.display = "none"; tl.redraw(); });
      if (opts.onPin) gg.addEventListener("click", () => setPins(pins.includes(e.id) ? pins.filter((x) => x !== e.id) : [...pins, e.id]));
      bars.set(e.id, { gg, r, name, val, over, ghost, e, y: null });
    }
    return { V, n, rowH, M, X, x1, bars, bg, total, ranks: new Map() };
  }
  let hover = null, tableAt = -1;
  function draw(f) {
    const V = views[mode];
    if (!W || !built || built.V !== V) built = build(V);
    const { n, rowH, M, X, x1, bars, bg, total } = built;
    const i = Math.floor(f), j = Math.min(i + 1, data.periods.length - 1), t = f - i;
    const rank = (k) => { let r = built.ranks.get(k); if (!r) built.ranks.set(k, (r = rankAt(V.entities, V.valueOf, k, n))); return r; };
    const ri = rank(i), rj = rank(j);
    const pos = (list) => new Map(list.map((r, k) => [r.e.id, k]));
    const pi = pos(ri), pj = pos(rj);
    bg.textContent = data.periods[Math.round(f)];
    const ti = data.total?.values[Math.round(f)];
    if (ti != null) {
      const b = data.total.base2019?.[monthOf(data.periods[Math.round(f)])];
      total.textContent = `${W < 420 ? "All" : "All visitors"}: ${formatNumber(ti, "compact")}${b ? ` · ${Math.round((ti / b) * 100)}% of ${data.periods[Math.round(f)].slice(0, 3)} 2019` : ""}`;
    } else total.textContent = "";
    const A = tl.compare?.a ?? -1, Ai = A >= 0 ? A + V.from : -1;
    for (const { gg, r, name, val, over, ghost, e } of bars.values()) {
      const a = pi.get(e.id), b = pj.get(e.id);
      if (a == null && b == null) { gg.setAttribute("visibility", "hidden"); continue; }
      const va = V.valueOf(e, i), vb = V.valueOf(e, j);
      const v = va != null && vb != null ? va + (vb - va) * t : (t < 0.5 ? va : vb) ?? va ?? vb;
      const rank = (a ?? n) + ((b ?? n) - (a ?? n)) * t;
      const y = M.t + rank * rowH;
      if (y > M.t + (n - 0.5) * rowH) { gg.setAttribute("visibility", "hidden"); continue; }
      gg.setAttribute("visibility", "visible");
      // The whole row moves as one (a transform); its parts sit at row-relative positions.
      gg.setAttribute("transform", `translate(0 ${(y - M.t).toFixed(1)})`);
      gg.setAttribute("opacity", String(a == null || b == null ? Math.max(0.15, 1 - Math.abs((a == null ? 1 - t : t))) : 1));
      const z = X(0), xe = X(v), w = Math.max(1, Math.abs(xe - z));
      r.setAttribute("y", M.t + 4); r.setAttribute("x", Math.min(z, xe).toFixed(1)); r.setAttribute("width", w.toFixed(1));
      r.classList.toggle("active", hover === e);
      const pk = pins.indexOf(e.id);
      gg.classList.toggle("pinned", pk >= 0);
      if (pk >= 0) gg.style.setProperty("--ring", HIGHLIGHT_COLOURS[pk]); else gg.style.removeProperty("--ring");
      gg.classList.toggle("dim", Boolean(groupsOn.size && !groupsOn.has(e.group) && hover !== e));
      name.setAttribute("y", M.t + rowH / 2);
      val.setAttribute("x", (Math.max(z, xe) + 6).toFixed(1)); val.setAttribute("y", M.t + rowH / 2); val.textContent = V.fmt(v);
      over.textContent = v > x1 ? "›" : ""; over.setAttribute("x", (xe - 4).toFixed(1)); over.setAttribute("y", M.t + rowH / 2);
      const vA = Ai >= 0 ? V.valueOf(e, Ai) : null;
      if (vA == null) ghost.setAttribute("visibility", "hidden");
      else {
        const xa = X(vA);
        ghost.setAttribute("visibility", "visible");
        ghost.setAttribute("x", Math.min(z, xa).toFixed(1)); ghost.setAttribute("width", Math.max(1.5, Math.abs(xa - z)).toFixed(1));
        if (!ghost.classList.contains("cmp-ghost")) ghost.classList.add("cmp-ghost");
      }
      // The value label clears the longer of the bar and its outline.
      if (vA != null) val.setAttribute("x", (Math.max(z, xe, X(vA)) + 6).toFixed(1));
    }
    if (hover) showTip(hover, Math.round(f));
    renderTable(Math.round(f));
    if (tl.compare) tl.compare.setDelta(Ai >= 0 ? compareLine(V, Ai, Math.round(f)) : "");
  }
  /** A → B for the pinned bars, or for the top bar now when none is pinned. */
  let cmpKey = "", cmpHtml = "";
  function compareLine(V, a, i) {
    const key = `${mode}|${a}|${i}|${pins.join(",")}`;
    if (key === cmpKey) return cmpHtml;
    cmpKey = key;
    return (cmpHtml = compareHtml(V, a, i));
  }
  function compareHtml(V, a, i) {
    const head = `<b>${esc(data.periods[a])} → ${esc(data.periods[i])}</b>`;
    if (a === i) return `${head}: move the timeline to compare with moment A.`;
    const byId = new Map(V.entities.map((x) => [x.id, x]));
    const list = pins.length ? pins.map((id) => byId.get(id)).filter(Boolean) : rankAt(V.entities, V.valueOf, i, 1).map((r) => r.e);
    const parts = list.map((e) => { const t = deltaText(V.valueOf(e, a), V.valueOf(e, i), V.unit ?? (V.pct || V.ref ? "%" : ""), V.fmt); return `${esc(e.label)} ${t ? esc(t) : "has no figure for one of them"}`; });
    return `${head}: ${parts.join(" · ")}${pins.length ? "" : ` <span class="cmp-hint">(top now; tap bars to compare others)</span>`}`;
  }
  function showTip(e, i) {
    const b = built.bars.get(e.id);
    if (!b || b.gg.getAttribute("visibility") === "hidden") { tip.style.display = "none"; return; }
    if (Array.isArray(data.views)) {
      tip.innerHTML = `<strong>${esc(e.label)}</strong> · ${esc(data.periods[i])}` + data.views.map((v) => { const x = e.v?.[v.id]?.[i]; return `<div>${esc(v.label)}: <b>${x == null ? "no figure" : esc(fmtFor(v.unit)(x))}</b></div>`; }).join("");
      tip.style.display = "block";
      const bb = b.r.getBoundingClientRect(), rb = root.getBoundingClientRect();
      tip.style.left = `${Math.min(rb.width - tip.offsetWidth - 4, Math.max(4, bb.right - rb.left + 8))}px`;
      tip.style.top = `${Math.max(4, bb.top - rb.top - 6)}px`;
      return;
    }
    const raw = e.values[i], rec = recoveryAt(e, i, monthOf(data.periods[i]));
    tip.innerHTML = `<strong>${esc(e.label)}</strong> · ${esc(data.periods[i])}<div>Visitors: <b>${raw == null ? "no figure" : formatNumber(raw)}</b></div>${rec != null ? `<div>vs same month 2019: <b>${Math.round(rec)}%</b></div>` : ""}`;
    tip.style.display = "block";
    const bb = b.r.getBoundingClientRect(), rb = root.getBoundingClientRect();
    tip.style.left = `${Math.min(rb.width - tip.offsetWidth - 4, Math.max(4, bb.right - rb.left + 8))}px`;
    tip.style.top = `${Math.max(4, bb.top - rb.top - 6)}px`;
  }
  function renderTable(i) {
    const key = `${mode}:${i}`;
    if (key === tableAt) return;
    tableAt = key;
    const V = views[mode];
    const rows = rankAt(V.entities, V.valueOf, i, 999);
    if (Array.isArray(data.views)) {
      table.querySelector(".race-table").innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Values for ${esc(data.periods[i])}"><table><thead><tr><th scope="col">${esc(opts.entityLabel || "Item")}</th>${data.views.map((v) => `<th scope="col">${esc(v.label)}</th>`).join("")}</tr></thead><tbody>${rows.map(({ e }) => `<tr><th scope="row">${esc(e.label)}</th>${data.views.map((v) => { const x = e.v?.[v.id]?.[i]; return `<td>${x == null ? "–" : esc(fmtFor(v.unit)(x))}</td>`; }).join("")}</tr>`).join("")}</tbody></table></div>`;
      return;
    }
    table.querySelector(".race-table").innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Values for ${esc(data.periods[i])}"><table><thead><tr><th scope="col">Country of residence</th><th scope="col">Visitors</th><th scope="col">% of same month 2019</th></tr></thead><tbody>${rows.map(({ e }) => { const rec = recoveryAt(e, i, monthOf(data.periods[i])); return `<tr><th scope="row">${esc(e.label)}</th><td>${e.values[i] == null ? "–" : formatNumber(e.values[i])}</td><td>${rec == null ? "–" : `${Math.round(rec)}%`}</td></tr>`; }).join("")}</tbody></table></div>`;
  }
  mount(null);
  return {
    destroy() { tl?.destroy(); ro?.disconnect(); },
    get timeline() { return tl; },
    // Index into data.periods (the % of 2019 view starts later; clamp to it).
    setPeriod: (i, announce) => tl.setPeriod(Math.max(0, i - views[mode].from), announce),
    scrubTo: (i) => tl.scrubTo(Math.max(0, i - views[mode].from)),
    setPinned: setPins,
    // Compare, in data.periods indices (the timeline counts from the current view's first period).
    get compare() {
      const tc = tl?.compare, from = views[mode].from;
      return tc && { get a() { return tc.a < 0 ? -1 : tc.a + from; }, set: (i, o) => tc.set(Math.max(0, i - from), o), clear: () => tc.clear() };
    },
    get pinned() { return pins.slice(); },
    /** The current view: { id, label, unit, valueOf(e, i), entities, fmt, from } (for callers' readouts). */
    get view() { const V = views[mode]; return { id: mode, label: V.label, unit: V.unit ?? (V.pct || V.ref ? "%" : ""), valueOf: V.valueOf, entities: V.entities, fmt: V.fmt, from: V.from, top: V.top }; },
    play: () => tl.play(), pause: () => tl.pause(),
    get mode() { return mode; },
    get playing() { return tl.playing; },
    get period() { return tl.period; },
    // Index into data.periods (period is within the current view).
    get index() { return tl.period + views[mode].from; },
    get reducedMotion() { return tl.reducedMotion; },
  };
}

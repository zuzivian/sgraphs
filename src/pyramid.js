// Animated population pyramid, vanilla SVG. Men to the left, women to the right, one bar per
// 5-year age band; the first year stays as a thin outline so the change is visible at a glance.
// The x scale is fixed across all years, so a bar's length always means the same number of people.
import { mountTimeline } from "./timeline.js";
import { niceTicks, formatNumber } from "./parse.js";
import { medianAge } from "./storyutil.js";
import { deltaText } from "./delta.js";
import { cohortAt, cohortText, birthRange, validBirthYear, loadBirthYear, saveBirthYear } from "./cohort.js";

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v); parent?.appendChild(n); return n; };
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const lerp = (a, b, t) => a + (b - a) * t;

/** Shares and median for one year's { M, F } band counts. Pure; exported for tests. */
export function yearSummary(row) {
  const both = row.M.map((m, k) => m + row.F[k]);
  const total = both.reduce((a, b) => a + b, 0);
  const share = (a, b) => (both.slice(a, b).reduce((x, y) => x + y, 0) / total) * 100;
  return { total, under15: share(0, 3), over65: share(13, both.length), median: medianAge(both) };
}

export function mountPyramid(root, data, opts = {}) {
  const wrap = document.createElement("div");
  root.innerHTML = "";
  root.appendChild(wrap);
  const readout = document.createElement("p"); readout.className = "pyramid-readout"; root.appendChild(readout);
  // Find your cohort: a birth year (kept on this device only) highlights your age band each year.
  const br = birthRange(data.periods);
  const cohort = document.createElement("form"); cohort.className = "cohort-form"; cohort.noValidate = true;
  cohort.innerHTML = `<label class="cohort-label" for="cohort-year-${opts.id || "p"}">Born in</label>
    <input class="cohort-year" id="cohort-year-${opts.id || "p"}" type="number" inputmode="numeric" min="${br.min}" max="${br.max}" step="1" placeholder="e.g. 1990" autocomplete="off" aria-describedby="cohort-hint-${opts.id || "p"}">
    <button type="submit" class="btn small cohort-go">Find me</button>
    <button type="button" class="btn small cohort-forget" hidden>Forget</button>
    <span class="cohort-hint" id="cohort-hint-${opts.id || "p"}">Stays on this device.</span>
    <p class="cohort-out" aria-live="polite"></p>`;
  root.appendChild(cohort);
  const cIn = cohort.querySelector(".cohort-year"), cOut = cohort.querySelector(".cohort-out"), cForget = cohort.querySelector(".cohort-forget");
  let birth = validBirthYear(loadBirthYear(), data.periods), cohortShown = "";
  const setBirth = (y) => {
    birth = y; saveBirthYear(y); cohortShown = "";
    cForget.hidden = y == null; cohort.classList.toggle("on", y != null);
    tl.redraw();
  };
  cohort.addEventListener("submit", (e) => {
    e.preventDefault();
    const y = validBirthYear(cIn.value.trim(), data.periods);
    if (y == null) { cOut.textContent = `Enter a year from ${br.min} to ${br.max}.`; cIn.setAttribute("aria-invalid", "true"); cIn.focus(); return; }
    cIn.removeAttribute("aria-invalid");
    setBirth(y);
  });
  cForget.addEventListener("click", () => { cIn.value = ""; setBirth(null); cOut.textContent = ""; cIn.focus(); });
  if (birth != null) { cIn.value = String(birth); cForget.hidden = false; cohort.classList.add("on"); }
  const tip = document.createElement("div"); tip.className = "tooltip"; tip.setAttribute("aria-hidden", "true"); root.appendChild(tip);
  const table = document.createElement("details"); table.className = "table-view"; table.innerHTML = `<summary>Data for this year</summary><div class="pyr-table"></div>`; root.appendChild(table);
  const tl = mountTimeline(wrap, { labels: data.periods, times: data.periods.map(Number), msPerPeriod: opts.msPerPeriod, autoplay: opts.autoplay, onPeriod: opts.onPeriod, describe: opts.describe || "Population pyramid", compare: opts.compare });
  const B = data.bands.length;
  // Rate mode (unit "%", e.g. labour-force participation): fixed 0–100 scale, rate wording.
  const pct = data.value.unit === "%";
  const max = pct ? 100 : Math.max(...data.values.flatMap((r) => [...r.M, ...r.F]));
  const fmtV = (v) => (pct ? `${v.toFixed(1)}%` : formatNumber(v));
  let W = 0, parts = null, hover = null, tableAt = -1;

  function build() {
    W = Math.round(tl.plot.clientWidth) || 600;
    const narrow = W < 560, rowH = narrow ? 17 : 21, mid = narrow ? 44 : 56;
    const M = { t: 30, r: 20, b: 42, l: 20 }; // room for the outermost tick label
    const H = M.t + B * rowH + M.b, half = (W - M.l - M.r - mid) / 2, cx = M.l + half + mid / 2;
    const ticks = niceTicks(0, max, narrow ? 3 : 4), x1 = ticks.at(-1);
    const len = (v) => (v / x1) * half;
    const Y = (k) => M.t + (B - 1 - k) * rowH; // band 0 at the bottom
    tl.plot.innerHTML = "";
    const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "chart pyramid-svg", role: "img", "aria-label": opts.describe || "" }, tl.plot);
    const bg = el("text", { x: W - M.r - 4, y: M.t + 40, "text-anchor": "end", class: "bg-period" }, svg);
    const g = el("g", { class: "grid" }, svg);
    for (const t of ticks) for (const s of [-1, 1]) {
      const x = cx + s * (mid / 2 + len(t));
      el("line", { x1: x, x2: x, y1: M.t, y2: M.t + B * rowH }, g);
      el("text", { x, y: M.t + B * rowH + 16, "text-anchor": "middle", class: "tick" }, g).textContent = pct ? `${t}%` : formatNumber(t, "compact");
    }
    el("text", { x: W / 2, y: H - 6, "text-anchor": "middle", class: "axis-label" }, svg).textContent = pct ? `${data.value.label} in each age band (%)` : `${data.value.label} in each 5-year age band (${data.value.unit})`;
    el("rect", { x: cx - mid / 2 - 12, y: 7, width: 10, height: 10, rx: 2, class: "pyr-bar sex-m" }, svg);
    el("text", { x: cx - mid / 2 - 18, y: 16, "text-anchor": "end", class: "legend-label sex-m" }, svg).textContent = "Men";
    el("rect", { x: cx + mid / 2 + 2, y: 7, width: 10, height: 10, rx: 2, class: "pyr-bar sex-f" }, svg);
    el("text", { x: cx + mid / 2 + 18, y: 16, class: "legend-label sex-f" }, svg).textContent = "Women";
    const ages = [];
    for (let k = 0; k < B; k++) { const t = el("text", { x: cx, y: Y(k) + rowH / 2, dy: "0.32em", "text-anchor": "middle", class: "tick age" }, svg); t.textContent = data.bands[k]; ages.push(t); }
    const bars = { M: [], F: [] };
    for (const [sex, s] of [["M", -1], ["F", 1]]) for (let k = 0; k < B; k++) {
      const r = el("rect", { y: Y(k) + 1, height: rowH - 2, rx: 2, class: `pyr-bar sex-${sex.toLowerCase()}` }, svg);
      r.addEventListener("pointerenter", () => { hover = { sex, k }; tl.redraw(); });
      r.addEventListener("pointerleave", () => { hover = null; tip.style.display = "none"; tl.redraw(); });
      bars[sex].push({ r, s });
    }
    // Outline for comparison: the first year, or moment A when comparing (redrawn when A changes).
    const ghosts = { M: el("polyline", { class: "pyr-ghost", "pointer-events": "none" }, svg), F: el("polyline", { class: "pyr-ghost", "pointer-events": "none" }, svg) };
    const ghostLabel = el("text", { x: M.l + 2, y: M.t + B * rowH - 4, class: "guide-label" }, svg);
    const setGhost = (i) => {
      for (const [sex, s] of [["M", -1], ["F", 1]]) {
        const r = data.values[i][sex], pts = [];
        for (let k = 0; k < B; k++) { const x = cx + s * (mid / 2 + len(r[k])); pts.push(`${x.toFixed(1)},${(Y(k) + rowH).toFixed(1)}`, `${x.toFixed(1)},${Y(k).toFixed(1)}`); }
        ghosts[sex].setAttribute("points", pts.join(" "));
        // Re-run the fade-in when the outline moves to a new moment.
        ghosts[sex].classList.remove("cmp-ghost"); void ghosts[sex].getBBox?.(); ghosts[sex].classList.toggle("cmp-ghost", cmpA() >= 0);
      }
    };
    return { cx, mid, len, bars, bg, setGhost, ghostLabel, ghostAt: -1, ages };
  }
  const cmpA = () => tl.compare?.a ?? -1;
  function at(f) {
    const i = Math.floor(f), j = Math.min(i + 1, data.periods.length - 1), t = f - i;
    return { M: data.values[i].M.map((v, k) => lerp(v, data.values[j].M[k], t)), F: data.values[i].F.map((v, k) => lerp(v, data.values[j].F[k], t)) };
  }
  tl.onDraw((f) => {
    if (!W || !parts) parts = build();
    const { cx, mid, len, bars, bg } = parts;
    const row = at(f), i = Math.round(f), A = cmpA(), gi = A >= 0 ? A : 0;
    bg.textContent = data.periods[i];
    if (parts.ghostAt !== gi || parts.ghostOn !== A >= 0) {
      parts.ghostAt = gi; parts.ghostOn = A >= 0; parts.setGhost(gi);
      parts.ghostLabel.textContent = A >= 0 ? `Outline: moment A, ${data.periods[A]}` : `Outline: ${data.periods[0]}`;
    }
    if (tl.compare) tl.compare.setDelta(A >= 0 ? compareLine(A, i) : "");
    const ck = birth != null ? cohortAt(data, i, birth).k : -1;
    parts.ages.forEach((t, k) => t.classList.toggle("cohort", k === ck));
    // One announcement per settled year: quiet while playing, so the live region doesn't chatter.
    cOut.setAttribute("aria-live", tl.playing ? "off" : "polite");
    const ct = birth != null ? cohortText(data, i, birth) : "";
    if (ct !== cohortShown) { cohortShown = ct; if (birth != null) cOut.textContent = ct; }
    for (const sex of ["M", "F"]) bars[sex].forEach(({ r, s }, k) => {
      const w = len(row[sex][k]);
      r.setAttribute("x", (s < 0 ? cx - mid / 2 - w : cx + mid / 2).toFixed(1));
      r.setAttribute("width", Math.max(0, w).toFixed(1));
      r.classList.toggle("active", hover?.sex === sex && hover?.k === k);
      r.classList.toggle("cohort", k === ck);
    });
    if (pct) {
      const r = data.values[i];
      const gaps = r.M.map((m, k) => [m - r.F[k], k]).sort((a, b) => b[0] - a[0]);
      const [g, k] = gaps[0];
      readout.innerHTML = `<b>${esc(data.periods[i])}</b>: widest gap at ages <b>${esc(data.bands[k])}</b>: men ${fmtV(r.M[k])}, women ${fmtV(r.F[k])} (${g.toFixed(1)} points)`;
    } else {
      const sm = yearSummary(data.values[i]);
      readout.innerHTML = `<b>${esc(data.periods[i])}</b>: ${formatNumber(Math.round(sm.total))} residents · median age about <b>${sm.median == null ? "–" : sm.median.toFixed(1)}</b> · aged 65+: <b>${sm.over65.toFixed(1)}%</b> · under 15: <b>${sm.under15.toFixed(1)}%</b>`;
    }
    if (hover) {
      const v = data.values[i][hover.sex][hover.k];
      tip.innerHTML = `<strong>${hover.sex === "M" ? "Men" : "Women"} aged ${esc(data.bands[hover.k])}</strong> · ${esc(data.periods[i])}<div><b>${fmtV(v)}</b>${pct ? "" : " residents"}</div><div>${data.periods[gi]}: ${fmtV(data.values[gi][hover.sex][hover.k])}</div>`;
      tip.style.display = "block";
      const bb = bars[hover.sex][hover.k].r.getBoundingClientRect(), rb = root.getBoundingClientRect();
      tip.style.left = `${Math.min(rb.width - tip.offsetWidth - 4, Math.max(4, bb.left - rb.left + bb.width / 2 - tip.offsetWidth / 2))}px`;
      tip.style.top = `${Math.max(4, bb.top - rb.top - tip.offsetHeight - 6)}px`;
    }
    if (i !== tableAt) {
      tableAt = i;
      table.querySelector(".pyr-table").innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="${esc(data.value.label)} by age band, ${esc(data.periods[i])}"><table><thead><tr><th scope="col">Age</th><th scope="col">Men</th><th scope="col">Women</th></tr></thead><tbody>${data.bands.map((b, k) => `<tr><th scope="row">${esc(b)}</th><td>${fmtV(data.values[i].M[k])}</td><td>${fmtV(data.values[i].F[k])}</td></tr>`).reverse().join("")}</tbody></table></div>`;
    }
  });
  /** One line from A to B: headline measures for counts; the band that moved most for rates. */
  function compareLine(A, i) {
    const lab = `<b>${esc(data.periods[A])} → ${esc(data.periods[i])}</b>`;
    if (A === i) return `${lab}: move the timeline to compare with moment A.`;
    if (pct) {
      let best = null;
      for (const sex of ["M", "F"]) data.values[i][sex].forEach((v, k) => { const d = v - data.values[A][sex][k]; if (!best || Math.abs(d) > Math.abs(best.d)) best = { sex, k, d }; });
      return `${lab}: biggest change, ${best.sex === "M" ? "men" : "women"} aged ${esc(data.bands[best.k])}: ${esc(deltaText(data.values[A][best.sex][best.k], data.values[i][best.sex][best.k], "%", fmtV))}`;
    }
    const a = yearSummary(data.values[A]), b = yearSummary(data.values[i]);
    const years = a.median != null && b.median != null ? `median age ${a.median.toFixed(1)} → ${b.median.toFixed(1)} (${b.median >= a.median ? "+" : "−"}${Math.abs(b.median - a.median).toFixed(1)} years)` : "";
    return `${lab}: ${[years, `aged 65+ ${esc(deltaText(a.over65, b.over65, "%", (v) => `${v.toFixed(1)}%`))}`, `residents ${esc(deltaText(a.total, b.total, "", (v) => formatNumber(Math.round(v))))}`].filter(Boolean).join(" · ")}`;
  }
  const ro = new ResizeObserver(() => { if (Math.round(tl.plot.clientWidth) !== W) { parts = null; W = 0; tl.redraw(); } });
  ro.observe(tl.plot);
  return {
    destroy() { tl.destroy(); ro.disconnect(); },
    get playing() { return tl.playing; }, get period() { return tl.period; },
    play: tl.play, pause: tl.pause, setPeriod: tl.setPeriod, scrubTo: tl.scrubTo, get reducedMotion() { return tl.reducedMotion; },
    get compare() { return tl.compare; },
  };
}

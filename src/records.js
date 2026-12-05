// Dataset page for record tables (no numeric measure): derived, clearly labelled views counted
// from the rows. The view and its column choices live in the URL (?view=&col=&date=).
import { renderChart } from "./chart.js";
import { humanize, formatNumber, formatPeriod, detectWide } from "./parse.js";
import {
  recordRoles, recordViews, countOverTime, countByWeekday, calendarDays, countByCategory,
  categoryOverTime, durations, countByDistrict, hexbin, textSummary,
} from "./recordstats.js";

const NS = "http://www.w3.org/2000/svg";
const el = (tag, attrs = {}, parent) => { const n = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attrs)) if (v != null) n.setAttribute(k, v); parent?.appendChild(n); return n; };
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const n = (v) => Number(v).toLocaleString("en-SG");
const lc = (s) => humanize(s).toLowerCase();
const GRAIN = { day: "day", month: "month", year: "year", quarter: "quarter", half: "half-year", week: "week" };

/** Roles + views for a table, or null if nothing can be counted. */
export function recordPlan(records, fields) {
  // Years as columns is a wide time series (charted as lines), never a record table.
  if (detectWide(fields)) return null;
  const roles = recordRoles(records, fields);
  const views = recordViews(roles);
  return views.some((v) => v.id !== "text") ? { roles, views } : null;
}

let outline = null; // Singapore planning-area outline, a static file from the build (no API call)
const loadOutline = () => (outline ??= fetch("./sg-outline.json").then((r) => (r.ok ? r.json() : null)).catch(() => null));

/**
 * Draw the record view. els: { controls, chart, note, table, state }. ctx: { records, fields,
 * data (loadRows result), plan, params, setParam(k, v), onExport({ heads, rows, title }),
 * loadAll: (() => void) | null, loadingAll: { loaded, total } | null }. Returns a cleanup function.
 */
export function renderRecords(els, ctx) {
  const { records, data, plan, params } = ctx;
  const views = plan.views;
  const view = views.find((v) => v.id === params.get("view")) || views[0];
  const cleanups = [];
  // Coverage: exactly which rows were counted.
  const counted = records.length, total = data.total ?? counted;
  const coverage = data.truncated
    ? `Counted from the ${data.window === "latest" ? "latest" : "first"} ${n(counted)} of ${n(total)} records, so the totals cover only those rows.`
    : `Counted from all ${n(counted)} records.`;
  const allBtn = ctx.loadingAll
    ? `<span class="rec-loading" role="status"><span class="spinner" aria-hidden="true"></span> Counting all records · ${n(ctx.loadingAll.loaded)} of ${n(ctx.loadingAll.total)}… <button type="button" class="btn small" id="rec-cancel">Cancel</button></span>`
    : ctx.loadAll ? `<button type="button" class="btn small" id="rec-all">Count all ${n(total)} records</button>` : "";
  const sel = (id, label, opts, cur) => `<div class="field"><label for="${id}">${label}</label><select id="${id}">${opts.map((o) => `<option value="${esc(o)}"${o === cur ? " selected" : ""}>${esc(humanize(o))}</option>`).join("")}</select></div>`;
  const dates = plan.roles.dates.map((d) => d.id);
  const date = dates.includes(params.get("date")) ? params.get("date") : view.date;
  const cats = plan.roles.cats.map((c) => c.id);
  const cat = cats.includes(params.get("col")) ? params.get("col") : cats[0];
  els.controls.innerHTML = `
    <div class="field seg rec-views" role="radiogroup" aria-label="Derived view">${views.map((v) => `<label><input type="radio" name="rec-view" value="${v.id}"${v === view ? " checked" : ""}><span>${esc(v.label)}</span></label>`).join("")}</div>
    ${["time", "calendar", "cat-time"].includes(view.id) && dates.length > 1 ? sel("rec-date", "Date column", view.id === "calendar" ? plan.roles.dates.filter((d) => d.grain === "day").map((d) => d.id) : dates, date) : ""}
    ${["category", "cat-time"].includes(view.id) && cats.length > 1 ? sel("rec-col", "Category", cats, cat) : ""}`;
  els.controls.querySelectorAll("input[name=rec-view]").forEach((i) => i.addEventListener("change", (e) => ctx.setParam("view", e.target.value === views[0].id ? "" : e.target.value)));
  els.controls.querySelector("#rec-date")?.addEventListener("change", (e) => ctx.setParam("date", e.target.value));
  els.controls.querySelector("#rec-col")?.addEventListener("change", (e) => ctx.setParam("col", e.target.value));

  const chart = els.chart;
  chart.innerHTML = "";
  els.state.innerHTML = ""; els.state.hidden = true;
  const notes = [];
  const head = (title, sub = "") => { chart.insertAdjacentHTML("beforeend", `<p class="axis-title">${esc(title)} <span class="derived">(counted from the rows)</span></p>${sub ? `<p class="rec-sub">${esc(sub)}</p>` : ""}`); };
  const plot = (built, opts) => { const h = document.createElement("div"); h.className = "plot"; chart.appendChild(h); cleanups.push(renderChart(h, built, opts)); };
  let heads = [], rows = [], title = "";

  if (view.id === "time") {
    const colGrain = plan.roles.dates.find((d) => d.id === date)?.grain || "day";
    const c = countOverTime(records, date, { colGrain });
    title = `Number of records per ${GRAIN[c.grain]}, by ${lc(date)}`;
    head(title, `${formatPeriod(c.first, "day")} to ${formatPeriod(c.last, "day")}`);
    const type = c.points.length <= 62 ? "bar" : "line"; // columns for short spans (up to ~2 months of days or 5 years of months)
    plot({ kind: "time", grain: c.grain, series: [{ name: "Records", points: c.points }] }, { type, unit: "", describe: `${type === "bar" ? "Column" : "Line"} chart: ${title}, ${c.points[0].label} to ${c.points.at(-1).label}, counted from the rows.` });
    if (c.partialLast) notes.push(`The last ${GRAIN[c.grain]} (${c.points.at(-1).label}) is incomplete: the newest record is dated ${formatPeriod(c.last, "day")}.`);
    if (c.skipped) notes.push(`${n(c.skipped)} records have no readable ${lc(date)} and are not counted.`);
    notes.push(`Periods with no records are drawn as 0.`);
    heads = [humanize(c.grain), "Records"]; rows = c.points.map((p) => [p.label, p.y]);
  } else if (view.id === "calendar") {
    const cal = calendarDays(records, date);
    const wd = countByWeekday(records, date);
    title = `Records per day, by ${lc(date)}`;
    head(title, `The ${cal.years.length === 1 ? "latest year" : `latest ${cal.years.length} years`} with records; darker means more`);
    drawCalendar(chart, cal);
    chart.insertAdjacentHTML("beforeend", `<p class="axis-title">Records by day of the week <span class="derived">(counted from the rows)</span></p>`);
    plot({ kind: "category", series: [{ name: "Records", points: wd }] }, { type: "bar", unit: "", describe: `Bar chart: records by day of the week, Monday to Sunday.` });
    heads = ["Day of week", "Records"]; rows = wd.map((p) => [p.label, p.y]);
  } else if (view.id === "category") {
    const c = countByCategory(records, cat);
    title = `Number of records by ${lc(cat)}`;
    head(title, `${n(c.distinct)} different values${c.points.some((p) => p.other) ? "; the 15 most common are shown, the rest folded into Other" : ""}`);
    plot({ kind: "category", series: [{ name: "Records", points: c.points }] }, { type: "bar", unit: "", describe: `Bar chart: ${title}, most common first.` });
    if (c.blanks) notes.push(`${n(c.blanks)} records have no ${lc(cat)}.`);
    heads = [humanize(cat), "Records"]; rows = c.points.map((p) => [p.label, p.y]);
  } else if (view.id === "cat-time") {
    const colGrain = plan.roles.dates.find((d) => d.id === date)?.grain || "day";
    const c = categoryOverTime(records, cat, date, { colGrain });
    title = `Number of records per ${GRAIN[c.grain]} by ${lc(cat)}`;
    head(title, `The 6 most common values, the rest as Other; one shared axis`);
    plot({ kind: "time", grain: c.grain, series: c.series }, { type: "line", unit: "", describe: `Line chart: ${title}, ${c.series.length} series.` });
    heads = [humanize(c.grain), ...c.series.map((s) => s.name)];
    rows = c.series[0].points.map((p, i) => [p.label, ...c.series.map((s) => s.points[i].y)]);
  } else if (view.id === "duration") {
    const [a, b] = view.pair;
    const d = durations(records, a, b);
    if (!d) { els.state.hidden = false; els.state.textContent = `Too few records have both ${lc(a)} and ${lc(b)} to show how long it takes.`; }
    else {
      const fmt = (days) => (d.unit === "days" ? `${n(days)} days` : `${(days / d.per).toFixed(1)} ${d.unit}`);
      title = `Time from ${lc(a)} to ${lc(b)}`;
      head(title, `Number of records in each band · median ${fmt(d.median)} · 9 in 10 within ${fmt(d.p90)}`);
      plot({ kind: "category", series: [{ name: "Records", points: d.bins.map((x) => ({ label: x.label, y: x.y })) }] }, { type: "bar", unit: "", describe: `Histogram: ${title}, ${d.n} records, in ${d.unit}.` });
      notes.push(`Counted from the ${n(d.n)} records that have both dates.`);
      if (d.missing) notes.push(`${n(d.missing)} records lack one of the dates (for example, cases still open) and are left out, so this shows only cases that have both.`);
      if (d.negative) notes.push(`${n(d.negative)} records have ${lc(b)} before ${lc(a)} and are left out.`);
      heads = [`Time (${d.unit})`, "Records"]; rows = d.bins.map((x) => [x.label, x.y]);
    }
  } else if (view.id === "map") {
    const hb = hexbin(records, view.geo.lat, view.geo.lon);
    title = `Where the records are`;
    head(title, `Each hexagon counts the records inside it (about ${Math.round(hb.r * 111 * 1.7 * 10) / 10} km across); darker means more`);
    const box = document.createElement("div"); box.className = "rec-map"; chart.appendChild(box);
    loadOutline().then((o) => drawMap(box, hb, o));
    if (hb.outside) notes.push(`${n(hb.outside)} records have no coordinates inside Singapore and are not drawn.`);
    heads = ["Longitude", "Latitude", "Records"]; rows = hb.hexes.sort((p, q) => q.n - p.n).map((h) => [h.lon.toFixed(4), h.lat.toFixed(4), h.n]);
  } else if (view.id === "district") {
    const c = countByDistrict(records, view.postal);
    const shown = c.points.filter((p) => p.y > 0);
    title = `Number of records by postal district`;
    head(title, `From the first two digits of ${lc(view.postal)}; districts in order, D01 to D28`);
    plot({ kind: "category", series: [{ name: "Records", points: shown }] }, { type: "bar", unit: "", describe: `Bar chart: ${title}.` });
    if (shown.length < c.points.length) notes.push(`${c.points.length - shown.length} districts with no records are not shown.`);
    if (c.unknown) notes.push(`${n(c.unknown)} records have no valid 6-digit postal code.`);
    heads = ["Postal district", "Records"]; rows = c.points.map((p) => [p.label, p.y]);
  } else {
    title = "Text and ID columns";
    head(title, "Not charted: these are names, numbers or free text");
    chart.insertAdjacentHTML("beforeend", `<ul class="rec-text">${view.text.map((t) => { const s = textSummary(records, t.id, { private: t.private }); return `<li><strong>${esc(humanize(t.id))}</strong><span>${n(s.distinct)} distinct values${s.allUnique ? " (every record different)" : ""}${s.blanks ? `, ${n(s.blanks)} blank` : ""}</span>${s.private ? `<span class="rec-priv">Values not shown: this column may identify people or cases.</span>` : s.top.length ? `<span>Most common: ${s.top.map((x) => `${esc(x.label)} (${n(x.n)})`).join(", ")}</span>` : ""}</li>`; }).join("")}</ul>`);
    heads = ["Column", "Distinct values"]; rows = view.text.map((t) => [humanize(t.id), textSummary(records, t.id).distinct]);
  }
  els.note.innerHTML = `<span class="rec-cov">${esc(coverage)}</span> ${allBtn} ${esc(notes.join(" "))} <span class="rec-why">This table has one row per record and no number to plot, so these charts count rows.</span>`;
  els.note.querySelector("#rec-all")?.addEventListener("click", () => ctx.loadAll());
  els.note.querySelector("#rec-cancel")?.addEventListener("click", () => ctx.cancelAll?.());
  els.table.innerHTML = rows.length ? `<div class="table-scroll" tabindex="0" role="region" aria-label="Chart data"><table><caption class="sr-only">${esc(title)}, counted from the rows</caption><thead><tr>${heads.map((h) => `<th scope="col">${esc(h)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i ? `<td>${esc(typeof c === "number" ? formatNumber(c) : c)}</td>` : `<th scope="row">${esc(c)}</th>`)).join("")}</tr>`).join("")}</tbody></table></div>` : "";
  if (rows.length) ctx.onExport?.({ heads, rows, title: `${title} (counted from the rows)` });
  return () => cleanups.forEach((f) => f());
}

/** Year rows of week columns × 7 weekday cells, a sequential ramp on --series-1. */
function drawCalendar(chart, cal) {
  const W = Math.max(320, chart.clientWidth || 640), cols = 53, gx = 24, cell = Math.max(4, Math.floor((W - gx - 4) / cols)) - 1;
  const rowH = (cell + 1) * 7 + 18, H = cal.years.length * rowH + 22;
  const svg = el("svg", { viewBox: `0 0 ${W} ${H}`, width: W, height: H, class: "chart rec-cal", role: "img", "aria-label": `Calendar of records per day, ${cal.years.join(", ")}; busiest day ${cal.max} records` });
  cal.years.forEach((y, k) => {
    const oy = k * rowH;
    el("text", { x: 0, y: oy + 12, class: "tick" }, svg).textContent = y;
    const jan1 = Date.UTC(y, 0, 1), off = (new Date(jan1).getUTCDay() + 6) % 7;
    for (let t = jan1; new Date(t).getUTCFullYear() === y; t += 86400000) {
      const i = Math.round((t - jan1) / 86400000) + off, c = Math.floor(i / 7), r = i % 7;
      const v = cal.counts.get(t) || 0;
      const r_ = el("rect", { x: gx + c * (cell + 1), y: oy + 16 + r * (cell + 1), width: cell, height: cell, rx: 1, class: v ? "cal-on" : "cal-off", style: v ? `fill-opacity:${(0.15 + 0.85 * Math.sqrt(v / cal.max)).toFixed(2)}` : null }, svg);
      el("title", {}, r_).textContent = `${new Date(t).toISOString().slice(0, 10)}: ${v} record${v === 1 ? "" : "s"}`;
    }
  });
  const ly = H - 8;
  el("text", { x: gx, y: ly, class: "tick" }, svg).textContent = "Fewer";
  [0.15, 0.4, 0.7, 1].forEach((o, i) => el("rect", { x: gx + 44 + i * 14, y: ly - 9, width: 11, height: 11, rx: 1, class: "cal-on", style: `fill-opacity:${o}` }, svg));
  el("text", { x: gx + 44 + 4 * 14 + 4, y: ly, class: "tick" }, svg).textContent = `More (busiest day: ${cal.max})`;
  chart.appendChild(svg);
}

/** Hexagons over the planning-area outline (if the build wrote one), equirectangular. */
function drawMap(box, hb, outlineData) {
  const W = Math.min(760, Math.max(300, box.clientWidth || 640));
  const B = { lon0: 103.6, lon1: 104.1, lat0: 1.15, lat1: 1.48 };
  const sx = W / (B.lon1 - B.lon0), H = Math.round(((B.lat1 - B.lat0) / hb.k) * sx);
  const X = (lon) => (lon - B.lon0) * sx, Y = (lat) => H - ((lat - B.lat0) / hb.k) * sx;
  const svg = el("svg", { viewBox: `0 0 ${W} ${H + 24}`, width: W, height: H + 24, class: "chart rec-mapsvg", role: "img", "aria-label": `Map of ${hb.points} records in ${hb.hexes.length} hexagons` });
  if (outlineData?.areas) for (const a of outlineData.areas) for (const ring of a.rings) el("path", { d: "M" + ring.map(([lo, la]) => `${X(lo).toFixed(1)},${Y(la).toFixed(1)}`).join("L") + "Z", class: "sg-area" }, svg);
  else el("rect", { x: 0, y: 0, width: W, height: H, class: "sg-frame" }, svg);
  const max = Math.max(...hb.hexes.map((h) => h.n), 1), rpx = hb.r * sx;
  const hex = (cx, cy) => Array.from({ length: 6 }, (_, i) => { const a = (Math.PI / 3) * i + Math.PI / 6; return `${(cx + rpx * Math.cos(a)).toFixed(1)},${(cy + rpx * Math.sin(a)).toFixed(1)}`; }).join(" ");
  for (const h of hb.hexes) {
    const p = el("polygon", { points: hex(X(h.lon), Y(h.lat)), class: "hex", style: `fill-opacity:${(0.2 + 0.8 * Math.sqrt(h.n / max)).toFixed(2)}` }, svg);
    el("title", {}, p).textContent = `${h.n} record${h.n === 1 ? "" : "s"}`;
  }
  el("text", { x: 4, y: H + 18, class: "tick" }, svg).textContent = `${outlineData?.areas ? "Outline: URA Master Plan 2019 planning areas. " : ""}Busiest hexagon: ${max} records.`;
  box.innerHTML = ""; box.appendChild(svg);
}

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseRows } from "../src/parse.js";
import { summarize, caption, pctChange, extreme, downsample } from "../src/insights.js";
import { FEATURED, TOPICS } from "../src/featured.js";

const fx = (f) => parseRows(JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url))));
const pts = (...ys) => ys.map((y, i) => ({ x: Date.UTC(2015 + i, 0, 1), label: String(2015 + i), y }));

test("pctChange: first to last, refuses zero/negative bases", () => {
  assert.equal(pctChange(pts(100, 120, 138)).pct, 38);
  assert.ok(Math.abs(pctChange(pts(200, 150)).pct + 25) < 1e-9);
  assert.equal(pctChange(pts(0, 5)), null);
  assert.equal(pctChange(pts(-3, 5)), null);
  assert.equal(pctChange(pts(5)), null);
});
test("extreme picks the first max/min", () => {
  assert.equal(extreme(pts(1, 9, 9, 2), "max").label, "2016");
  assert.equal(extreme(pts(4, 1, 7), "min").label, "2016");
});
test("caption texts", () => {
  const s = { kind: "time", points: pts(100, 120, 138), unit: "", y: "value", yLabel: "", seriesName: "" };
  assert.deepEqual(caption(s, "change"), { kind: "change", text: "Up 38% since 2015" });
  assert.deepEqual(caption({ ...s, points: pts(200, 150) }, "change"), { kind: "change", text: "Down 25% since 2015" });
  assert.deepEqual(caption({ ...s, points: pts(100, 100.2) }, "change"), { kind: "change", text: "Little changed since 2015" });
  assert.deepEqual(caption({ ...s, points: pts(100, 103.44) }, "change"), { kind: "change", text: "Up 3.4% since 2015" });
  assert.equal(caption(s, "peak").text, "Peak: 2017 (138)");
  assert.equal(caption(s, "low").text, "Low: 2015 (100)");
  assert.equal(caption(s, "latest").text, "Latest: 2017 · 138");
  assert.equal(caption({ ...s, points: pts(0, 5) }, "change"), null, "no % on a zero base");
});
test("auto caption: change for levels, peak for rates and percentages", () => {
  const base = { kind: "time", points: pts(2, 4, 3), y: "value", yLabel: "", seriesName: "" };
  assert.equal(caption({ ...base, unit: "" }).kind, "change");
  assert.equal(caption({ ...base, unit: "%" }).kind, "peak");
  assert.equal(caption({ ...base, unit: "", y: "unemployment_rate" }).kind, "peak");
  assert.equal(caption({ ...base, unit: "", seriesName: "Mean Air Temperature" }).kind, "peak");
  assert.equal(caption({ ...base, unit: "", points: pts(5, 5.01) }).kind, "peak", "tiny change -> peak");
});

test("summarize long monthly data: picks one series, averages, captions", () => {
  const s = summarize(fx("rows-d_fx_resale_monthly.json"));
  assert.equal(s.kind, "time");
  assert.equal(s.seriesName, "3 ROOM", "no headline row -> first series seen");
  assert.equal(s.points.length, 94);
  assert.equal(s.points[0].label, "Jan 2019");
  // Monthly data: change compares the mean of the first and last COMPLETE years (2019, 2025),
  // not Jan 2019 vs Oct 2026. Check against an independent computation.
  const c = caption(s, "change");
  const recs = fx("rows-d_fx_resale_monthly.json").records.filter((r) => r.flat_type === "3 ROOM");
  const monthMean = (m) => { const v = recs.filter((r) => r.month === m).map((r) => +r.resale_price); return v.reduce((a, b) => a + b) / v.length; };
  const yearMean = (y) => { const ms = Array.from({ length: 12 }, (_, i) => monthMean(`${y}-${String(i + 1).padStart(2, "0")}`)); return ms.reduce((a, b) => a + b) / 12; };
  const expected = Math.round(((yearMean(2025) - yearMean(2019)) / yearMean(2019)) * 100);
  assert.equal(c.text, `Up ${expected}%, 2019 to 2025 (yearly average)`);
});
test("summarize wide SingStat-style table: headline row preferred", () => {
  const s = summarize(fx("rows-d_fx_cpi_wide.json"));
  assert.equal(s.seriesName, "All Items");
  assert.equal(s.grain, "quarter");
  assert.equal(s.points[0].label, "2018 Q1");
});
test("summarize category data: top caption names the leader", () => {
  const data = fx("rows-d_fx_bus_stops.json");
  const s = summarize(data);
  assert.equal(s.kind, "category");
  assert.equal(s.categories, 12, "capped bars");
  const top = data.records.reduce((a, b) => (+b.number_of_bus_stops > +a.number_of_bus_stops ? b : a));
  assert.equal(caption(s).text, `Highest of 12 by planning area: ${top.planning_area} (${top.number_of_bus_stops})`);
  assert.equal(caption(s, "change"), null);
});
test("summarize refuses partial, empty or non-numeric data", () => {
  const d = fx("rows-d_fx_bus_stops.json");
  assert.equal(summarize({ ...d, total: d.records.length + 1 }), null, "truncated -> no card");
  assert.equal(summarize({ records: [], fields: [], total: 0 }), null);
  assert.equal(summarize(fx("rows-d_fx_directory.json")), null);
});
test("downsample keeps ends and extremes", () => {
  const p = pts(...Array.from({ length: 300 }, (_, i) => (i === 137 ? 999 : i === 211 ? -5 : i % 7)));
  const d = downsample(p, 50);
  assert.ok(d.length <= 52);
  assert.equal(d[0], p[0]); assert.equal(d.at(-1), p.at(-1));
  assert.ok(d.some((q) => q.y === 999) && d.some((q) => q.y === -5));
});
test("featured list is well-formed", () => {
  const keys = new Set(TOPICS.map((t) => t.key));
  const ids = new Set();
  for (const f of FEATURED) {
    assert.match(f.id, /^d_[0-9a-f]{32}$/, f.id);
    assert.ok(keys.has(f.topic), f.topic);
    assert.ok(!ids.has(f.id), "duplicate " + f.id); ids.add(f.id);
    assert.ok(["auto", "change", "peak", "low", "latest", "top"].includes(f.caption));
  }
  for (const t of TOPICS) assert.ok(FEATURED.some((f) => f.topic === t.key), "empty shelf " + t.key);
});

// ---- fixes for captions seen on the first live deploy (Dec 2026) ----
const yearsLong = (from, to, rows) => {
  const out = [];
  for (let y = from; y <= to; y++) for (const [label, f] of rows) out.push({ year: String(y), level_1: label, value: String(f(y - from)) });
  return out;
};
const longRows = (records) => ({ records, fields: ["year", "level_1", "value"], total: records.length });

test("fix 1: stacked measures are never summed (ridership-style long table)", () => {
  // Real tables stack very different measures; adding them made "Up 47697%".
  const data = longRows(yearsLong(1990, 2024, [
    ["Average Daily Ridership - MRT", (i) => 600 + i * 60],
    ["Average Daily Ridership - Bus", (i) => 3000 + i * 20],
    ["Number Of Bus Services", (i) => 200 + i],
    ["Rail Network Length (Kilometre)", (i) => (i > 20 ? 1e6 : 67 + i * 5)],
  ]));
  const s = summarize(data);
  assert.equal(s.seriesName, "Average Daily Ridership - MRT", "first measure, no summing");
  const mrt = data.records.filter((r) => r.level_1 === s.seriesName);
  const pct = Math.round(((+mrt.at(-1).value - +mrt[0].value) / +mrt[0].value) * 100);
  assert.equal(caption(s, "auto").text, `Up ${pct}% since 1990`);
  assert.ok(pct < 1000);
});
test("fix 1b: prefer hint picks the intended measure; headline label wins by default", () => {
  const data = longRows(yearsLong(2000, 2010, [["Bus", (i) => 10 + i], ["Total", (i) => 100 + i], ["MRT", (i) => 50 + i]]));
  assert.equal(summarize(data).seriesName, "Total");
  assert.equal(summarize(data, { prefer: /mrt/i }).seriesName, "MRT");
});
test("fix 2: seasonal monthly series compare complete years, not first vs last month", () => {
  // Rainfall-like: big seasonal swing, flat across years. Jan 1975 (wet) vs Oct 2025 (dry) read "Down 62%".
  const recs = [];
  for (let y = 1975; y <= 2025; y++) for (let m = 1; m <= 12; m++) {
    if (y === 2025 && m > 10) break;
    recs.push({ month: `${y}-${String(m).padStart(2, "0")}`, total_rainfall: String(m === 1 ? 260 : m === 10 ? 100 : 160) });
  }
  const s = summarize({ records: recs, fields: ["month", "total_rainfall"], total: recs.length });
  assert.equal(s.annual.fromYear, 1975); assert.equal(s.annual.toYear, 2024, "2025 is incomplete");
  assert.equal(caption(s, "change").text, "Little changed, 1975 to 2024 (yearly average)");
  assert.equal(caption(s, "auto").kind, "peak", "flat across years -> auto describes the peak instead");
  assert.ok(s.points.length <= 120, "sparkline still thinned");
});
test("fix 2b: fewer than two complete years -> no change caption (auto falls back to peak)", () => {
  const recs = ["2024-11", "2024-12", "2025-01", "2025-02"].map((m, i) => ({ month: m, v: String(10 + i) }));
  const s = summarize({ records: recs, fields: ["month", "v"], total: 4 });
  assert.equal(caption(s, "change"), null);
  assert.equal(caption(s).kind, "peak");
});
test("fix 3: fiscal-position style table reads one line, not the sum of all % lines", () => {
  const data = longRows(yearsLong(2015, 2024, [
    ["Operating Revenue (% Of GDP)", () => 16.2], ["Total Expenditure (% Of GDP)", () => 17.9],
    ["Overall Fiscal Position (% Of GDP)", (i) => (i % 2 ? -1.2 : 0.8)], ["Net Investment Returns Contribution (% Of GDP)", () => 3.4]]));
  const s = summarize(data, { prefer: /overall fiscal/i });
  assert.equal(s.seriesName, "Overall Fiscal Position (% Of GDP)");
  assert.equal(caption(s, "latest").text, "Latest: 2024 · -1.2% of GDP");
  // Without a hint the default is still a single named line, never a sum (old bug: 74.4).
  const d = summarize(data);
  assert.equal(d.seriesName, "Total Expenditure (% Of GDP)", "a 'Total …' label is the default headline");
  assert.equal(caption(d, "latest").text, "Latest: 2024 · 17.9% of GDP");
});
test("fix 4: births table picks live-births, not births + rates added together", () => {
  const data = longRows(yearsLong(1960, 2024, [
    ["Total Live-Births", (i) => 61775 - i * 450], ["Crude Birth Rate (Per 1,000 Residents)", (i) => 37.5 - i * 0.45],
    ["Total Fertility Rate (Per Female)", (i) => 5.76 - i * 0.075]]));
  const s = summarize(data, { prefer: /live-?births/i });
  assert.equal(s.seriesName, "Total Live-Births");
  const first = 61775, last = 61775 - 64 * 450;
  assert.equal(caption(s, "change").text, `Down ${Math.round(((first - last) / first) * 100)}% since 1960`);
});
test("measureFilters leaves single-measure tables alone", async () => {
  const { measureFilters, inferSpec } = await import("../src/parse.js");
  const d = fx("rows-d_fx_resale_monthly.json");
  assert.deepEqual(inferSpec(d.records, d.fields).filters, []);
  const w = fx("rows-d_fx_cpi_wide.json");
  assert.equal(summarize(w).seriesName, "All Items");
  assert.equal(measureFilters([{ a: "x", v: "1" }], ["a", "v"], { x: "a", y: "v", xKind: "category" }).length, 0);
});

// ---- second live round (Dec 2026) ----
test("fiscal: keeps the source's one decimal, adds % of GDP, flags a budget estimate", async () => {
  const recs = [];
  for (let y = 2015; y <= 2026; y++) {
    recs.push({ year: String(y), level_1: "Overall Fiscal Position", value: y === 2026 ? "1.0" : (y % 2 ? "-1.2" : "0.8"), remarks: y === 2026 ? "Budget estimate" : "" });
    recs.push({ year: String(y), level_1: "Operating Revenue", value: "16.2", remarks: "" });
  }
  const s = summarize({ records: recs, fields: ["year", "level_1", "value", "remarks"], total: recs.length }, { prefer: /overall fiscal/i, unit: "% of GDP" });
  assert.equal(s.decimals, 1);
  assert.equal(s.estimate, "budget");
  assert.equal(caption(s, "latest").text, "Latest: 2026 (budget) · 1.0% of GDP");
  // No estimate marker -> no note.
  const plain = summarize({ records: recs.map((r) => ({ ...r, remarks: "" })), fields: ["year", "level_1", "value", "remarks"], total: recs.length }, { prefer: /overall fiscal/i, unit: "% of GDP" });
  assert.equal(caption(plain, "latest").text, "Latest: 2026 · 1.0% of GDP");
});

const hdbMedian = ({ national = false } = {}) => {
  // Shape of HDB "median resale prices by town and flat type": quarter | town | flat_type | price,
  // one row per (quarter, town, flat type); small flat types are mostly "-" or "na".
  const towns = ["ANG MO KIO", "BEDOK", "PUNGGOL", ...(national ? ["SINGAPORE"] : [])];
  const types = ["1-ROOM", "2-ROOM", "3-ROOM", "4-ROOM", "5-ROOM"];
  const base = { "ANG MO KIO": 400000, BEDOK: 380000, PUNGGOL: 450000, SINGAPORE: 420000 };
  const recs = [];
  for (let y = 2018; y <= 2024; y++) for (let q = 1; q <= 4; q++) for (const t of towns) for (const ft of types) {
    const k = (y - 2018) * 4 + q;
    const blank = ft === "1-ROOM" ? k % 9 !== 0 : ft === "2-ROOM" ? k % 3 !== 0 : false;
    recs.push({ quarter: `${y}-Q${q}`, town: t, flat_type: ft, price: blank ? (k % 2 ? "-" : "na") : String(Math.round(base[t] * (1 + types.indexOf(ft) * 0.25) * (1 + k * 0.01))) });
  }
  return { records: recs, fields: ["quarter", "town", "flat_type", "price"], total: recs.length };
};
test("HDB median-by-town shape: one flat type, median across towns, slice named", () => {
  const data = hdbMedian();
  const s = summarize(data, { prefer: /4.?room/i });
  assert.equal(s.seriesName, "4-ROOM · median across 3 towns");
  assert.equal(s.points.length, 28);
  // Independent median for 2018 Q1, 4-ROOM.
  const v = data.records.filter((r) => r.quarter === "2018-Q1" && r.flat_type === "4-ROOM").map((r) => +r.price).sort((a, b) => a - b);
  assert.equal(s.points[0].y, v[1]);
  assert.match(caption(s, "auto").text, /^Up \d+%, 2018 to 2024 \(yearly average\)$/);
});
test("HDB shape without a hint skips mostly-blank flat types; national row wins over a median", () => {
  const s = summarize(hdbMedian());
  assert.notEqual(s.seriesName.split(" · ")[0], "1-ROOM");
  assert.notEqual(s.seriesName.split(" · ")[0], "2-ROOM");
  const n = summarize(hdbMedian({ national: true }), { prefer: /4.?room/i });
  assert.equal(n.seriesName, "4-ROOM · SINGAPORE", "the source's own spelling");
});
test("transaction-level rows are not described as a median across towns", () => {
  const s = summarize(fx("rows-d_fx_resale_monthly.json"));
  assert.equal(s.seriesName, "3 ROOM");
});
test("units from labels are shortened (°C, mm, % of GDP) and kept out of rates' change captions", async () => {
  const { normUnit, fmtVal } = await import("../src/insights.js");
  assert.equal(normUnit("Degree Celsius"), "°C");
  assert.equal(normUnit("% Of GDP"), "% of GDP");
  assert.equal(normUnit("Millimetre"), "mm");
  assert.equal(fmtVal(34.4, "°C", 1), "34.4°C");
  assert.equal(fmtVal(765.9, "mm", 1), "765.9 mm");
  assert.equal(fmtVal(1, "% of GDP", 1), "1.0% of GDP");
  assert.equal(fmtVal(420000, "S$", 0), "S$420,000");
  const recs = []; for (let y = 1990; y <= 2000; y++) recs.push({ year: String(y), DataSeries: "x", v: "1" });
  const s = summarize({ records: [1990, 1991, 1992].map((y, i) => ({ year: String(y), level_1: "Air Temperature Means Daily Maximum (Degree Celsius)", value: String(31 + i * 0.1) })).concat(
    [1990, 1991, 1992].map((y) => ({ year: String(y), level_1: "Total Rainfall (Millimetre)", value: "2100" }))), fields: ["year", "level_1", "value"], total: 6 }, { prefer: /temperature/i });
  assert.equal(s.unit, "°C");
  assert.equal(caption(s, "auto").text, "Peak: 1992 (31.2°C)");
});

// ---- third live round ----
test("towns spelled differently across years are counted once (26, not 52)", () => {
  const recs = [];
  const towns = ["ANG MO KIO", "BEDOK", "PUNGGOL"];
  for (let y = 2010; y <= 2020; y++) for (let q = 1; q <= 4; q++) for (const t of towns) {
    const name = y < 2015 ? t : t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()); // era-specific spelling
    recs.push({ quarter: `${y}-Q${q}`, town: ` ${name} `, flat_type: "4-RM", median_rent: String(2000 + y * 10 + towns.indexOf(t) * 100) });
  }
  const s = summarize({ records: recs, fields: ["quarter", "town", "flat_type", "median_rent"], total: recs.length });
  assert.equal(s.seriesName, "median across 3 towns");
});
test("rent spelling: the 4-room hint matches HDB's '4-RM' and the median label is applied", async () => {
  const { FEATURED } = await import("../src/featured.js");
  const rent = FEATURED.find((f) => f.id === "d_23000a00c52996c55106084ed0339566");
  assert.ok(rent.prefer.test("4-RM") && rent.prefer.test("4-ROOM") && rent.prefer.test("4-room") && !rent.prefer.test("14-RM"));
  const recs = [];
  for (let y = 2018; y <= 2024; y++) for (let q = 1; q <= 4; q++) for (const t of ["BEDOK", "TAMPINES"]) for (const ft of ["1-RM", "2-RM", "3-RM", "4-RM", "5-RM"]) {
    const blank = ft === "1-RM" || (ft === "2-RM" && q !== 1);
    recs.push({ quarter: `${y}-Q${q}`, town: t, flat_type: ft, median_rent: blank ? (q % 2 ? "na" : "-") : String(1500 + ["3-RM", "4-RM", "5-RM"].indexOf(ft) * 400 + (y - 2018) * 120) });
  }
  const s = summarize({ records: recs, fields: ["quarter", "town", "flat_type", "median_rent"], total: recs.length }, { prefer: rent.prefer, unit: rent.unit });
  assert.equal(s.seriesName, "4-RM · median across 2 towns");
  assert.match(caption(s, "auto").text, /^Up \d+(\.\d)?%, 2018 to 2024 \(yearly average\)$/);
});
test("wide tables whose labels carry no unit still get one from the measure's name", () => {
  // Live label: "Air Temperature Means Daily Maximum" with no "(Degree Celsius)".
  const w = { DataSeries: "Air Temperature Means Daily Maximum", "1983": "34.4", "1984": "32.1", "1985": "31.9" };
  const r = { DataSeries: "Total Rainfall", "1983": "2100.5", "1984": "1900.2", "1985": "2300.1" };
  const s = summarize({ records: [w, r], fields: ["DataSeries", "1985", "1984", "1983"], total: 2 }, { prefer: /temperature/i });
  assert.equal(s.seriesName, "Air Temperature Means Daily Maximum");
  assert.equal(s.unit, "°C");
  assert.equal(caption(s, "peak").text, "Peak: 1983 (34.4°C)");
  const rain = summarize({ records: [w, r], fields: ["DataSeries", "1985", "1984", "1983"], total: 2 }, { prefer: /rainfall/i });
  assert.equal(caption(rain, "peak").text, "Peak: 1985 (2,300.1 mm)");
});

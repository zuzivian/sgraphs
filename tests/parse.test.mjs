import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  parseCatalogPage, parseRows, toNumber, parsePeriod, formatPeriod, inferSpec, buildSeries,
  detectWide, wideToLong, buildIndex, search, niceTicks, guessUnit, humanize, isChartable,
} from "../src/parse.js";

const fx = (f) => JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url)));

test("parseCatalogPage normalises v2 datasets", () => {
  const { datasets, pages } = parseCatalogPage(fx("catalog-page-1.json"));
  assert.equal(pages, 2);
  assert.equal(datasets.length, 5);
  assert.deepEqual(Object.keys(datasets[0]).sort(), ["agency", "coverageEnd", "coverageStart", "format", "id", "name", "updated"]);
  assert.equal(datasets[0].id, "d_fx_resale_monthly");
});
test("parseCatalogPage rejects error envelopes", () => {
  assert.throws(() => parseCatalogPage({ code: 1, errorMsg: "boom" }), /boom/);
  assert.throws(() => parseCatalogPage(null), /Unexpected/);
});
test("isChartable keeps CSV only", () => {
  const { datasets } = parseCatalogPage(fx("catalog-page-2.json"));
  assert.deepEqual(datasets.filter(isChartable).map((d) => d.format), ["CSV", "CSV", "CSV", "CSV"]);
});

test("parseRows handles datastore_search and drops _id", () => {
  const r = parseRows(fx("rows-d_fx_bus_stops.json"));
  assert.deepEqual(r.fields, ["planning_area", "region", "number_of_bus_stops"]);
  assert.equal(r.total, 15);
});
test("parseRows handles v2 list-rows shape and errors", () => {
  const r = parseRows({ code: 0, data: { rows: [{ a: 1, b: "x" }] } });
  assert.deepEqual(r.fields, ["a", "b"]);
  assert.throws(() => parseRows({ success: false, error: { message: "Not found" } }), /Not found/);
});

test("toNumber", () => {
  assert.equal(toNumber("1,234.5"), 1234.5);
  assert.equal(toNumber("$12"), 12);
  assert.equal(toNumber("(3)"), -3);
  assert.equal(toNumber("45%"), 45);
  for (const v of ["na", "-", "", null, "abc", "1.2.3"]) assert.equal(toNumber(v), null, String(v));
});

test("parsePeriod covers data.gov.sg formats", () => {
  const cases = {
    "2019": ["year", Date.UTC(2019, 0, 1)], "2019-03": ["month", Date.UTC(2019, 2, 1)], "2019-03-15": ["day", Date.UTC(2019, 2, 15)],
    "2019Q2": ["quarter", Date.UTC(2019, 3, 1)], "2019-Q2": ["quarter", Date.UTC(2019, 3, 1)], "2019 2Q": ["quarter", Date.UTC(2019, 3, 1)],
    "2019Mar": ["month", Date.UTC(2019, 2, 1)], "Mar-2019": ["month", Date.UTC(2019, 2, 1)], "2019-H2": ["half", Date.UTC(2019, 6, 1)],
  };
  for (const [s, [grain, t]] of Object.entries(cases)) assert.deepEqual(parsePeriod(s), { grain, t }, s);
  for (const s of ["hello", "2019-13", "12345", "", null]) assert.equal(parsePeriod(s), null, String(s));
});
test("formatPeriod", () => {
  assert.equal(formatPeriod(Date.UTC(2019, 3, 1), "quarter"), "2019 Q2");
  assert.equal(formatPeriod(Date.UTC(2019, 2, 1), "month"), "Mar 2019");
  assert.equal(formatPeriod(Date.UTC(2019, 0, 1), "year"), "2019");
});

test("inferSpec picks a time line with a split for long data", () => {
  const { records, fields } = parseRows(fx("rows-d_fx_resale_monthly.json"));
  const s = inferSpec(records, fields);
  assert.equal(s.x, "month"); assert.equal(s.y, "resale_price"); assert.equal(s.series, "flat_type");
  assert.equal(s.type, "line"); assert.equal(s.agg, "mean");
});
test("buildSeries averages per month per series, sorted by time", () => {
  const { records, fields } = parseRows(fx("rows-d_fx_resale_monthly.json"));
  const b = buildSeries(records, inferSpec(records, fields));
  assert.equal(b.kind, "time"); assert.equal(b.grain, "month");
  assert.deepEqual(b.series.map((s) => s.name), ["3 ROOM", "4 ROOM", "5 ROOM", "EXECUTIVE"]);
  const pts = b.series[0].points;
  assert.equal(pts.length, 94);
  assert.ok(pts.every((p, i) => !i || p.x > pts[i - 1].x));
  assert.equal(pts[0].n, 3);
  assert.equal(pts[0].label, "Jan 2019");
});
test("wide tables are detected and reshaped", () => {
  const { records, fields } = parseRows(fx("rows-d_fx_cpi_wide.json"));
  const w = detectWide(fields);
  assert.equal(w.labelField, "DataSeries");
  const long = wideToLong(records, w);
  const s = inferSpec(long, ["period", "series", "value"]);
  assert.equal(s.x, "period"); assert.equal(s.y, "value"); assert.equal(s.series, "series"); assert.equal(s.grain, "quarter");
  const b = buildSeries(long, s);
  assert.equal(b.series.length, 4);
  assert.equal(b.series[0].points[0].label, "2018 Q1");
});
test("category data becomes a sorted bar chart", () => {
  const { records, fields } = parseRows(fx("rows-d_fx_bus_stops.json"));
  const s = inferSpec(records, fields);
  assert.equal(s.xKind, "category"); assert.equal(s.x, "planning_area"); assert.equal(s.type, "bar");
  const b = buildSeries(records, s);
  const ys = b.series[0].points.map((p) => p.y);
  assert.deepEqual(ys, ys.slice().sort((a, b) => b - a));
});
test("buildSeries folds to the largest series", () => {
  const recs = []; for (let i = 0; i < 10; i++) recs.push({ y: "2020", k: "s" + i, v: String(i + 1) });
  const b = buildSeries(recs, { x: "y", y: "v", series: "k", xKind: "time", agg: "sum" }, { maxSeries: 3 });
  assert.equal(b.series.length, 3); assert.equal(b.foldedSeries, 7);
  assert.deepEqual(b.series.map((s) => s.name).sort(), ["s7", "s8", "s9"]);
});
test("inferSpec returns null when nothing is numeric", () => {
  assert.equal(inferSpec([{ a: "x", b: "y" }, { a: "z", b: "w" }], ["a", "b"]), null);
  assert.equal(inferSpec([], ["a"]), null);
});

test("search ranks name matches, requires all terms, matches agency", () => {
  const { datasets } = parseCatalogPage(fx("catalog-page-1.json"));
  const idx = buildIndex(datasets);
  assert.equal(search(idx, "resale")[0].id, "d_fx_resale_monthly");
  assert.equal(search(idx, "resale rainfall").length, 0);
  assert.ok(search(idx, "land transport").some((d) => d.id === "d_fx_rail_ridership"));
  assert.equal(search(idx, "  ").length, 0);
  assert.equal(search(idx, "PRICE")[0].id, "d_fx_resale_monthly");
});

test("niceTicks", () => {
  assert.deepEqual(niceTicks(0, 97, 5), [0, 20, 40, 60, 80, 100]);
  assert.deepEqual(niceTicks(0.1, 0.9, 4), [0, 0.2, 0.4, 0.6, 0.8, 1]);
  assert.ok(niceTicks(5, 5).length >= 2);
});
test("guessUnit and humanize", () => {
  assert.equal(guessUnit("price (S$)"), "S$");
  assert.equal(guessUnit("resale_price"), "S$");
  assert.equal(guessUnit("unemployment_rate"), "%");
  assert.equal(guessUnit("number_of_bus_stops"), "");
  assert.equal(humanize("number_of_bus_stops"), "Number of bus stops");
});

test("formatNumber scales precision", async () => {
  const { formatNumber } = await import("../src/parse.js");
  assert.equal(formatNumber(388333.333), "388,333");
  assert.equal(formatNumber(195.1234), "195.1");
  assert.equal(formatNumber(3.14159), "3.14");
  assert.equal(formatNumber(1250000, "compact"), "1.3M");
  assert.equal(formatNumber(null), "–");
});

// ---- defensive list-rows shapes ----
test("parseRows: v2 rows as objects, columns detected from first rows (union)", () => {
  const r = parseRows({ code: 0, data: { rows: [{ month: "2020-01", value: "1,200" }, { month: "2020-02", value: "1,300", note: "p" }] } });
  assert.deepEqual(r.fields, ["month", "value", "note"]);
  assert.equal(r.total, 2);
});
test("parseRows: v2 rows as arrays with column names", () => {
  const r = parseRows({ code: 0, data: { columns: [{ name: "year" }, "count"], rows: [["2019", "5"], ["2020", "7"]], total: 2 } });
  assert.deepEqual(r.fields, ["year", "count"]);
  assert.deepEqual(r.records[1], { year: "2020", count: "7" });
});
test("parseRows: empty v2 data and junk rows don't throw", () => {
  assert.deepEqual(parseRows({ code: 0, data: {} }), { records: [], fields: [], total: 0 });
  assert.equal(parseRows({ code: 0, data: { rows: [null, 3, { a: 1 }] } }).records.length, 1);
});
test("numeric strings are coerced; v2 rows chart end to end", () => {
  const { records, fields } = parseRows({ code: 0, data: { rows: [
    { quarter: "2020-Q1", amount: "1,000" }, { quarter: "2020-Q2", amount: " 1,500 " }, { quarter: "2020-Q3", amount: "na" }, { quarter: "2020-Q4", amount: "2000.5" }] } });
  const s = inferSpec(records, fields);
  assert.equal(s.x, "quarter"); assert.equal(s.y, "amount");
  const b = buildSeries(records, s);
  assert.deepEqual(b.series[0].points.map((p) => p.y), [1000, 1500, 2000.5]);
});
test("parsePeriod: ISO timestamps and dd/mm/yyyy", () => {
  assert.deepEqual(parsePeriod("2021-07-04T08:00:00+08:00"), { t: Date.UTC(2021, 6, 4), grain: "day" });
  assert.deepEqual(parsePeriod("04/07/2021"), { t: Date.UTC(2021, 6, 4), grain: "day" });
  assert.equal(parsePeriod("31/02/2021"), null);
  assert.equal(parsePeriod("2021-02-30"), null);
});
test("retryAfterMs honours seconds and HTTP dates, with a cap and a fallback", async () => {
  globalThis.localStorage ??= undefined;
  const { retryAfterMs } = await import("../src/api.js");
  assert.equal(retryAfterMs("3"), 3000);
  assert.equal(retryAfterMs("999"), 60000);
  const now = Date.parse("2026-12-02T00:00:00Z");
  assert.equal(retryAfterMs("Wed, 02 Dec 2026 00:00:05 GMT", 0, now), 5000);
  assert.equal(retryAfterMs(null, 0), 10000);
  assert.equal(retryAfterMs("garbage", 1), 20000);
});

// ---- shapes confirmed from the live deploy log (Dec 2026) ----
test("live shape: numeric-typed fields holding strings still chart (RPI)", () => {
  const { records, fields, total } = parseRows(JSON.parse(readFileSync(new URL("./fixtures/rows-d_fx_live_shape_rpi.json", import.meta.url))));
  assert.deepEqual(fields, ["quarter", "index"]);
  assert.equal(total, 5);
  const s = inferSpec(records, fields);
  assert.equal(s.x, "quarter"); assert.equal(s.y, "index"); assert.equal(s.grain, "quarter");
  const b = buildSeries(records, s);
  assert.deepEqual(b.series[0].points.map((p) => p.y), [24.3, 24.4, 25, 24.7, 24.9]);
  assert.equal(b.series[0].points[0].label, "1990 Q1");
});
test("live shape: metadata keys (managedBy, datasetSize, isDeprecated, coverage)", async () => {
  const { parseDatasetMeta, formatBytes, isDeprecatedRecord } = await import("../src/parse.js");
  const m = parseDatasetMeta({ code: 0, data: { datasetId: "d_q", createdAt: "2019-01-01", name: "Resale Flat Prices", collectionIds: ["189"], format: "CSV", lastUpdatedAt: "2026-12-01T10:00:00+08:00", managedBy: "Housing & Development Board", coverageStart: "2017-01-01T00:00:00+08:00", coverageEnd: "2026-11-30T00:00:00+08:00", isDeprecated: false, contactEmails: ["x@example.com"], datasetSize: 23456789, columnMetadata: {} } }, "d_q");
  assert.deepEqual([m.name, m.agency, m.size, m.deprecated, m.coverageStart.slice(0, 10)], ["Resale Flat Prices", "Housing & Development Board", 23456789, false, "2017-01-01"]);
  assert.equal(m.description, "", "description is sometimes missing");
  assert.equal(parseDatasetMeta({ code: 0, data: { name: "Old", isDeprecated: true } }, "d").deprecated, true);
  assert.equal(formatBytes(23456789), "22 MB");
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(1536), "1.5 KB");
  assert.ok(isDeprecatedRecord({ status: "deprecated" }) && !isDeprecatedRecord({ status: "active" }));
});
test("catalogue entries carry a deprecated flag only when the API says so", () => {
  const { datasets } = parseCatalogPage({ code: 0, data: { pages: 1, datasets: [
    { datasetId: "d_a", name: "A", format: "CSV", isDeprecated: true }, { datasetId: "d_b", name: "B", format: "CSV", status: "active" }] } });
  assert.equal(datasets[0].deprecated, true);
  assert.equal("deprecated" in datasets[1], false);
});

test("niceTicks always covers the maximum (no line above the top gridline)", () => {
  const t = niceTicks(32975, 61775, 5);
  assert.ok(t.at(-1) >= 61775, t.join(","));
  assert.ok(t[0] <= 32975);
  for (const [lo, hi] of [[0, 97], [0.1, 0.9], [-3, 7], [1e6, 1.04e6], [5, 5]]) {
    const u = niceTicks(lo, hi, 5);
    assert.ok(u[0] <= lo && u.at(-1) >= hi, `${lo}..${hi}: ${u}`);
  }
});

test("four-digit values that look like years are still numbers once another column is the time axis", () => {
  const recs = [1990, 1991, 1992, 1993].map((y, i) => ({ year: String(y), total_rainfall: String(2000 + i * 50) }));
  const s = inferSpec(recs, ["year", "total_rainfall"]);
  assert.equal(s.x, "year"); assert.equal(s.y, "total_rainfall");
  assert.deepEqual(buildSeries(recs, s).series[0].points.map((p) => p.y), [2000, 2050, 2100, 2150]);
});

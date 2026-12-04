import { test } from "node:test";
import assert from "node:assert/strict";
import { topicOf, frequencyOf, spanOf, isTimeSeries, annotate, filterDatasets, facetCounts, squarify, SORTS, surprisePool, timelineDomain } from "../src/discover.js";
import { parseCatalogPage } from "../src/parse.js";

const ds = (name, agency = "", extra = {}) => ({ id: name, name, agency, format: "CSV", ...extra });

test("topics come from title words first, agency second", () => {
  assert.equal(topicOf(ds("Median Resale Prices for Registered Applications by Town and Flat Type", "Housing & Development Board")), "housing");
  assert.equal(topicOf(ds("Monthly Air Passenger Arrivals", "Civil Aviation Authority of Singapore")), "transport");
  assert.equal(topicOf(ds("Rainfall - Monthly Total", "National Environment Agency")), "environment");
  assert.equal(topicOf(ds("Visitor arrivals by place of residence", "Singapore Tourism Board")), "tourism");
  assert.equal(topicOf(ds("Singapore Residents By Age Group, Ethnic Group And Sex", "Singapore Department of Statistics")), "population");
  assert.equal(topicOf(ds("Annual Report Listing", "Ministry of Health")), "health", "agency decides when the title is silent");
  assert.equal(topicOf(ds("Listing of things", "Some Agency")), "other");
});
test("frequency from the catalogue field, else title words; unknown stays empty", () => {
  assert.equal(frequencyOf(ds("Rainfall - Monthly Total")), "monthly");
  assert.equal(frequencyOf(ds("Population, Annual")), "annual");
  assert.equal(frequencyOf(ds("Something", "", { frequency: "Quarterly" })), "quarterly");
  assert.equal(frequencyOf(ds("Bus stops")), "");
});
test("coverage span in whole years; bad ranges ignored", () => {
  assert.deepEqual(spanOf(ds("a", "", { coverageStart: "1957-01-01", coverageEnd: "2026-06-30" })), [1957, 2026]);
  assert.equal(spanOf(ds("a", "", { coverageStart: "2026-01-01", coverageEnd: "2020-01-01" })), null);
  assert.equal(spanOf(ds("a")), null);
  assert.equal(isTimeSeries(ds("x", "", { coverageStart: "2000", coverageEnd: "2010" })), true);
  assert.equal(isTimeSeries(ds("Bus stops", "", { format: "GEOJSON" })), false);
});
const CAT = annotate([
  ds("Rainfall - Monthly Total", "National Environment Agency", { coverageStart: "1982-01-01", coverageEnd: "2026-10-31", updated: "2026-11-01" }),
  ds("Surface Air Temperature - Monthly Mean", "National Environment Agency", { coverageStart: "1982-01-01", coverageEnd: "2026-10-31", updated: "2026-11-02" }),
  ds("Resale flat prices", "Housing & Development Board", { coverageStart: "2017-01-01", coverageEnd: "2026-11-30", updated: "2026-12-01", size: 9e7 }),
  ds("Old housing table", "Housing & Development Board", { coverageStart: "1990-01-01", coverageEnd: "1999-12-31", deprecated: true }),
  ds("Bus stops", "Land Transport Authority", { format: "GEOJSON" }),
]);
test("filters: deprecated hidden unless asked; topic, agency, frequency, time-series facets", () => {
  assert.equal(filterDatasets(CAT).length, 4);
  assert.equal(filterDatasets(CAT, { deprecated: true }).length, 5);
  assert.deepEqual(filterDatasets(CAT, { topic: "housing" }).map((d) => d.name), ["Resale flat prices"]);
  assert.equal(filterDatasets(CAT, { freq: "monthly" }).length, 2);
  assert.equal(filterDatasets(CAT, { series: true }).length, 3);
  assert.deepEqual(facetCounts(filterDatasets(CAT), "topic")[0], ["environment", 2]);
});
test("sorts: longest history, earliest start, biggest, recently updated", () => {
  const live = filterDatasets(CAT);
  assert.equal(live.slice().sort(SORTS.span.cmp)[0].name, "Surface Air Temperature - Monthly Mean");
  assert.equal(filterDatasets(CAT, { deprecated: true }).sort(SORTS.oldest.cmp)[0].name, "Rainfall - Monthly Total");
  assert.equal(live.slice().sort(SORTS.size.cmp)[0].name, "Resale flat prices");
  assert.equal(live.slice().sort(SORTS.updated.cmp)[0].name, "Resale flat prices");
  assert.equal(SORTS.size.needs([{ size: 0 }]), false, "Biggest is offered only when sizes exist");
});
test("squarify fills the rectangle exactly, areas proportional to values", () => {
  const cells = squarify([{ id: "a", value: 6 }, { id: "b", value: 6 }, { id: "c", value: 4 }, { id: "d", value: 3 }, { id: "e", value: 2 }, { id: "f", value: 2 }, { id: "g", value: 1 }], 0, 0, 600, 400);
  assert.equal(cells.length, 7);
  const area = cells.reduce((s, c) => s + c.w * c.h, 0);
  assert.ok(Math.abs(area - 240000) < 1e-6);
  const a = cells.find((c) => c.id === "a"), g = cells.find((c) => c.id === "g");
  assert.ok(Math.abs((a.w * a.h) / (g.w * g.h) - 6) < 1e-9);
  for (const c of cells) assert.ok(c.x >= -1e-9 && c.y >= -1e-9 && c.x + c.w <= 600 + 1e-6 && c.y + c.h <= 400 + 1e-6);
  assert.deepEqual(squarify([], 0, 0, 10, 10), []);
});
test("surprise pool: long-running, chartable, never deprecated; proven ids preferred", () => {
  const many = annotate(Array.from({ length: 30 }, (_, i) => ds(`Series ${i}`, "A", { coverageStart: `${1960 + i}-01-01`, coverageEnd: "2026-01-01", deprecated: i === 0 })));
  const pool = surprisePool(many);
  assert.ok(pool.length && pool.every((d) => !d.deprecated && d.years >= 10));
  const proven = many.slice(5, 20).map((d) => d.id);
  assert.deepEqual(surprisePool(many, { proven }).map((d) => d.id), proven);
});
test("timeline domain pads to decades", () => {
  assert.deepEqual(timelineDomain(CAT), [1980, 2030]);
  assert.equal(timelineDomain([{ span: null }]), null);
});
test("catalogue parser keeps size, frequency and collections only when present", () => {
  const { datasets } = parseCatalogPage({ code: 0, data: { pages: 1, datasets: [
    { datasetId: "d_a", name: "A", managedByAgencyName: "X", format: "CSV", datasetSize: "1234", frequency: "Monthly", collectionIds: [12] },
    { datasetId: "d_b", name: "B", managedByAgencyName: "X", format: "CSV" }] } });
  assert.equal(datasets[0].size, 1234); assert.equal(datasets[0].frequency, "Monthly"); assert.deepEqual(datasets[0].collections, ["12"]);
  assert.deepEqual(Object.keys(datasets[1]).filter((k) => ["size", "frequency", "collections"].includes(k)), []);
});
import { pickSparkTargets, roundSig } from "../src/discover.js";
test("sparkline targets: best first, spread across topics, no agency above the cap", () => {
  const list = annotate([
    ...Array.from({ length: 200 }, (_, i) => ds(`Rainfall station ${i}`, "National Environment Agency", { coverageStart: "1960-01-01", coverageEnd: "2026-01-01" })),
    ...Array.from({ length: 50 }, (_, i) => ds(`HDB resale table ${i}`, "Housing & Development Board", { coverageStart: "1990-01-01", coverageEnd: "2026-01-01" })),
    ...Array.from({ length: 50 }, (_, i) => ds(`Bus ridership ${i}`, "Land Transport Authority", { coverageStart: `${2000 + (i % 20)}-01-01`, coverageEnd: "2026-01-01" })),
    ds("Deprecated long one", "Other Agency", { coverageStart: "1900-01-01", coverageEnd: "2026-01-01", deprecated: true }),
    ds("Map of things", "Other Agency", { format: "GEOJSON", coverageStart: "1950-01-01", coverageEnd: "2026-01-01" }),
  ]);
  const t = pickSparkTargets(list, { n: 60, cap: 0.15 });
  assert.equal(t.length, 27, "9 per agency (15% of 60) x 3 agencies");
  const per = facetCounts(t, "agency");
  assert.ok(per.every(([, c]) => c <= 9));
  assert.ok(!t.some((d) => d.deprecated || d.format !== "CSV"));
  assert.deepEqual(facetCounts(t, "topic").map(([k]) => k).sort(), ["environment", "housing", "transport"]);
  const bus = t.filter((d) => d.agency === "Land Transport Authority");
  assert.ok(bus[0].years >= bus.at(-1).years, "longest history first within a topic");
  assert.equal(roundSig(123456), 123000); assert.equal(roundSig(0.0012345), 0.00123); assert.equal(roundSig(0), 0);
});
import { sparkFrom } from "../src/sparks.js";
import { readFileSync } from "node:fs";
test("sparkFrom: headline series, at most 60 points, 3 significant figures; non-series skipped", async () => {
  const { parseRows } = await import("../src/parse.js");
  const rows = (f) => parseRows(JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8")));
  const s = sparkFrom(rows("rows-d_fx_resale_monthly.json"));
  assert.ok(!s.skip, JSON.stringify(s));
  assert.ok(s.points.length >= 3 && s.points.length <= 60);
  assert.ok(s.points.every((v) => Number(v.toPrecision(3)) === v));
  assert.match(s.from, /\d{4}/); assert.match(s.to, /\d{4}/);
  assert.ok(sparkFrom(rows("rows-d_fx_directory.json")).skip);
  assert.equal(sparkFrom({ records: [], fields: [] }).skip, "no rows");
});
import { fromCache } from "../src/sparks.js";
test("sparkline cache: reuse only when lastUpdatedAt is unchanged; skips cached too", () => {
  const prev = { sparks: { a: { updated: "2026-11-01", points: [1, 2, 3] }, old: { points: [1, 2] } }, skips: { b: { updated: "2026-10-01", skip: "no chartable series", v2: true } } };
  assert.deepEqual(fromCache(prev, { id: "a", updated: "2026-11-01" }).spark.points, [1, 2, 3]);
  assert.equal(fromCache(prev, { id: "a", updated: "2026-12-01" }), null, "updated since -> refetch");
  assert.equal(fromCache(prev, { id: "b", updated: "2026-10-01" }).skip, "no chartable series");
  assert.equal(fromCache(prev, { id: "old", updated: "2026-11-01" }), null, "entries without a stamp are refetched");
  assert.equal(fromCache(null, { id: "a", updated: "x" }), null);
  assert.equal(fromCache(prev, { id: "a" }), null, "no catalogue date -> refetch");
});

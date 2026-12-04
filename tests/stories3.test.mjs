import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCoe, buildThroughput, buildLfpr, seriesTable } from "../src/storydata.js";
import { coeTable, throughputTables, lfprTable } from "./fixtures/story-tables.mjs";

test("COE: monthly mean of the month's exercises per category; quota summed; Cat A–E only", () => {
  const t = coeTable();
  t.records.push({ month: "2010-01", bidding_no: "1", vehicle_class: "Category F", quota: "1", premium: "1" });
  const s = buildCoe(t);
  assert.deepEqual(s.panels[0].series.map((x) => x.label), ["Cat A", "Cat B", "Cat C", "Cat D", "Cat E"]);
  assert.equal(s.periods[0], "Jan 2002"); assert.equal(s.periods.at(-1), "Oct 2026");
  const jan = t.records.filter((r) => r.month === "2002-01" && r.vehicle_class === "Category A").map((r) => +r.premium);
  assert.equal(s.panels[0].series[0].values[0], Math.round((jan[0] + jan[1]) / 2));
  const q = t.records.filter((r) => r.month === "2002-01" && /Category [A-E]/.test(r.vehicle_class)).reduce((a, r) => a + +r.quota, 0);
  assert.equal(s.panels[1].series[0].values[0], q, "quota: all categories and both exercises");
  assert.equal(s.panels[1].unit, "certificates");
  const a = s.facts.cats[0];
  assert.ok(a.peak >= a.last && a.low <= a.first);
  assert.throws(() => buildCoe({ records: [], fields: ["a"] }), /unexpected COE columns/);
});
test("throughput: picks the total series, unit from its label, COVID trough as % of 2019", () => {
  const { port, air } = throughputTables();
  const s = buildThroughput(port, air);
  assert.equal(s.stats.series.air, "Total Passengers (Number)", "not aircraft arrivals");
  assert.equal(s.panels[0].unit, "Thousand Twenty-Foot Equivalent Units");
  assert.equal(s.periods[0], "Jan 2000");
  assert.ok(s.facts.air.trough.pctOf2019 < 10, `air trough ${s.facts.air.trough.pctOf2019}`);
  assert.ok(s.facts.port.trough.pctOf2019 > 80, "port barely dipped in the fixture");
  assert.equal(s.panels.length, 2, "two panels, two axes");
});
test("labour-force participation: bands by age, overall row kept aside, rate mode", () => {
  const s = buildLfpr(lfprTable());
  assert.equal(s.value.unit, "%");
  assert.deepEqual(s.bands.slice(0, 2), ["15–19", "20–24"]);
  assert.equal(s.bands.at(-1), "70+");
  assert.equal(s.bands.length, 12, "15 & Over is the overall rate, not a band");
  assert.ok(s.facts.overall.women[1] > s.facts.overall.women[0]);
  assert.ok(s.facts.biggestRise.women > 0);
  assert.equal(s.periods[0], "1991");
  const holed = lfprTable(); holed.records = holed.records.filter((r) => !(r.year === "2000" && r.sex === "Female" && r.age === "30 - 34"));
  assert.deepEqual(buildLfpr(holed).stats.skippedYears, [2000]);
});
test("linePath: draws to the current period, tweens the last segment, breaks at gaps", async () => {
  const { linePath } = await import("../src/lines.js");
  const X = (i) => i * 10, Y = (v) => v;
  assert.equal(linePath([1, 2, 3], 1, X, Y), "M0.0,1.0L10.0,2.0");
  assert.equal(linePath([1, 2, 3], 1.5, X, Y), "M0.0,1.0L10.0,2.0L15.0,2.5");
  assert.equal(linePath([1, null, 3, 4], 3, X, Y), "M0.0,1.0M20.0,3.0L30.0,4.0");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { seriesTable, classifyMarket, buildVisitors, recoveryAt, parseAgeSex, buildPyramid, medianAge, buildClimate, findByTitle } from "../src/storydata.js";
import { visitorTable, residentTable, climateTables } from "./fixtures/story-tables.mjs";

test("seriesTable reads wide and long SingStat shapes the same way", () => {
  const wide = seriesTable({ fields: ["_id", "DataSeries", "2020Jan", "2020Feb", "2020Mar"], records: [{ DataSeries: "A", "2020Jan": "1", "2020Feb": "na", "2020Mar": "3" }] });
  const long = seriesTable({ fields: ["_id", "month", "level_1", "value"], records: [
    { month: "2020-01", level_1: "A", value: "1" }, { month: "2020-02", level_1: "A", value: "na" }, { month: "2020-03", level_1: "A", value: "3" }] });
  for (const t of [wide, long]) {
    assert.equal(t.grain, "month");
    assert.deepEqual([...t.series.get("A")], [[Date.UTC(2020, 0, 1), 1], [Date.UTC(2020, 2, 1), 3]], "na skipped, not zero");
  }
});
test("market labels: totals and regions are never ranked against countries", () => {
  assert.equal(classifyMarket("Total International Visitor Arrivals By Inbound Tourism Markets"), "total");
  assert.equal(classifyMarket("Southeast Asia"), "region");
  assert.equal(classifyMarket("Greater China"), "region");
  assert.equal(classifyMarket("Other Markets In Southeast Asia"), "remainder");
  assert.equal(classifyMarket("Hong Kong SAR"), "country");
  assert.equal(classifyMarket("Indonesia"), "country");
});
test("buildVisitors: countries only, 2008 on, Apr 2020 collapse and recovery order from the data", () => {
  const s = buildVisitors(visitorTable());
  assert.equal(s.periods[0], "Jan 2008");
  assert.equal(s.periods.at(-1), "Jun 2026");
  const labels = s.entities.map((e) => e.label);
  assert.ok(labels.includes("China") && labels.includes("Australia"));
  assert.ok(!labels.some((l) => /asia$|^total|other markets|europe|oceania/i.test(l)), "no regions, totals or remainders");
  assert.equal(s.entities.find((e) => e.label === "Vietnam").values[0], null, "na stays null");
  assert.ok(s.stats.regionGap < 1e-9, "regions add up to the total in the fixture");
  const f = s.facts;
  assert.ok(f.apr2020.pct < 5, `April 2020 collapse: ${f.apr2020.pct}`);
  // In the fixture Australia (fastest recovery rate) comes back first and China last.
  assert.equal(f.firstBack[0].label, "Australia");
  assert.ok(f.lastBack.map((x) => x.label).includes("China") || f.notYet.includes("China"));
  assert.equal(f.top2019[0].label, "China");
});
test("recoveryAt is % of the same calendar month in 2019", () => {
  const e = { values: [50, null], base2019: Array(12).fill(100) };
  assert.equal(recoveryAt(e, 0, 3), 50);
  assert.equal(recoveryAt(e, 1, 3), null);
  assert.equal(recoveryAt({ values: [5], base2019: Array(12).fill(null) }, 0, 0), null);
});
test("parseAgeSex reads SingStat age/sex labels and ignores totals and ethnic rows", () => {
  assert.deepEqual(parseAgeSex("Total Male Residents 0 - 4 Years"), { sex: "M", lo: 0, hi: 4 });
  assert.deepEqual(parseAgeSex("Total Female Residents 90 Years & Over"), { sex: "F", lo: 90, hi: Infinity });
  assert.equal(parseAgeSex("Total Male Residents"), null);
  assert.equal(parseAgeSex("Total Chinese Male Residents 0 - 4 Years"), null);
});
test("buildPyramid: consistent 0–4 … 85+ bands across years whichever way 85+ is published", () => {
  const s = buildPyramid(residentTable());
  assert.equal(s.periods[0], "1990"); assert.equal(s.periods.at(-1), "2025");
  assert.equal(s.bands.length, 18); assert.equal(s.bands.at(-1), "85+");
  const i1999 = s.periods.indexOf("1999"), i2000 = s.periods.indexOf("2000");
  assert.ok(s.values[i1999].M[17] > 0 && s.values[i2000].M[17] > 0, "85+ from '85 & over' before 2000 and 85-89 + 90+ after");
  assert.ok(s.facts.last.over65 > s.facts.first.over65);
  assert.ok(s.facts.last.median > s.facts.first.median);
  assert.deepEqual(s.stats.skippedYears, []);
  const holed = residentTable(); holed.records.find((r) => r.DataSeries === "Total Female Residents 40 - 44 Years")["2010"] = "na";
  assert.deepEqual(buildPyramid(holed).stats.skippedYears, [2010], "a year missing one band is skipped, not drawn wrong");
});
test("medianAge interpolates within the middle band", () => {
  const c = Array(18).fill(0); c[6] = 100; // everyone 30–34
  assert.equal(medianAge(c), 32.5);
});
test("buildClimate: anomaly vs each month's 1991–2020 mean; annual facts use complete years only", () => {
  const { temp, rain } = climateTables();
  const s = buildClimate(temp, rain);
  assert.equal(s.periods[0], "1982"); assert.equal(s.periods.at(-1), "2026");
  const tp = s.panels[0];
  assert.equal(tp.baseline.complete, true);
  const i = s.periods.indexOf("2000");
  assert.ok(Math.abs(tp.values[i][0] - (tp.raw[i][0] - tp.baseline.monthly[0])) < 0.011);
  assert.equal(tp.values.at(-1)[11], null, "Dec of the unfinished year stays empty");
  assert.equal(s.facts.fullYears, 2025 - 1982 + 1);
  assert.ok(s.facts.decades.last[2] > s.facts.decades.first[2]);
  assert.ok(s.facts.wettestMonth.mm >= s.facts.driestMonth.mm);
});
test("findByTitle picks the one matching dataset, skips deprecated, fails with near titles", () => {
  const cat = [
    { id: "a", name: "Surface Air Temperature - Monthly Mean", agency: "NEA" },
    { id: "b", name: "Surface Air Temperature - Monthly Mean (old)", agency: "NEA", deprecated: true },
    { id: "c", name: "Rainfall - Monthly Total", agency: "NEA" },
  ];
  assert.equal(findByTitle(cat, [/surface air temperature monthly mean/]).id, "a");
  assert.throws(() => findByTitle(cat, [/sunshine/], { near: /monthly/ }), /near titles: a "Surface/);
});

test("visitor total row may be named after the table's subject", () => {
  assert.equal(classifyMarket("International Visitor Arrivals By Place Of Residence, (Air)"), "total");
  const s = buildVisitors(visitorTable({ totalName: "International Visitor Arrivals By Place Of Residence, (Air)" }));
  assert.equal(s.total.label, "International Visitor Arrivals By Place Of Residence, (Air)");
  assert.ok(s.facts.apr2020.pct < 5);
});
test("buildPyramid reads positional sections: header rows then bare, repeated age rows", () => {
  const s = buildPyramid(residentTable({ sectioned: true }));
  assert.equal(s.periods.length, 36);
  assert.deepEqual(s.stats.sections, ["Total Residents", "Total Male Residents", "Total Female Residents", "Total Chinese"]);
  const flat = buildPyramid(residentTable());
  const i = s.periods.indexOf("2010"), j = flat.periods.indexOf("2010");
  assert.deepEqual(s.values[i].M, flat.values[j].M, "same numbers as the labelled-row layout");
  assert.deepEqual(s.values[i].F, flat.values[j].F);
});
test("a totals-only table fails loudly, naming its sections", () => {
  const t = residentTable({ sectioned: true });
  t.records = t.records.filter((r) => !/Male|Female/.test(r.DataSeries) && r._id < 20);
  assert.throws(() => buildPyramid(t), /no male and female age rows.*section headers: Total Residents/);
});

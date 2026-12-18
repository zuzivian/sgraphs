import { test } from "node:test";
import assert from "node:assert/strict";
import { bandRange, bandIndex, birthRange, validBirthYear, cohortAt, cohortText } from "../src/cohort.js";
import { storyFixtures } from "./fixtures/stories-json.mjs";

const F = storyFixtures();
const ageing = JSON.parse(F.ageing), lfpr = JSON.parse(F["women-at-work"]);

test("bandRange reads 5-year bands and open-ended top bands", () => {
  assert.deepEqual(bandRange("35–39"), [35, 39]);
  assert.deepEqual(bandRange("0-4"), [0, 4]);
  assert.deepEqual(bandRange("85+"), [85, Infinity]);
  assert.deepEqual(bandRange("85 & Over"), [85, Infinity]);
  assert.deepEqual(bandRange("70 and over"), [70, Infinity]);
  assert.equal(bandRange("Total"), null);
});

test("bandIndex: the band holding an age, -1 below the first band", () => {
  assert.equal(bandIndex(ageing.bands, 0), 0);
  assert.equal(bandIndex(ageing.bands, 35), 7);
  assert.equal(bandIndex(ageing.bands, 39), 7);
  assert.equal(bandIndex(ageing.bands, 101), ageing.bands.length - 1);
  assert.equal(bandIndex(lfpr.bands, 12), -1, "labour-force bands start at 15");
});

test("birth years: 100 years before the first period up to the last; anything else is refused", () => {
  assert.deepEqual(birthRange(ageing.periods), { min: 1890, max: 2025 });
  assert.equal(validBirthYear("1990", ageing.periods), 1990);
  for (const bad of ["", "abc", "1889", "2026", "1990.5", null]) assert.equal(validBirthYear(bad, ageing.periods), null, String(bad));
});

test("cohortAt follows one birth year up the bands, one year at a time", () => {
  const i = (y) => ageing.periods.indexOf(String(y));
  assert.deepEqual(cohortAt(ageing, i(1990), 1995), { year: 1990, age: -5, k: -1, band: null, status: "unborn" });
  assert.equal(cohortAt(ageing, i(1995), 1995).band, "0–4");
  assert.equal(cohortAt(ageing, i(2000), 1995).band, "5–9");
  assert.equal(cohortAt(ageing, i(2025), 1990).band, "35–39");
  const ks = ageing.periods.map((_, j) => cohortAt(ageing, j, 1960).k);
  assert.ok(ks.every((k, j) => j === 0 || k >= ks[j - 1]), "never moves down");
  assert.equal(cohortAt(lfpr, lfpr.periods.indexOf("2000"), 1990).status, "young");
});

test("cohortText: counts give band size and the share in older bands, computed from the row", () => {
  const j = ageing.periods.indexOf("2025"), row = ageing.values[j], k = 7;
  const both = row.M.map((m, x) => m + row.F[x]), total = both.reduce((a, b) => a + b, 0);
  const older = (both.slice(k + 1).reduce((a, b) => a + b, 0) / total) * 100;
  const t = cohortText(ageing, j, 1990);
  assert.match(t, /^Born 1990: in 2025 you were about 35, ages 35–39, with [\d,]+ residents/);
  assert.ok(t.includes(`${older.toFixed(1)}% of residents were in older bands`), t);
  assert.match(cohortText(ageing, j, 1930), /the oldest band\.$/);
  assert.equal(cohortText(ageing, 0, 2000), "Born 2000: not born yet in 1990.");
});

test("cohortText: rates give men's and women's rate for the band; too young says so", () => {
  const j = lfpr.periods.indexOf("2025");
  const t = cohortText(lfpr, j, 1990);
  assert.ok(t.includes(`men ${lfpr.values[j].M[4].toFixed(1)}%, women ${lfpr.values[j].F[4].toFixed(1)}%`), t);
  assert.match(cohortText(lfpr, lfpr.periods.indexOf("2000"), 1990), /younger than the youngest band here \(15–19\)/);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { ageBand, buildAreaAgeing, cpiDivision, buildPrices } from "../src/storydata.js";
import { areaAgeTable, cpiTable } from "./fixtures/story-tables.mjs";
import { REGIONS, TOWN_REGION } from "../src/regions.js";
import { moveOf, biggestMoves } from "../src/moves.js";
import { storyBySlug, spotlightFor } from "../src/stories.js";
import { storyFixtures } from "./fixtures/stories-json.mjs";

test("ageBand reads data.gov.sg age labels; totals are null", () => {
  assert.deepEqual(ageBand("65_to_69"), [65, 69]); assert.deepEqual(ageBand("65 - 69"), [65, 69]);
  assert.deepEqual(ageBand("90_and_over"), [90, Infinity]); assert.deepEqual(ageBand("85 & Over"), [85, Infinity]);
  assert.equal(ageBand("Total"), null); assert.equal(ageBand("All Ages"), null);
});
test("area ageing: shares from bands (sex totals used, age totals not), small areas left out, region colours", () => {
  const s = buildAreaAgeing(areaAgeTable(), { regionOf: (k) => TOWN_REGION[k] || null, regions: REGIONS });
  assert.equal(s.kind, "bubble"); assert.equal(s.periods[0], "2011"); assert.equal(s.periods.at(-1), "2025");
  assert.ok(s.stats.hasSexTotals); assert.ok(s.stats.ageTotalsSkipped > 0);
  const pg = s.entities.find((e) => e.label === "Punggol");
  assert.equal(pg.group, "north-east");
  const [o65, u15, n] = pg.values.at(-1);
  assert.ok(o65 > 0 && o65 < 20 && u15 > 0 && n > 100000);
  assert.equal(s.entities.find((e) => e.label === "Tengah").values[0], null, "under 1,000 residents: left out that year");
  assert.equal(s.facts.oldest.last.label, "Outram");
  assert.throws(() => buildAreaAgeing({ fields: ["a", "b"], records: [] }), /unexpected columns/);
});
test("CPI: top-level divisions only (no sub-items), year-on-year and index views", () => {
  assert.equal(cpiDivision("Food"), "Food"); assert.equal(cpiDivision("Food Excl Food Serving Services"), null);
  assert.equal(cpiDivision("Private Road Transport"), null); assert.equal(cpiDivision("All Items"), "all");
  const s = buildPrices({ rows: cpiTable(), title: "Consumer Price Index (CPI), 2024 As Base Year, Annual" });
  assert.equal(s.entities.length, 10); assert.equal(s.facts.base, "2024");
  assert.deepEqual(s.views.map((v) => v.id), ["yoy", "index"]);
  const food = s.entities.find((e) => e.label === "Food");
  assert.equal(s.periods[0], "1962", "starts a year in: 1961 has no year-before change");
  assert.ok(food.v.yoy[0] != null);
  assert.equal(s.facts.all.peak.at, "1974");
  assert.ok(s.facts.all.low.v < 0, "a year when prices fell");
});
test("moveOf: latest step vs the median of earlier steps; needs enough history", () => {
  const flat = [...Array(20)].map((_, i) => 100 + (i % 2));
  const m = moveOf([...flat, 110]);
  assert.ok(m.ratio > 5 && m.largest); assert.ok(m.pct > 8);
  assert.equal(moveOf([1, 2, 3]), null);
  assert.equal(moveOf(Array(15).fill(5)), null, "no movement at all: nothing to compare against");
});
test("biggestMoves ranks by how unusual the move is, not by recency; 'updated this week' only filters", () => {
  const now = new Date("2026-12-04T00:00:00Z");
  const base = [...Array(20)].map((_, i) => 100 + (i % 3));
  const list = [
    { id: "big", name: "Big", updated: "2026-01-01" }, { id: "mid", name: "Mid", updated: "2026-12-03" },
    { id: "old", name: "Old", updated: "2026-12-03" }, { id: "calm", name: "Calm", updated: "2026-12-03" },
  ];
  const sparks = {
    big: { to: "Oct 2026", points: [...base, 160] }, mid: { to: "2026 Q3", points: [...base, 115] },
    old: { to: "2009", points: [...base, 300] }, calm: { to: "Nov 2026", points: [...base, 101] },
  };
  assert.deepEqual(biggestMoves(list, sparks, { now }).map((x) => x.d.id), ["big", "mid"], "stale and calm series excluded");
  assert.deepEqual(biggestMoves(list, sparks, { now, updatedWithinDays: 7 }).map((x) => x.d.id), ["mid"]);
});
test("Batch B stories: text, caveats, spotlights", () => {
  const F = storyFixtures();
  for (const slug of ["area-ageing", "prices"]) {
    const st = storyBySlug(slug), d = JSON.parse(F[slug]);
    assert.ok(st.narrative(d.facts, d).join(" ").length > 80, slug);
    assert.ok(st.caveats(d.facts, d).length >= 3);
    const sp = spotlightFor(st, d); assert.ok(sp && d.periods.includes(sp.at), slug);
  }
});

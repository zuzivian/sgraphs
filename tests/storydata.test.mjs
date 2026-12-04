import { test } from "node:test";
import assert from "node:assert/strict";
import { buildHdbTowns, indexTownQuarter, grossYield, hdbFacts } from "../src/storydata.js";

// Shaped like the live HDB tables (quarter | town | flat_type | price/median_rent), with "-"/"na"
// gaps, era-specific town spellings and both "4-ROOM" and "4-RM".
function tables() {
  const towns = ["ANG MO KIO", "BEDOK", "PUNGGOL", "SENGKANG"];
  const resale = [], rent = [];
  for (let y = 2006; y <= 2010; y++) for (let q = 1; q <= 4; q++) for (const [i, t] of towns.entries()) {
    const k = (y - 2006) * 4 + q;
    const spelled = y < 2009 ? t : t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase());
    resale.push({ quarter: `${y}-Q${q}`, town: spelled, flat_type: "4-ROOM", price: t === "PUNGGOL" && y < 2009 ? "-" : String(300000 + i * 20000 + k * 5000) });
    resale.push({ quarter: `${y}-Q${q}`, town: spelled, flat_type: "3-ROOM", price: String(200000 + k * 1000) });
    rent.push({ quarter: `${y}-Q${q}`, town: t, flat_type: "4-RM", median_rent: t === "SENGKANG" && k % 2 ? "na" : String(1500 + i * 100 + k * 20) });
    rent.push({ quarter: `${y}-Q${q}`, town: t, flat_type: "1-RM", median_rent: "na" });
  }
  return {
    resale: { records: resale, fields: ["quarter", "town", "flat_type", "price"] },
    rent: { records: rent, fields: ["quarter", "town", "flat_type", "median_rent"] },
  };
}

test("indexTownQuarter keeps one flat type, skips blanks, normalises town names", () => {
  const { resale } = tables();
  const { index, used } = indexTownQuarter(resale, { value: /price/i });
  const q = index.get(Date.UTC(2010, 9, 1));
  assert.deepEqual([...q.keys()].sort(), ["ANG MO KIO", "BEDOK", "PUNGGOL", "SENGKANG"]);
  assert.equal(used, 20 * 4 - 12, "3-ROOM rows ignored; 12 PUNGGOL blanks skipped");
});
test("buildHdbTowns joins price and rent by town and quarter, from 2008, no interpolation", () => {
  const { resale, rent } = tables();
  const s = buildHdbTowns(resale, rent, { from: 2008, minQuarters: 4 });
  assert.equal(s.periods[0], "2008 Q1");
  assert.equal(s.periods.at(-1), "2010 Q4");
  assert.equal(s.periods.length, 12);
  assert.deepEqual(s.entities.map((e) => e.label), ["Ang Mo Kio", "Bedok", "Punggol", "Sengkang"]);
  const amk = s.entities[0];
  const k = (2008 - 2006) * 4 + 1;
  assert.deepEqual(amk.values[0], [300000 + k * 5000, 1500 + k * 20]);
  // Punggol has no 4-room price before 2009 -> null, not a guess.
  const pg = s.entities.find((e) => e.label === "Punggol");
  assert.equal(pg.values.slice(0, 4).every((v) => v === null), true);
  assert.equal(pg.gaps, 4);
  // Sengkang rent is "na" every other quarter -> those are null too.
  assert.equal(s.entities.find((e) => e.label === "Sengkang").values.filter((v) => v === null).length, 6);
  assert.equal(s.size.constant, true);
  assert.deepEqual(s.guides.map((g) => g.value), [0.03, 0.04, 0.05]);
});
test("towns with too few quarters are dropped and reported", () => {
  const { resale, rent } = tables();
  const s = buildHdbTowns(resale, rent, { from: 2008, minQuarters: 9 });
  assert.deepEqual(s.stats.dropped.map((d) => d.town), ["Punggol", "Sengkang"]);
  assert.match(s.stats.dropped[0].reason, /only 8 quarters/);
  assert.equal(s.stats.entities, 2);
});
test("grossYield and facts are computed from the drawn values", () => {
  assert.equal(grossYield(480000, 2000), 0.05);
  assert.equal(grossYield(0, 2000), null);
  const f = hdbFacts(["2008 Q1", "2010 Q4"], [
    { label: "A", values: [[400000, 1600], [500000, 2000]] },
    { label: "B", values: [[300000, 1500], [360000, 1800]] },
    { label: "C", values: [null, [440000, 2100]] },
  ]);
  assert.deepEqual(f.medianPrice, [350000, 440000]);
  assert.equal(Math.round(f.priceChangePct), 26);
  assert.equal(f.townsFrom, 2); assert.equal(f.townsTo, 3);
  assert.equal(f.yieldRange.low.label, "A"); assert.equal(f.yieldRange.high.label, "B");
});
test("unexpected columns fail loudly at build time", () => {
  assert.throws(() => indexTownQuarter({ records: [], fields: ["a", "b"] }), /unexpected columns/);
});
test("bubble helpers: tween between periods, null when either end is missing; log ticks", async () => {
  globalThis.matchMedia ??= () => ({ matches: false });
  const { valueAt, logTicks } = await import("../src/bubble.js");
  assert.deepEqual(valueAt([[0, 0], [10, 20]], 0.5), [5, 10]);
  assert.deepEqual(valueAt([[0, 0], [10, 20]], 0), [0, 0]);
  assert.equal(valueAt([null, [10, 20]], 0.5), null);
  assert.equal(valueAt([[1, 1], null], 0.5), null);
  assert.deepEqual(logTicks(150000, 1100000), [200000, 500000, 1000000]);
});

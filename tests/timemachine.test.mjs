import { test } from "node:test";
import assert from "node:assert/strict";
import { yearIndex, yearSpan, fmtUnit, yearFact, yearRange, snapYear, MIN_TILES } from "../src/timemachine.js";
import { STORIES, storyBySlug } from "../src/stories.js";
import { storyFixtures } from "./fixtures/stories-json.mjs";

const DATA = Object.fromEntries(Object.entries(storyFixtures()).map(([k, v]) => [k, JSON.parse(v)]));
const CAUSAL = /\b(because|caus(e|ed|es)|due to|led to|driven by|thanks to|as a result)\b/i;

test("yearIndex: the last period of the year, whatever the grain; -1 when the story has none", () => {
  assert.equal(yearIndex({ periods: ["2019 Q4", "2020 Q1", "2020 Q4", "2021 Q1"] }, 2020), 2);
  assert.equal(yearIndex({ periods: ["Nov 2020", "Dec 2020", "Jan 2021"] }, 2020), 1);
  assert.equal(yearIndex({ periods: ["2019", "2020", "2021"] }, 2020), 1);
  assert.equal(yearIndex({ periods: ["2019", "2021"] }, 2020), -1, "a gap is not filled");
  assert.deepEqual(yearSpan({ periods: ["Jan 2008", "Jun 2026"] }), [2008, 2026]);
});

test("fmtUnit: money, shares, counts and plain units", () => {
  assert.equal(fmtUnit(483400, "S$"), "S$483,400");
  assert.equal(fmtUnit(3.01, "S$ billion"), "S$3.01 billion");
  assert.equal(fmtUnit(1918, "S$, nominal"), "S$1,918");
  assert.equal(fmtUnit(19.8, "% of residents"), "19.8% of residents");
  assert.equal(fmtUnit(2852, "visitors"), "2,852 visitors");
  assert.equal(fmtUnit(0.4301, "0 = equal, 1 = unequal"), "0.430");
  assert.equal(fmtUnit(null, "S$"), "–");
});

test("yearFact: one neutral fact per kind, from that period's data only", () => {
  for (const s of STORIES) {
    const d = DATA[s.slug], [a, b] = yearSpan(d);
    for (const y of [a, Math.round((a + b) / 2), b]) {
      const i = yearIndex(d, y);
      if (i < 0) continue;
      const f = yearFact(s, d, i);
      assert.ok(f && f.length > 15 && !/undefined|NaN|null/.test(f), `${s.slug} ${y}: ${f}`);
      assert.doesNotMatch(f, CAUSAL, `${s.slug}: ${f}`);
    }
  }
  // Values are the period's own: the bubble median, the top bar.
  const h = DATA["hdb-towns"], i = yearIndex(h, 2020);
  const xs = h.entities.map((e) => e.values[i]?.[0]).filter((v) => v != null).sort((p, q) => p - q);
  const med = xs.length % 2 ? xs[(xs.length - 1) / 2] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;
  assert.ok(yearFact(storyBySlug("hdb-towns"), h, i).includes(`S$${Math.round(med).toLocaleString("en-US")}`));
  const v = DATA["visitors-recovery"], j = yearIndex(v, 2020);
  const top = v.entities.filter((e) => e.values[j] != null).sort((p, q) => q.values[j] - p.values[j])[0];
  assert.ok(yearFact(storyBySlug("visitors-recovery"), v, j).startsWith(`Visitor arrivals in the month: highest ${top.label}, `));
  // Climate's partial latest year says how many months it has.
  const c = DATA.climate;
  assert.match(yearFact(storyBySlug("climate"), c, yearIndex(c, 2026)), /\(\d+ of 12 months\)/);
  assert.equal(yearFact(storyBySlug("coe"), DATA.coe, -1), null);
  assert.equal(yearFact(storyBySlug("hdb-towns"), { ...h, entities: h.entities.slice(0, 2) }, i), null, "too few towns to give a median");
});

test("yearRange: only years where at least 4 stories have data (gaps count as gaps); default the latest best-covered year", () => {
  const r = yearRange(Object.values(DATA));
  // Industries (1960), prices (1962), trade (1976) and climate (1982): 1982 is the first year with 4.
  assert.deepEqual([r.lo, r.hi], [1982, 2026]);
  assert.equal(r.count(1981), 3);
  assert.ok(r.count(2026) >= 4);
  assert.equal(r.best, 2025);
  // A story's missing year is not counted for that year.
  const gap = { periods: ["2003", "2005"] }, full = { periods: ["2003", "2004", "2005"] };
  const g = yearRange([gap, full, full], { min: 3 });
  assert.deepEqual([g.lo, g.hi], [2003, 2005]);
  assert.equal(g.count(2004), 2);
  // Nothing reaches the minimum: every covered year is offered.
  assert.deepEqual([yearRange([full], { min: 4 }).lo, yearRange([full], { min: 4 }).hi], [2003, 2005]);
  assert.equal(yearRange([]), null);
});

test("snapYear: offered years as asked; outside the clamp, the nearest offered year (flagged); no year, the default", () => {
  const r = yearRange(Object.values(DATA));
  assert.equal(MIN_TILES, 4);
  assert.deepEqual(snapYear(2008, r), { year: 2008, snapped: false });
  assert.deepEqual(snapYear(1965, r), { year: 1982, snapped: true }, "only industries and prices have 1965");
  assert.deepEqual(snapYear(2031, r), { year: 2026, snapped: true });
  assert.deepEqual(snapYear(null, r), { year: 2025, snapped: false });
  // Every offered end really has at least MIN_TILES stories.
  assert.ok(r.count(r.lo) >= MIN_TILES && r.count(r.hi) >= MIN_TILES);
  assert.ok(r.count(r.lo - 1) < MIN_TILES);
});

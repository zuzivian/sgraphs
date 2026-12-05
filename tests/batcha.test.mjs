import { test } from "node:test";
import assert from "node:assert/strict";
import { classifyPartner, classifyIndustry, inferMoneyScale, moneyScale, annualSeries, columnSeries, buildTrade, buildIndustry } from "../src/storydata.js";
import { tradeTables, industryTable } from "./fixtures/story-tables.mjs";
import { topicSummaries } from "../src/topicpage.js";
import { STORIES, spotlightFor, storyBySlug } from "../src/stories.js";
import { storyFixtures } from "./fixtures/stories-json.mjs";
import { TOPICS } from "../src/discover.js";

test("trade partner and industry rows are classified so subtotals are never drawn", () => {
  assert.deepEqual(["Total All Markets", "Asia", "European Union", "China", "Others", "Korea, Republic Of"].map(classifyPartner), ["total", "region", "region", "country", "remainder", "country"]);
  assert.deepEqual(["Gross Domestic Product At Current Market Prices", "Goods Producing Industries", "Manufacturing", "Add: Taxes On Products", "Gross Value Added At Basic Prices", "Ownership Of Dwellings"].map(classifyIndustry), ["total", "aggregate", "industry", "adjustment", "total", "industry"]);
});
test("money units: stated words win; otherwise inferred from a plausible yearly total", () => {
  assert.equal(moneyScale("Merchandise Trade (Thousand Dollars)"), 1e3); assert.equal(moneyScale("S$ million"), 1e6); assert.equal(moneyScale("Number"), null);
  assert.equal(inferMoneyScale(1.2e9), 1e3, "1.2 billion thousands = S$1.2 trillion");
  assert.equal(inferMoneyScale(6.7e5), 1e6); assert.equal(inferMoneyScale(1.2e12), 1); assert.equal(inferMoneyScale(42), null);
});
test("annualSeries sums complete years only", () => {
  const s = new Map([["a", new Map([...Array(18)].map((_, i) => [Date.UTC(2020, i, 1), 1]))]]);
  const a = annualSeries({ series: s, grain: "month" });
  assert.deepEqual([...a.series.get("a").values()], [12], "2021 has only 6 months and is dropped");
});
test("trade bubble: countries only, exports vs imports in S$ billion, region colours, leader changes", () => {
  const t = tradeTables();
  const s = buildTrade({ rows: t.exports, title: "Merchandise Exports By Region/Market, Annual" }, { rows: t.imports, title: "Merchandise Imports By Region/Market, Annual" });
  assert.equal(s.kind, "bubble"); assert.equal(s.x.scale, "log"); assert.equal(s.x.unit, "S$ billion");
  assert.ok(!s.entities.some((e) => /total|asia|america|europe|others/i.test(e.label)), "no subtotal bubbles");
  assert.equal(s.entities.find((e) => e.label === "United States").group, "america");
  const e = s.entities[0], v = e.values.at(-1);
  assert.ok(Math.abs(v[2] - (v[0] + v[1])) < 1e-9, "size = exports + imports");
  assert.deepEqual(s.guides, [{ kind: "ratio", value: 1, label: "Balanced trade" }]);
  assert.equal(s.facts.leaders.changes.at(-1).to, "China");
  assert.equal(s.facts.unitInferred, true);
  const stated = buildTrade({ rows: t.exports, title: "Exports (Thousand Dollars)" }, { rows: t.imports, title: "Imports (Thousand Dollars)" });
  assert.equal(stated.facts.unitInferred, false);
  assert.equal(buildTrade({ rows: t.exports, title: "x" }, { rows: t.imports, title: "y" }, { top: 5 }).entities.length, 5);
});
test("industry race: leaves only, value and % of GDP views, sector colours", () => {
  const s = buildIndustry({ rows: industryTable(), title: "Gross Domestic Product At Current Prices, By Industry, Annual" });
  assert.equal(s.kind, "barrace"); assert.deepEqual(s.views.map((v) => v.id), ["value", "share"]);
  assert.ok(!s.entities.some((e) => /producing|gross|taxes/i.test(e.label)));
  assert.equal(s.entities.find((e) => e.label === "Manufacturing").group, "goods");
  assert.equal(s.entities.find((e) => e.label === "Finance & Insurance").group, "services");
  const last = s.periods.length - 1, sum = s.entities.reduce((a, e) => a + (e.v.share[last] || 0), 0);
  assert.ok(sum > 80 && sum <= 100.5, `shares of GDP add up to under 100 (${sum})`);
  assert.ok(s.facts.nestRatio < 1.05);
  assert.throws(() => buildIndustry({ rows: { fields: ["DataSeries", "2019", "2020", "2021"], records: [{ DataSeries: "Gross Domestic Product", 2019: "1", 2020: "1", 2021: "1" }] }, title: "" }), /only 0 industry rows/);
});
test("new stories have text, caveats and a spotlight from their facts", () => {
  const F = storyFixtures();
  for (const slug of ["trade-partners", "industries"]) {
    const st = storyBySlug(slug), d = JSON.parse(F[slug]);
    assert.ok(st.narrative(d.facts, d).join(" ").length > 100);
    assert.ok(st.caveats(d.facts, d).length >= 3);
    assert.match(st.notice(d.facts, d).join(" "), /not as cause and effect|doesn't mean an industry shrank/);
    const sp = spotlightFor(st, d); assert.ok(sp && d.periods.includes(sp.at), slug);
  }
  assert.match(storyBySlug("trade-partners").narrative(JSON.parse(F["trade-partners"]).facts).join(" "), /overtook the United States/);
  for (const s of STORIES) assert.ok(TOPICS.some((t) => t.id === s.topic), `${s.slug} has a known topic`);
});
test("topicSummaries: counts, sparkline picks by history, stories per topic", () => {
  const list = [
    { id: "a", name: "A", topic: "economy", years: 40 }, { id: "b", name: "B", topic: "economy", years: 10 }, { id: "c", name: "C", topic: "economy", years: 60 },
    { id: "d", name: "D", topic: "health", years: 5 }, { id: "e", name: "E", topic: "economy", years: 99, deprecated: true },
  ];
  const sparks = { a: { points: [1, 2] }, b: { points: [1, 2] }, c: { points: [3] }, e: { points: [1, 2] } };
  const t = topicSummaries(list, sparks);
  const eco = t.find((x) => x.id === "economy");
  assert.equal(eco.count, 3); assert.equal(eco.withSpark, 2); assert.deepEqual(eco.picks.map((d) => d.id), ["a", "b"]);
  assert.ok(eco.stories.some((s) => s.slug === "trade-partners"));
  assert.ok(!t.some((x) => x.id === "education"), "empty topics left out");
});

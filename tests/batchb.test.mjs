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
import { areaCellsWide, buildAreaAgeingCensus, yearFromTitle } from "../src/storydata.js";
test("area ageing from census tables: wide layout ('Number' label, age-band columns), years from titles", () => {
  const bands = ["0_4", "5_9", "10_14", "15_19", "20_24", "25_29", "30_34", "35_39", "40_44", "45_49", "50_54", "55_59", "60_64", "65_69", "70_74", "75_79", "80_84", "85_89", "90_over"];
  const areas = { "ANG MO KIO": 0.1, PUNGGOL: 0.03, OUTRAM: 0.2 };
  const census = (year, { sexCols = false, subzones = false } = {}) => {
    const k = (year - 2000) / 20;
    const fields = ["Number", "Total", ...(sexCols ? bands.flatMap((b) => [`Total_${b}`, `Males_${b}`]) : bands)];
    const rows = [];
    const row = (name, o) => ({ Number: name, Total: "1000", ...Object.fromEntries(bands.flatMap((b, i) => { const v = String(Math.round(10000 * (i < 3 ? 0.2 - o / 2 : i >= 13 ? (o + k * 0.08) / 6 : 0.05))); return sexCols ? [[`Total_${b}`, v], [`Males_${b}`, String(+v / 2)]] : [[b, v]]; })) });
    rows.push(row("Total", 0.1));
    for (const [a, o] of Object.entries(areas)) { if (subzones) { rows.push(row(`${a} - Total`, o)); rows.push(row(`${a} Central`, o)); } else rows.push(row(a, o)); }
    return { rows: { fields, records: rows.map((r, i) => ({ _id: i + 1, ...r })) }, title: `Resident Population by Planning Area${subzones ? "/Subzone" : ""} and Age Group (Census of Population ${year})` };
  };
  const w = areaCellsWide(census(2010, { subzones: true }).rows);
  assert.equal(w.label, "Number"); assert.ok(w.subzoneTable);
  assert.deepEqual([...w.cells.keys()].sort(), ["ANG MO KIO", "OUTRAM", "PUNGGOL"], "planning-area totals only; national total skipped");
  const sexed = areaCellsWide(census(2020, { sexCols: true }).rows);
  assert.equal(sexed.columns.length, bands.length, "Total_ columns used, Males_ ignored");
  const s = buildAreaAgeingCensus([census(2000), census(2010, { subzones: true }), census(2020, { sexCols: true })], { regionOf: (k) => TOWN_REGION[k] || null, regions: REGIONS });
  assert.deepEqual(s.periods, ["2000", "2010", "2020"]);
  assert.equal(s.entities.length, 3);
  const o = s.entities.find((e) => e.label === "Outram");
  assert.ok(o.values[2][0] > o.values[0][0], "65+ share rises");
  assert.equal(yearFromTitle("Resident Population by Planning Area/Subzone and Age Group (Census of Population 2010)"), 2010);
});
test("census subzone tables without '- Total' rows: only URA planning areas become bubbles", () => {
  const bands = ["0_4", "5_9", "10_14", "15_19", "20_24", "25_29", "30_34", "35_39", "40_44", "45_49", "50_54", "55_59", "60_64", "65_69", "70_74", "75_79", "80_84", "85_and_over"];
  const row = (n) => ({ Number: n, ...Object.fromEntries(bands.map((b) => [b, "500"])) });
  const labels = ["Total", "Ang Mo Kio", "Ang Mo Kio Town Centre", "Cheng San", "Bedok", "Bedok North", "Kallang", "Lavender"];
  const rows = { fields: ["Number", ...bands], records: labels.map((l, i) => ({ _id: i + 1, ...row(l) })) };
  const known = new Set(["ANGMOKIO", "BEDOK", "KALLANG"]);
  const w = areaCellsWide(rows, { known });
  assert.deepEqual([...w.cells.keys()], ["ANG MO KIO", "BEDOK", "KALLANG"]);
  assert.ok(w.subzoneTable); assert.deepEqual(w.dropped, ["Ang Mo Kio Town Centre", "Cheng San", "Bedok North", "Lavender"]);
});
test("census '<Area>- Total' with any spacing around the dash; a year far short of the best is dropped", () => {
  const bands = ["0_4", "5_9", "10_14", "15_19", "20_24", "25_29", "30_34", "35_39", "40_44", "45_49", "50_54", "55_59", "60_64", "65_69", "70_74", "75_79", "80_84", "85_and_over"];
  const mk = (labels, title) => ({ rows: { fields: ["Number", ...bands], records: labels.map((l, i) => ({ _id: i + 1, Number: l, ...Object.fromEntries(bands.map((b) => [b, "800"])) })) }, title });
  const known = new Set(["ANGMOKIO", "BEDOK", "KALLANG", "PUNGGOL", "TAMPINES"]);
  const w = areaCellsWide(mk(["Total", "Ang Mo Kio- Total", "Cheng San", "Bedok -Total", "Bedok North", "Kallang - Total", "Punggol-Total", "Tampines -  Total"], "x").rows, { known });
  assert.deepEqual([...w.cells.keys()], ["ANG MO KIO", "BEDOK", "KALLANG", "PUNGGOL", "TAMPINES"]);
  assert.deepEqual(w.totalsDropped, []);
  const full = ["Ang Mo Kio", "Bedok", "Kallang", "Punggol", "Tampines"];
  const s = buildAreaAgeingCensus([mk(full, "Census of Population 2010"), mk(full.slice(0, 3), "General Household Survey 2015"), mk(full, "Census of Population 2020")], { known, regionOf: () => null, regions: [] });
  assert.deepEqual(s.periods, ["2010", "2020"], "2015 matched 3 of 5 (< 80%) and is dropped");
  assert.match(s.stats.columns.tables.find((x) => x.year === 2015).reason, /under 80%/);
});
test("the browser never loads the build-time builders (storydata.js)", async () => {
  const { readFileSync } = await import("node:fs");
  const seen = new Set(), stack = ["app.js"];
  while (stack.length) {
    const f = stack.pop();
    if (seen.has(f)) continue;
    seen.add(f);
    const src = readFileSync(new URL(`../src/${f}`, import.meta.url), "utf8");
    for (const m of src.matchAll(/^\s*import\s[^;]*?from\s+"\.\/([\w.-]+)"/gm)) stack.push(m[1]);
  }
  assert.ok(seen.has("storypage.js") && seen.has("barrace.js") && seen.has("pyramid.js"));
  assert.ok(!seen.has("storydata.js"), `browser import graph: ${[...seen].join(", ")}`);
});

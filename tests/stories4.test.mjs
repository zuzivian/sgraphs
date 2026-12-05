import { test } from "node:test";
import assert from "node:assert/strict";
import { decileOf, decileOfColumn, decileSections, incomeMeasure, buildIncome, columnSeries } from "../src/storydata.js";
import { STORIES, isoWeek, storyOfWeek, spotlightFor, storyBySlug } from "../src/stories.js";
import { incomeTables } from "./fixtures/story-tables.mjs";
import { storyFixtures } from "./fixtures/stories-json.mjs";

const TITLE = "Average Monthly Household Income From Work (Including Employer CPF Contributions) Among Resident Employed Households By Deciles, Annual";

test("decileOf: ordinals, 'Decile n', percentile ranges, lowest/highest 10%; not totals or years", () => {
  assert.equal(decileOf("1st"), 1); assert.equal(decileOf("10th"), 10); assert.equal(decileOf("3rd Decile"), 3);
  assert.equal(decileOf("Decile 7"), 7); assert.equal(decileOf("1st - 10th"), 1); assert.equal(decileOf("91st-100th"), 10);
  assert.equal(decileOf("41st to 50th"), 5); assert.equal(decileOf("Lowest 10%"), 1); assert.equal(decileOf("Highest 10%"), 10);
  for (const x of ["Total", "Average", "2019", "11th", "1st - 20th", "Including Employer CPF Contributions"]) assert.equal(decileOf(x), null, x);
});
test("decileSections: header rows name sections; long tables carry them in columns", () => {
  const { income } = incomeTables({ decileLabel: (d) => `${(d - 1) * 10 + 1}st - ${d * 10}th` });
  const w = decileSections(income);
  assert.equal(w.grain, "year");
  assert.deepEqual([...w.sections.keys()], ["Including Employer CPF Contributions", "Excluding Employer CPF Contributions"]);
  assert.equal(w.sections.get("Including Employer CPF Contributions").size, 10);
  const long = { fields: ["_id", "year", "basis", "decile", "value"], records: [] };
  let id = 1;
  for (const y of [2020, 2021]) for (let d = 1; d <= 10; d++) long.records.push({ _id: id++, year: String(y), basis: "Including CPF", decile: `${d}${d === 1 ? "st" : d === 2 ? "nd" : d === 3 ? "rd" : "th"}`, value: String(1000 * d + y) });
  const l = decileSections(long);
  assert.equal(l.sections.get("Including CPF").size, 10);
});
test("incomeMeasure reads real/nominal, base year, per-member and CPF basis from titles", () => {
  assert.deepEqual(incomeMeasure(TITLE), { real: false, base: null, perMember: false, cpf: "including", fromWork: true });
  const r = incomeMeasure("Average Monthly Household Employment Income Per Household Member Among Resident Employed Households by Deciles (At 2019 Prices)");
  assert.equal(r.real, true); assert.equal(r.base, "2019"); assert.equal(r.perMember, true);
  assert.equal(incomeMeasure("... In Real Terms").real, true);
});
test("buildIncome: CPF-inclusive section, every year a period (gaps null), 6 deciles drawn, Gini on its own small panel", () => {
  const { income, gini } = incomeTables({ skipYears: [2004, 2005] });
  const s = buildIncome({ rows: income, title: TITLE }, { rows: gini, title: "Gini Coefficient Among Resident Employed Households" });
  assert.equal(s.kind, "lines");
  assert.equal(s.facts.section, "Including Employer CPF Contributions");
  assert.equal(s.periods[0], "2000"); assert.equal(s.periods.at(-1), "2025"); assert.equal(s.periods.length, 26);
  assert.deepEqual(s.facts.missingYears, [2004, 2005]);
  const [inc, g] = s.panels;
  assert.equal(inc.series.length, 6); assert.equal(inc.unit, "S$, nominal"); assert.equal(inc.money, true);
  assert.equal(inc.series[0].values[s.periods.indexOf("2004")], null, "missing year is a gap, not bridged");
  assert.deepEqual(g.series.map((x) => x.label), ["From work", "After transfers"]);
  assert.equal(g.small, true); assert.equal(g.zero, false); assert.equal(g.digits, 3);
  assert.deepEqual(s.stats.gini.dropped, ["Based On Modified OECD Equivalence Scale"]);
  assert.equal(s.stats.gini.yearsBefore, 2, "Gini years before the income table are dropped and counted");
  assert.equal(s.facts.gini.series[1].peak.at, "2007");
  assert.ok(s.facts.ratio10to1[0] > 1 && s.facts.deciles.length === 10);
  assert.equal(s.facts.fastest.d, 10);
});
test("buildIncome: Gini published 0-100 is rescaled; no Gini means one panel; no full section throws", () => {
  const { income, gini } = incomeTables({ giniScale: 100 });
  const s = buildIncome({ rows: income, title: TITLE }, { rows: gini, title: "Gini" });
  assert.ok(s.panels[1].series[0].values.every((v) => v == null || (v > 0 && v < 1)));
  assert.equal(s.facts.gini.scaled, true);
  assert.equal(buildIncome({ rows: income, title: TITLE }).panels.length, 1);
  const cut = { ...income, records: income.records.filter((r) => r.DataSeries !== "10th") };
  assert.throws(() => buildIncome({ rows: cut, title: TITLE }), /no section with all 10 deciles/);
});
test("household-income story text: nominal caveat, household-vs-member caveat, causation note", () => {
  const d = JSON.parse(storyFixtures()["household-income"]);
  const st = storyBySlug("household-income");
  const cav = st.caveats(d.facts, d).join(" ");
  assert.match(cav, /Nominal: these are current dollars/);
  assert.match(cav, /whole household, not per person/);
  assert.match(cav, /Gini is computed on income per household member/);
  assert.match(cav, /No figures for 2004/);
  assert.match(st.notice(d.facts, d).join(" "), /separate panels and scales; seeing them move together doesn't show what drove either/);
  assert.match(st.narrative(d.facts, d).join(" "), /in nominal dollars \(not adjusted for inflation\)/);
  const real = { ...d.facts, measure: { ...d.facts.measure, real: true, base: "2019" } };
  assert.match(st.caveats(real, d)[0], /Real terms: adjusted for inflation as published, in 2019 dollars/);
});
test("isoWeek matches ISO 8601, including year boundaries", () => {
  assert.deepEqual(isoWeek(new Date("2026-12-04T12:00:00Z")), { year: 2026, week: 49 });
  assert.deepEqual(isoWeek(new Date("2021-01-03T12:00:00Z")), { year: 2020, week: 53 });
  assert.deepEqual(isoWeek(new Date("2024-12-30T12:00:00Z")), { year: 2025, week: 1 });
  assert.deepEqual(isoWeek(new Date("2026-01-01T12:00:00Z")), { year: 2026, week: 1 });
});
test("storyOfWeek rotates through every story, one per week, deterministically", () => {
  const seen = [];
  for (let w = 0; w < STORIES.length; w++) seen.push(storyOfWeek(new Date(Date.UTC(2026, 0, 5 + w * 7))).story.slug);
  assert.deepEqual([...new Set(seen)].sort(), STORIES.map((s) => s.slug).sort(), "each story once in N consecutive weeks");
  const a = storyOfWeek(new Date("2026-12-01T01:00:00Z")), b = storyOfWeek(new Date("2026-12-06T22:00:00Z"));
  assert.equal(a.story.slug, b.story.slug, "same week, same story");
});
test("every story has a spotlight: a real period of its data and a hook built from its facts", () => {
  const F = storyFixtures();
  for (const s of STORIES) {
    const d = JSON.parse(F[s.slug]);
    const sp = spotlightFor(s, d);
    assert.ok(sp, s.slug);
    assert.equal(d.periods[sp.index], sp.at, s.slug);
    assert.ok(sp.hook.length > 20 && sp.hook.length < 200, `${s.slug}: ${sp.hook}`);
    assert.doesNotMatch(sp.hook, /undefined|NaN|null/, s.slug);
  }
  assert.equal(spotlightFor(STORIES[0], { periods: [], facts: null, entities: [] }), null, "no data, no spotlight");
});

test("storyOfWeek skips stories whose data isn't in the build, in rotation order", () => {
  const when = new Date("2026-12-04T12:00:00Z"); // week 49
  const first = storyOfWeek(when).story;
  assert.equal(first, STORIES[48 % STORIES.length]);
  const next = storyOfWeek(when, STORIES, (s) => s.slug !== first.slug);
  assert.equal(next.story.slug, STORIES[49 % STORIES.length].slug); assert.equal(next.skipped, 1);
  assert.equal(storyOfWeek(when, STORIES, () => false), null);
});
test("income: deciles as columns, one row per year (data.gov.sg's real layout)", () => {
  const cols = ["IncomeDecile1_1st_10thPercentile2", ...[2, 3, 4, 5, 6, 7, 8, 9].map((d) => `IncomeDecile1_${(d - 1) * 10 + 1}${d === 3 ? "st" : d === 2 ? "th" : "st"}_${d * 10}thPercentile`), "IncomeDecile1_91st_100thPercentile"];
  cols[1] = "IncomeDecile1_11th_20thPercentile";
  assert.deepEqual(cols.map(decileOfColumn), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(decileOfColumn("Dollar"), null); assert.equal(decileOfColumn("Total"), null);
  const records = [];
  for (let y = 2000; y <= 2025; y++) if (y !== 2004) records.push({ _id: y, Dollar: String(y), Total: "9000", ...Object.fromEntries(cols.map((c, i) => [c, String((i + 1) * 1000 + (y - 2000) * 50)])) });
  const rows = { fields: ["Dollar", "Total", ...cols], records };
  const sec = decileSections(rows);
  assert.match(sec.layout, /deciles as columns, period in "Dollar"/);
  assert.deepEqual(sec.others, ["column Total (not a decile; ignored)"]);
  const gini = { fields: ["year", "gini_from_work", "gini_after_transfers_taxes"], records: records.map((r) => ({ year: r.Dollar, gini_from_work: "0.450", gini_after_transfers_taxes: "0.410" })) };
  assert.equal(columnSeries(gini).series.size, 2);
  const s = buildIncome({ rows, title: TITLE }, { rows: gini, title: "Gini Coefficient" });
  assert.equal(s.periods[0], "2000"); assert.equal(s.periods.at(-1), "2025");
  assert.deepEqual(s.facts.missingYears, [2004]);
  assert.equal(s.panels[0].series[0].values[0], 1000);
  assert.deepEqual(s.panels[1].series.map((x) => x.label), ["From work", "After transfers"]);
  assert.throws(() => decileSections({ fields: cols, records: [{ [cols[0]]: "1" }] }), /no column holds periods.*first row/);
});
test("income: years as columns, deciles as rows labelled in a 'Dollar' column (data.gov.sg's 2015-2025 table)", () => {
  const years = [2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];
  const labels = ["Total", "IncomeDecile1_1st_10thPercentile2", "IncomeDecile1_11th_20thPercentile", ...[3, 4, 5, 6, 7, 8, 9].map((d) => `IncomeDecile1_${(d - 1) * 10 + 1}st_${d * 10}thPercentile`), "IncomeDecile1_91st_100thPercentile"];
  const records = labels.map((l, i) => ({ _id: i + 1, Dollar: l, ...Object.fromEntries(years.map((y) => [String(y), String(1000 * (i || 5) + (y - 2015) * 40)])) }));
  const rows = { fields: ["Dollar", ...years.map(String)], records };
  const s = buildIncome({ rows, title: "Average Monthly Household Market Income Among Resident Employed Households by Deciles, 2015-2025" });
  assert.equal(s.periods[0], "2015"); assert.equal(s.periods.at(-1), "2025");
  assert.equal(s.panels[0].series[0].values[0], 1000);
  assert.equal(s.facts.deciles.length, 10);
});
test("income: the real 2000-2025 table's labels ('1st (Lowest)' … '10th (Highest)', plus Total)", () => {
  const labels = ["Total", "1st (Lowest)", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th", "9th", "10th (Highest)"];
  assert.deepEqual(labels.map(decileOf), [null, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  const years = [...Array(26)].map((_, i) => String(2000 + i));
  const records = labels.map((l, i) => ({ _id: i + 1, Dollar: l, ...Object.fromEntries(years.map((y, k) => [y, String((i || 5.5) * 1000 + k * 30)])) }));
  const s = buildIncome({ rows: { fields: ["Dollar", ...years], records }, title: "Average Monthly Household Employment Income (Including Employer CPF Contributions) Among Resident Employed Households by Deciles, 2000-2025" });
  assert.equal(s.facts.deciles.length, 10);
  assert.equal(s.periods[0], "2000"); assert.equal(s.periods.at(-1), "2025");
  assert.equal(s.panels[0].series[0].values[0], 1000, "1st (Lowest) is decile 1");
  assert.equal(s.facts.deciles[9].first, 10000, "10th (Highest) is decile 10");
});

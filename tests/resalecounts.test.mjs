import { test } from "node:test";
import assert from "node:assert/strict";
import { findHistorical, countByMonth, mergeMonths, toQuarters, freezeToJson, frozenFromJson, frozenComplete } from "../src/resalecounts.js";
import { freezeResaleHistory } from "../scripts/freeze-resale-history.mjs";

// SYNTHETIC catalogue rows and resale tables, shaped like data.gov.sg's.
const CAT = [
  { id: "d_appr", name: "Resale flat prices based on approval date, 2000 - Feb 2012" },
  { id: "d_r1214", name: "Resale Flat Prices (Based on Registration Date), From Mar 2012 to Dec 2014" },
  { id: "d_r1516", name: "Resale flat prices based on registration date from Jan-2015 to Dec-2016" },
  { id: "d_live", name: "Resale flat prices based on registration date from Jan-2017 onwards" },
  { id: "d_other", name: "Median Resale Prices for Registered Applications by Town and Flat Type" },
];
function months(from, to) {
  const out = []; let [y, m] = from.split("-").map(Number); const [ty, tm] = to.split("-").map(Number);
  while (y < ty || (y === ty && m <= tm)) { out.push(`${y}-${String(m).padStart(2, "0")}`); if (++m > 12) { m = 1; y++; } }
  return out;
}
function table(from, to, { extra = [] } = {}) {
  const records = [];
  for (const mk of [...months(from, to), ...extra]) {
    records.push({ month: mk, town: "ANG MO KIO", flat_type: "4 ROOM" }, { month: mk, town: "ANG MO KIO", flat_type: "3 ROOM" });
    records.push({ month: mk, town: "KALLANG/WHAMPOA", flat_type: "4 ROOM" });
  }
  return { records, fields: ["_id", "month", "town", "flat_type", "resale_price"], total: records.length };
}

test("findHistorical matches each table by title exactly once, else fails listing titles", () => {
  const f = findHistorical(CAT);
  assert.deepEqual(f.map((x) => x.id), ["d_appr", "d_r1214", "d_r1516"]);
  assert.throws(() => findHistorical(CAT.filter((d) => d.id !== "d_r1214")), /registration-2012-2014: 0 matches.*d_appr/);
  assert.throws(() => findHistorical([...CAT, { id: "d_dup", name: "Resale flat prices based on registration date from Jan 2015 to Dec 2016 (copy)" }]), /2 matches/);
});
test("countByMonth counts 4-room and all types per town; spellings join", () => {
  const { months: m, rows } = countByMonth({ records: [
    { month: "2012-03", town: "Kallang / Whampoa", flat_type: "4 ROOM" },
    { month: "2012-03", town: "KALLANG/WHAMPOA", flat_type: "4-ROOM" },
    { month: "2012-03", town: "KALLANG/WHAMPOA", flat_type: "EXECUTIVE" },
  ], fields: ["month", "town", "flat_type"] });
  assert.equal(rows, 3);
  assert.deepEqual(m.get("2012-03").get("KALLANGWHAMPOA"), [2, 3]);
  assert.throws(() => countByMonth({ records: [], fields: ["a"] }), /unexpected resale columns/);
});
test("mergeMonths takes each month from one table only and reports overlaps", () => {
  const a = { id: "A", months: new Map([["2012-02", new Map([["X", [1, 1]]])], ["2012-03", new Map([["X", [5, 5]]])]]) };
  const b = { id: "B", months: new Map([["2012-03", new Map([["X", [7, 7]]])], ["2012-04", new Map([["X", [2, 2]]])]]) };
  const m = mergeMonths([b, a]);
  assert.deepEqual(m.months.get("2012-03").get("X"), [7, 7], "first source wins");
  assert.deepEqual(m.overlaps, [{ month: "2012-03", kept: "B", skipped: "A" }]);
});
test("toQuarters leaves out partial quarters and flags approval/registration mixes", () => {
  const row = new Map([["X", [2, 3]]]);
  const ms = new Map([["2012-01", row], ["2012-02", row], ["2012-03", row], ["2012-04", row], ["2012-05", row]]);
  const src = new Map([["2012-01", "appr"], ["2012-02", "appr"], ["2012-03", "reg"], ["2012-04", "reg"], ["2012-05", "reg"]]);
  const { quarters, flags } = toQuarters(ms, src, (id) => (id === "appr" ? "approval" : "registration"));
  assert.equal(quarters.get(Date.UTC(2012, 0, 1)).get("X"), 6);
  assert.equal(quarters.has(Date.UTC(2012, 3, 1)), false);
  assert.deepEqual(flags.map((f) => [f.quarter, f.flag]), [["2012 Q1", "mixed"], ["2012 Q2", "partial"]]);
});
test("freezeResaleHistory: 2008-2016 complete, boundaries single-sourced, JSON round-trips", async () => {
  const tables = {
    d_appr: table("2000-01", "2012-02"),
    d_r1214: table("2012-03", "2014-12", { extra: ["2012-02"] }), // overlap: registration table wins
    d_r1516: table("2015-01", "2016-12"),
  };
  const logs = [];
  const j = await freezeResaleHistory({ datasets: CAT, fetchTable: async (id) => tables[id], log: (l) => logs.push(l) });
  assert.equal(j.version, 1);
  assert.equal(Object.keys(j.months).length, 108);
  assert.equal(j.monthSource["2012-02"], "d_r1214");
  assert.equal(j.monthSource["2012-01"], "d_appr");
  assert.equal(j.monthSource["2015-01"], "d_r1516");
  assert.deepEqual(j.months["2010-06"], { ANGMOKIO: [1, 2], KALLANGWHAMPOA: [1, 1] });
  assert.ok(logs.some((l) => /overlap 2012-02: kept d_r1214, skipped d_appr/.test(l)));
  const back = frozenFromJson(JSON.parse(JSON.stringify(j)));
  assert.equal(frozenComplete(back.months).ok, true);
  assert.deepEqual(back.months.get("2016-12").get("ANGMOKIO"), [1, 2]);
  assert.deepEqual(frozenComplete(new Map([["2008-01", 1]])).missing.slice(0, 2), ["2008-02", "2008-03"]);
});
test("freeze refuses to write an incomplete range", async () => {
  const tables = { d_appr: table("2000-01", "2012-02"), d_r1214: table("2012-03", "2014-06"), d_r1516: table("2015-01", "2016-12") };
  await assert.rejects(freezeResaleHistory({ datasets: CAT, fetchTable: async (id) => tables[id], log: () => {} }), /incomplete, missing: 2014-07/);
});

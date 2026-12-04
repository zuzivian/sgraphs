import { test } from "node:test";
import assert from "node:assert/strict";
import {
  recordDate, recordRoles, recordViews, isRecordTable, binFor, countOverTime, countByWeekday, calendarDays,
  countByCategory, categoryOverTime, durations, countByDistrict, hexbin, textSummary,
} from "../src/recordstats.js";
import { sparkFrom, fromCache } from "../src/sparks.js";
import { outlineFromGeoJson, simplifyRing } from "../src/regions.js";
import { inferSpec } from "../src/parse.js";
import { bankruptcyTable, datesOnlyTable, categoryOnlyTable, twoDatesTable, placesTable } from "./fixtures/record-tables.mjs";

const DAY = 86400000;
const views = (t) => recordViews(recordRoles(t.records, t.fields)).map((v) => v.id);

test("recordDate reads ISO, dd-Mon-yyyy, d Month yyyy, dd/mm/yyyy, datetimes and yyyymmdd", () => {
  const t = Date.UTC(2021, 2, 5);
  for (const v of ["2021-03-05", "05-Mar-2021", "5 March 2021", "05/03/2021", "2021-03-05 10:22:01", "2021-03-05T10:22:01", "20210305"]) assert.equal(recordDate(v)?.t, t, v);
  for (const v of ["", "na", "31-Feb-2021", "hello", "B 1234/2021"]) assert.equal(recordDate(v), null, v);
});
test("bankruptcy-shaped table: no measure; dates, a date pair, categories, private ID and name columns", () => {
  const t = bankruptcyTable();
  assert.equal(inferSpec(t.records, t.fields), null, "today's page gives up on this table");
  const r = recordRoles(t.records, t.fields);
  assert.deepEqual(r.dates.map((d) => d.id), ["date_of_application", "date_of_discharge"]);
  assert.deepEqual(r.pairs, [["date_of_application", "date_of_discharge"]]);
  assert.deepEqual(r.cats.map((c) => c.id), ["type_of_application", "status"]);
  assert.deepEqual(r.text.map((x) => [x.id, x.private]), [["bankruptcy_no", true], ["name_of_debtor", true]]);
  assert.deepEqual(views(t), ["time", "calendar", "category", "cat-time", "duration", "text"]);
  assert.ok(isRecordTable(r));
});
test("fixture shapes map to the expected views", () => {
  assert.deepEqual(views(datesOnlyTable()), ["time", "calendar"]);
  assert.deepEqual(views(categoryOnlyTable()), ["category", "text"]);
  assert.deepEqual(views(twoDatesTable()), ["time", "calendar", "duration"]);
  assert.deepEqual(views(placesTable()), ["map", "district", "text"]);
  assert.equal(isRecordTable(recordRoles([...Array(100)].map((_, i) => ({ a: `note ${i}` })), ["a"])), false, "text only: nothing to count by");
});
test("count over time: bin by span, zero-filled, partial last bin flagged, unreadable dates counted", () => {
  assert.equal(binFor(0, 90 * DAY), "day"); assert.equal(binFor(0, 5 * 365 * DAY), "month"); assert.equal(binFor(0, 30 * 365 * DAY), "year");
  assert.equal(binFor(0, 90 * DAY, "month"), "month", "never finer than the column");
  const t = bankruptcyTable();
  const c = countOverTime(t.records, "date_of_application");
  assert.equal(c.grain, "month");
  assert.equal(c.points[0].label, "Jan 2019"); assert.equal(c.points.at(-1).label, "Nov 2026");
  assert.equal(c.points.reduce((a, p) => a + p.y, 0), t.records.length, "every record counted once");
  assert.equal(c.partialLast, true, "newest record is 20 Nov, so November is partial");
  const holes = [{ d: "2025-01-05" }, { d: "2025-04-02" }, { d: "nope" }];
  const h = countOverTime(holes, "d", { grain: "month" });
  assert.deepEqual(h.points.map((p) => p.y), [1, 0, 0, 1], "quiet months are zeros, not gaps");
  assert.equal(h.skipped, 1);
});
test("weekday and calendar counts", () => {
  const rows = [{ d: "2026-11-30" }, { d: "2026-12-01" }, { d: "2026-12-01" }, { d: "2026-12-06" }]; // Mon, Tue, Tue, Sun
  assert.deepEqual(countByWeekday(rows, "d").map((x) => x.y), [1, 2, 0, 0, 0, 0, 1]);
  const cal = calendarDays(rows, "d");
  assert.deepEqual(cal.years, [2026]); assert.equal(cal.max, 2);
});
test("count by category: top 15 + Other, blanks separate; category over time keeps one shared axis", () => {
  const c = countByCategory(categoryOnlyTable().records, "licence_type");
  assert.ok(c.points.length <= 16);
  if (c.distinct > 15) assert.match(c.points.at(-1).label, /^Other \(\d+ more\)$/);
  const t = bankruptcyTable();
  const s = categoryOverTime(t.records, "type_of_application", "date_of_application");
  assert.equal(s.grain, "month");
  assert.equal(s.series.length, 3);
  const n = s.series.reduce((a, x) => a + x.points.reduce((b, p) => b + p.y, 0), 0);
  assert.equal(n, t.records.length);
});
test("durations: bins in readable units, median/p90, missing and negative counted and excluded", () => {
  const d = durations(twoDatesTable().records, "licence_start_date", "licence_expiry_date");
  assert.equal(d.unit, "years");
  assert.equal(d.missing, 0); assert.equal(d.negative, 0);
  assert.equal(d.bins.reduce((a, b) => a + b.y, 0), d.n);
  assert.ok(d.median >= 365 && d.p90 >= d.median);
  const b = durations(bankruptcyTable().records, "date_of_application", "date_of_discharge");
  assert.ok(b.missing > b.n, "most cases are not yet discharged");
  const neg = durations([...Array(6)].map((_, i) => ({ a: "2020-01-10", b: i ? `2020-01-${10 + i}` : "2020-01-01" })), "a", "b");
  assert.equal(neg.negative, 1); assert.equal(neg.unit, "days");
});
test("postal districts from the first 2 digits; hexbins inside Singapore only", () => {
  const p = placesTable();
  const c = countByDistrict(p.records, "postal_code");
  assert.equal(c.points.length, 28);
  assert.equal(c.points.reduce((a, x) => a + x.y, 0) + c.unknown, p.records.length);
  assert.equal(countByDistrict([{ z: "018956" }, { z: "828761" }, { z: "12" }], "z").points.filter((x) => x.y).map((x) => x.label.slice(0, 3)).join(","), "D01,D19");
  const h = hexbin([...p.records, { latitude: "40.7", longitude: "-74" }], "latitude", "longitude");
  assert.equal(h.points, p.records.length); assert.equal(h.outside, 1);
  assert.equal(h.hexes.reduce((a, x) => a + x.n, 0), h.points);
});
test("text summary never shows values of private columns", () => {
  const t = bankruptcyTable();
  assert.deepEqual(textSummary(t.records, "name_of_debtor", { private: true }).top, []);
  const s = textSummary([{ a: "kiosk" }, { a: "kiosk" }, { a: "stall" }], "a");
  assert.deepEqual(s.top, [{ label: "kiosk", n: 2 }]); assert.equal(s.distinct, 2);
});
test("record sparklines: counted per month, partial last month dropped, flagged as counted", () => {
  const t = bankruptcyTable();
  const s = sparkFrom({ records: t.records, fields: t.fields });
  assert.equal(s.counted, true); assert.match(s.label, /Records per month \(counted\)/);
  assert.equal(s.to, "Oct 2026", "November (partial) dropped");
  assert.ok(s.points.length <= 60 && s.points.length >= 3);
  assert.ok(sparkFrom({ records: [{ a: "x" }], fields: ["a"] }).skip);
  // Skips cached before record counting existed are retried once; new skips are kept.
  assert.equal(fromCache({ skips: { d1: { updated: "u", skip: "no chartable series" } } }, { id: "d1", updated: "u" }), null);
  assert.deepEqual(fromCache({ skips: { d1: { updated: "u", skip: "no chartable series", v2: true } } }, { id: "d1", updated: "u" }), { skip: "no chartable series" });
  assert.deepEqual(fromCache({ skips: { d1: { updated: "u", skip: "fewer than 3 points" } } }, { id: "d1", updated: "u" }), { skip: "fewer than 3 points" });
});
test("outline: polygons and multipolygons simplified and rounded", () => {
  const ring = [...Array(200)].map((_, i) => [103.8 + 0.1 * Math.cos(i / 31.83), 1.35 + 0.05 * Math.sin(i / 31.83)]);
  assert.ok(simplifyRing(ring, 0.002).length < 60);
  const o = outlineFromGeoJson({ features: [
    { properties: { PLN_AREA_N: "A" }, geometry: { type: "Polygon", coordinates: [ring] } },
    { properties: { PLN_AREA_N: "B" }, geometry: { type: "MultiPolygon", coordinates: [[ring], [ring.slice(0, 3)]] } },
  ] });
  assert.equal(o.areas.length, 2); assert.equal(o.areas[1].rings.length, 1, "degenerate ring dropped");
  assert.ok(o.areas[0].rings[0].every(([x, y]) => String(x).split(".")[1].length <= 4 && String(y).split(".")[1].length <= 4));
});
test("years as columns is a wide time series, never a record table (bankruptcy annual pivot)", async () => {
  const { recordPlan } = await import("../src/records.js").catch(() => ({}));
  const years = [...Array(34)].map((_, i) => String(1992 + i));
  const rows = ["Bankruptcy Applications", "Bankruptcy Orders", "Discharges"].map((l, i) => ({ _id: i + 1, DataSeries: l, ...Object.fromEntries(years.map((y) => [y, String(1000 + i * 300)])) }));
  const fields = ["DataSeries", ...years];
  if (recordPlan) assert.equal(recordPlan(rows, fields), null);
  assert.equal(sparkFrom({ records: rows, fields }).counted, undefined, "no counted sparkline for a pivot table");
});
test("outline reads GeometryCollections and skips rings that aren't longitude/latitude", () => {
  const ring = [[103.8, 1.3], [103.9, 1.3], [103.9, 1.4], [103.8, 1.4], [103.8, 1.3]];
  const o = outlineFromGeoJson({ features: [{ properties: {}, geometry: { type: "GeometryCollection", geometries: [{ type: "Polygon", coordinates: [ring.map(([x, y]) => [x, y, 0])] }] } }] });
  assert.equal(o.areas.length, 1);
  const svy = outlineFromGeoJson({ features: [{ properties: {}, geometry: { type: "Polygon", coordinates: [ring.map(([x, y]) => [x * 200, y * 20000])] } }] });
  assert.equal(svy.areas.length, 0); assert.match(svy.skipped, /not in longitude\/latitude/);
});

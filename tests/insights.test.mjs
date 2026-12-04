import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseRows } from "../src/parse.js";
import { summarize, caption, pctChange, extreme, downsample } from "../src/insights.js";
import { FEATURED, TOPICS } from "../src/featured.js";

const fx = (f) => parseRows(JSON.parse(readFileSync(new URL(`./fixtures/${f}`, import.meta.url))));
const pts = (...ys) => ys.map((y, i) => ({ x: Date.UTC(2015 + i, 0, 1), label: String(2015 + i), y }));

test("pctChange: first to last, refuses zero/negative bases", () => {
  assert.equal(pctChange(pts(100, 120, 138)).pct, 38);
  assert.ok(Math.abs(pctChange(pts(200, 150)).pct + 25) < 1e-9);
  assert.equal(pctChange(pts(0, 5)), null);
  assert.equal(pctChange(pts(-3, 5)), null);
  assert.equal(pctChange(pts(5)), null);
});
test("extreme picks the first max/min", () => {
  assert.equal(extreme(pts(1, 9, 9, 2), "max").label, "2016");
  assert.equal(extreme(pts(4, 1, 7), "min").label, "2016");
});
test("caption texts", () => {
  const s = { kind: "time", points: pts(100, 120, 138), unit: "", y: "value", yLabel: "", seriesName: "" };
  assert.deepEqual(caption(s, "change"), { kind: "change", text: "Up 38% since 2015" });
  assert.deepEqual(caption({ ...s, points: pts(200, 150) }, "change"), { kind: "change", text: "Down 25% since 2015" });
  assert.deepEqual(caption({ ...s, points: pts(100, 100.2) }, "change"), { kind: "change", text: "Little changed since 2015" });
  assert.deepEqual(caption({ ...s, points: pts(100, 103.44) }, "change"), { kind: "change", text: "Up 3.4% since 2015" });
  assert.equal(caption(s, "peak").text, "Peak: 2017 (138)");
  assert.equal(caption(s, "low").text, "Low: 2015 (100)");
  assert.equal(caption(s, "latest").text, "Latest: 2017 · 138");
  assert.equal(caption({ ...s, points: pts(0, 5) }, "change"), null, "no % on a zero base");
});
test("auto caption: change for levels, peak for rates and percentages", () => {
  const base = { kind: "time", points: pts(2, 4, 3), y: "value", yLabel: "", seriesName: "" };
  assert.equal(caption({ ...base, unit: "" }).kind, "change");
  assert.equal(caption({ ...base, unit: "%" }).kind, "peak");
  assert.equal(caption({ ...base, unit: "", y: "unemployment_rate" }).kind, "peak");
  assert.equal(caption({ ...base, unit: "", seriesName: "Mean Air Temperature" }).kind, "peak");
  assert.equal(caption({ ...base, unit: "", points: pts(5, 5.01) }).kind, "peak", "tiny change -> peak");
});

test("summarize long monthly data: picks one series, averages, captions", () => {
  const s = summarize(fx("rows-d_fx_resale_monthly.json"));
  assert.equal(s.kind, "time");
  assert.equal(s.seriesName, "3 ROOM", "no headline row -> first series seen");
  assert.equal(s.points.length, 94);
  assert.equal(s.points[0].label, "Jan 2019");
  const c = caption(s, "change");
  assert.match(c.text, /^Up \d+% since Jan 2019$/);
  // Check the maths against an independent computation of the same mean.
  const recs = fx("rows-d_fx_resale_monthly.json").records.filter((r) => r.flat_type === "3 ROOM");
  const mean = (m) => { const v = recs.filter((r) => r.month === m).map((r) => +r.resale_price); return v.reduce((a, b) => a + b) / v.length; };
  const expected = Math.round(((mean("2026-10") - mean("2019-01")) / mean("2019-01")) * 100);
  assert.equal(c.text, `Up ${expected}% since Jan 2019`);
});
test("summarize wide SingStat-style table: headline row preferred", () => {
  const s = summarize(fx("rows-d_fx_cpi_wide.json"));
  assert.equal(s.seriesName, "All Items");
  assert.equal(s.grain, "quarter");
  assert.equal(s.points[0].label, "2018 Q1");
});
test("summarize category data: top caption names the leader", () => {
  const data = fx("rows-d_fx_bus_stops.json");
  const s = summarize(data);
  assert.equal(s.kind, "category");
  assert.equal(s.categories, 12, "capped bars");
  const top = data.records.reduce((a, b) => (+b.number_of_bus_stops > +a.number_of_bus_stops ? b : a));
  assert.equal(caption(s).text, `Highest of 12 by planning area: ${top.planning_area} (${top.number_of_bus_stops})`);
  assert.equal(caption(s, "change"), null);
});
test("summarize refuses partial, empty or non-numeric data", () => {
  const d = fx("rows-d_fx_bus_stops.json");
  assert.equal(summarize({ ...d, total: d.records.length + 1 }), null, "truncated -> no card");
  assert.equal(summarize({ records: [], fields: [], total: 0 }), null);
  assert.equal(summarize(fx("rows-d_fx_directory.json")), null);
});
test("downsample keeps ends and extremes", () => {
  const p = pts(...Array.from({ length: 300 }, (_, i) => (i === 137 ? 999 : i === 211 ? -5 : i % 7)));
  const d = downsample(p, 50);
  assert.ok(d.length <= 52);
  assert.equal(d[0], p[0]); assert.equal(d.at(-1), p.at(-1));
  assert.ok(d.some((q) => q.y === 999) && d.some((q) => q.y === -5));
});
test("featured list is well-formed", () => {
  const keys = new Set(TOPICS.map((t) => t.key));
  const ids = new Set();
  for (const f of FEATURED) {
    assert.match(f.id, /^d_[0-9a-f]{32}$/, f.id);
    assert.ok(keys.has(f.topic), f.topic);
    assert.ok(!ids.has(f.id), "duplicate " + f.id); ids.add(f.id);
    assert.ok(["auto", "change", "peak", "low", "latest", "top"].includes(f.caption));
  }
  for (const t of TOPICS) assert.ok(FEATURED.some((f) => f.topic === t.key), "empty shelf " + t.key);
});

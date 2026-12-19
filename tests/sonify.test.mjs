import { test } from "node:test";
import assert from "node:assert/strict";
import { soundTracks, freqFor, schedule, legendText, fmtValue } from "../src/sonify.js";
import { medianAge } from "../src/storyutil.js";
import { storyFixtures } from "./fixtures/stories-json.mjs";

const F = Object.fromEntries(Object.entries(storyFixtures()).map(([k, v]) => [k, JSON.parse(v)]));

test("soundTracks: every kind but rate pyramids has tracks, one value per period", () => {
  for (const [slug, d] of Object.entries(F)) {
    const t = soundTracks(d);
    if (slug === "women-at-work") { assert.deepEqual(t, [], "rates across bands aren't averaged"); continue; }
    assert.ok(t.length >= 1, slug);
    for (const x of t) assert.equal(x.values.length, d.periods.length, `${slug} ${x.id}`);
  }
});

test("soundTracks: the default is the pinned entity, else the chart's leader at the latest period", () => {
  const d = F["hdb-towns"];
  const latest = (e) => e.values.at(-1)[0];
  const leader = d.entities.reduce((b, e) => (latest(e) > latest(b) ? e : b));
  assert.equal(soundTracks(d)[0].id, leader.id);
  assert.equal(soundTracks(d, { pinned: ["PUNGGOL"] })[0].id, "PUNGGOL");
  assert.equal(soundTracks(d).length, d.entities.length);
});

test("soundTracks: pyramid plays median age; heatmap plays complete years only; lines play every series", () => {
  const a = F.ageing, t = soundTracks(a);
  assert.equal(t.length, 1);
  assert.equal(t[0].values[0], medianAge(a.values[0].M.map((m, b) => m + a.values[0].F[b])));
  const c = F.climate, h = soundTracks(c);
  assert.equal(h.length, c.panels.length);
  c.panels[0].values.forEach((row, i) => { if (row.some((v) => v == null)) assert.equal(h[0].values[i], null); });
  const coe = F.coe;
  assert.equal(soundTracks(coe).length, coe.panels.reduce((n, p) => n + p.series.length, 0));
});

test("freqFor: two octaves from 220 Hz, in semitones; missing values rest", () => {
  assert.equal(freqFor(0, 0, 10), 220);
  assert.equal(freqFor(10, 0, 10), 880);
  assert.ok(Math.abs(freqFor(5, 0, 10) - 440) < 1e-9);
  assert.equal(freqFor(null, 0, 10), null);
  assert.equal(freqFor(3, 3, 3), 220 * 2 ** (12 / 12), "a flat series sits mid-range");
});

test("schedule: one note per period, evenly spaced, 45 to 300 ms each, about 9 s in all", () => {
  const s = schedule([1, null, 3, 2]);
  assert.equal(s.length, 4);
  assert.deepEqual(s.map((n) => n.at), [0, 300, 600, 900], "short series cap at 300 ms");
  assert.equal(s[1].freq, null);
  assert.equal(s[0].freq, 220); assert.equal(s[2].freq, 880);
  const long = schedule(Array.from({ length: 1000 }, (_, i) => i));
  assert.equal(long[1].at, 45, "long series floor at 45 ms");
  const mid = schedule(Array.from({ length: 90 }, (_, i) => i));
  assert.equal(mid[1].at, 100);
});

test("legendText names the lowest and highest values and when, from the data", () => {
  const P = ["2020", "2021", "2022", "2023"];
  assert.equal(legendText({ label: "Thing", unit: "S$", values: [5, null, 2, 9] }, P),
    "Thing, 2020 to 2023, one note per period. Lowest note: S$2 (2022); highest: S$9 (2023). Silent beats are periods with no data.");
  assert.match(legendText(soundTracks(F.ageing)[0], F.ageing.periods), /^Median age of residents, 1990 to 2025, one note per period\. Lowest note: [\d.]+ years \(\d{4}\); highest: [\d.]+ years \(\d{4}\)\.$/);
});

test("fmtValue: currency and percent units read naturally", () => {
  assert.equal(fmtValue(1500, "S$, nominal"), "S$1,500 nominal");
  assert.equal(fmtValue(16, "% of residents"), "16% of residents");
  assert.equal(fmtValue(-0.6, "°C"), "−0.6 °C");
  assert.equal(fmtValue(286100.4, "S$"), "S$286,100");
  assert.equal(fmtValue(-8, "%"), "−8%");
  assert.equal(fmtValue(42, ""), "42");
});

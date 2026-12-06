import { test } from "node:test";
import assert from "node:assert/strict";
import { MOTION, easeInOut, easeOut, grainOf, periodMs, sweepMs, keyframes, playhead } from "../src/motiontokens.js";

test("easings start at 0, end at 1, and ease-in-out is symmetric", () => {
  for (const e of [easeInOut, easeOut]) { assert.equal(e(0), 0); assert.equal(e(1), 1); }
  assert.ok(Math.abs(easeInOut(0.5) - 0.5) < 1e-9);
  assert.ok(Math.abs(easeInOut(0.2) + easeInOut(0.8) - 1) < 1e-9);
  assert.ok(easeInOut(0.1) < 0.1 && easeInOut(0.9) > 0.9, "slow at both ends");
});

test("period steps are 600–900 ms by grain; line sweeps take about 12 s whatever their length", () => {
  assert.equal(grainOf(["2008", "2009"]), "annual");
  assert.equal(grainOf(["2008 Q1"]), "quarterly");
  assert.equal(grainOf(["Jan 2008"]), "monthly");
  for (const p of [["2008"], ["2008 Q1"], ["Jan 2008"]]) assert.ok(periodMs(p) >= 600 && periodMs(p) <= 900, p[0]);
  assert.equal(Math.round(sweepMs(298) * 297), 12000);
  assert.equal(sweepMs(26), MOTION.sweepMaxMs, "short series are capped so they don't crawl");
  assert.equal(sweepMs(100000), MOTION.sweepMinMs);
  assert.ok(MOTION.glideMs >= 600 && MOTION.glideMs <= 900);
});

test("keyframes: real periods from start to end, evenly spaced, at most N steps", () => {
  assert.deepEqual(keyframes(0, 4, 18), [0, 1, 2, 3, 4]);
  const k = keyframes(0, 221, 18);
  assert.equal(k[0], 0); assert.equal(k.at(-1), 221);
  assert.ok(k.length - 1 <= 19, `${k.length - 1} steps`);
  assert.ok(k.every((x, i) => i === 0 || x > k[i - 1]));
  assert.deepEqual(keyframes(5, 5), [5]);
});

test("playhead: time-based, so the same elapsed time lands in the same place at any frame rate", () => {
  for (const sweep of [false, true]) {
    const at = (fps) => { const h = playhead({ N: 50, stepMs: 600, sweep }); h.reset(0); const dt = 1000 / fps; for (let t = 0; t < 4000 - 1e-9; t += dt) h.advance(dt); return h.f; };
    const a = at(60), b = at(30), c = at(144);
    assert.ok(Math.abs(a - b) < 0.05 && Math.abs(a - c) < 0.05, `${sweep ? "sweep" : "step"}: ${a} ${b} ${c}`);
  }
  // Step mode: whole periods at whole steps, eased in between (slow near each period).
  const h = playhead({ N: 10, stepMs: 600 }); h.reset(0);
  h.advance(600); assert.ok(Math.abs(h.f - 1) < 1e-9);
  h.advance(60); assert.ok(h.f - 1 < 0.1 * 0.5, "starts each step slowly");
  h.advance(240); assert.ok(Math.abs(h.f - 1.5) < 1e-9, "half way at half time");
  // Ends exactly on the last period.
  for (let i = 0; i < 100; i++) h.advance(100);
  assert.equal(h.f, 9); assert.ok(h.done);
});

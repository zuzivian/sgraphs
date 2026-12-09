// Poke the chart (home) and the explored thread: the computed comparisons, quick picks, scrub
// easing and the device-only "explored" list. Pure functions; no DOM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ratioText, valueText, sinceText, pairText, biggestRise, firstWith, lastWith, pokeOrder } from "../src/poke.js";
import { explored, markExplored, forgetExplored, nextStory, threadHtml } from "../src/explored.js";
import { approach, MOTION } from "../src/motiontokens.js";
import { STORIES } from "../src/stories.js";

test("ratioText: one decimal under 10, whole numbers from 10", () => {
  assert.equal(ratioText(1.04), "1.0×");
  assert.equal(ratioText(3.456), "3.5×");
  assert.equal(ratioText(9.96), "10×");
  assert.equal(ratioText(103.2), "103×");
});
test("valueText: each story unit reads naturally", () => {
  assert.equal(valueText(335800, "S$"), "S$335,800");
  assert.equal(valueText(4.25, "S$bn"), "S$4.3bn");
  assert.equal(valueText(12.3, "S$ billion"), "S$12 billion");
  assert.equal(valueText(1860, "S$, nominal"), "S$1,860 (nominal)");
  assert.equal(valueText(17.26, "% of residents"), "17.3% of residents");
  assert.equal(valueText(55912, "visitors"), "55,912 visitors");
  assert.equal(valueText(null, "S$"), "no figure");
});
test("sinceText: ratios for amounts, points for percentages, nothing when not meaningful", () => {
  assert.equal(sinceText(335800, 300000, "S$", "2009 Q1"), "1.1× its 2009 Q1 level");
  assert.equal(sinceText(21.4, 17.2, "% of residents", "2011"), "+4.2 points since 2011");
  assert.equal(sinceText(1.5, 3.0, "%", "2010"), "−1.5 points since 2010");
  assert.equal(sinceText(100, 0, "visitors", "Jan 2008"), null, "no ratio from zero");
  assert.equal(sinceText(3360, 120000, "visitors", "Jan 2008"), "3% of its Jan 2008 level", "a tiny ratio reads as a share, not 0.0×");
  assert.equal(sinceText(50, 120000, "visitors", "Jan 2008"), "under 1% of its Jan 2008 level");
  assert.equal(sinceText(12000, 100000, "visitors", "Jan 2008"), "0.1× its Jan 2008 level");
  assert.equal(sinceText(-2, 5, "S$bn", "2000"), null, "no ratio for a negative");
  assert.equal(sinceText(null, 5, "S$", "x"), null);
});
test("pairText: compares two pinned marks at the same period", () => {
  assert.equal(pairText("Punggol", 600000, "Bedok", 400000, "S$"), "Punggol is 1.5× Bedok");
  assert.equal(pairText("Punggol", 335800, "Bishan", 560600, "S$"), "Bishan is 1.7× Punggol", "larger first");
  assert.equal(pairText("A", 20.5, "B", 18.4, "% of residents"), "A is 2.1 points above B");
  assert.equal(pairText("A", 10, "B", 12.5, "%"), "A is 2.5 points below B");
  assert.equal(pairText("A", 10, "B", null, "S$"), null);
});
test("biggestRise: largest first-to-last ratio (amounts) or rise in points (percentages), skipping gaps", () => {
  const ents = [
    { id: "a", v: [100, 150, 200] },     // 2×
    { id: "b", v: [null, 10, 40] },      // 4× from its first figure
    { id: "c", v: [50, 60, null] },      // 1.2× to its last figure
  ];
  const get = (e, k) => e.v[k];
  assert.equal(firstWith((k) => ents[1].v[k], 3), 1);
  assert.equal(lastWith((k) => ents[2].v[k], 3), 1);
  const r = biggestRise(ents, get, 3, "S$");
  assert.deepEqual([r.e.id, r.first, r.last], ["b", 1, 2]);
  const pct = biggestRise([{ id: "x", v: [10, 11] }, { id: "y", v: [1, 8] }], get, 2, "%");
  assert.equal(pct.e.id, "y", "7 points beats 1 point");
  assert.equal(biggestRise([{ id: "z", v: [null, 5] }], get, 2, "S$"), null, "one figure: no rise");
});
test("pokeOrder: the week's story first, then every other story once, in rotation", () => {
  const o = pokeOrder(STORIES[3]);
  assert.equal(o.length, STORIES.length);
  assert.equal(o[0].story, STORIES[3]);
  assert.equal(o[1].story, STORIES[4]);
  assert.equal(new Set(o.map((x) => x.story.slug)).size, STORIES.length);
});
test("approach: eases out toward the target, capped in speed, landing exactly", () => {
  let f = 0;
  const seen = [];
  for (let k = 0; k < 200 && f !== 40; k++) { f = approach(f, 40, 16, { vmax: 73 / MOTION.scrubFullMs }); seen.push(f); }
  assert.equal(f, 40, "lands on the target");
  const steps = seen.map((x, i) => x - (seen[i - 1] ?? 0));
  assert.ok(Math.max(...steps) <= (73 / MOTION.scrubFullMs) * 16 + 1e-9, "never faster than the cap");
  assert.ok(steps.at(-2) < steps[Math.floor(steps.length / 2)], "slows into place");
  assert.ok(seen.length * 16 < 1500, `settles in ${seen.length * 16} ms`);
  assert.equal(approach(5, 5.01, 16), 5.01, "snaps when close");
  assert.ok(approach(10, 0, 16) < 10, "works backwards");
});
test("explored: kept in the given store as story slugs only, in story order; forget clears it", () => {
  const mem = new Map(), store = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, String(v)), removeItem: (k) => mem.delete(k) };
  assert.deepEqual(explored(store), []);
  markExplored(STORIES[5].slug, store);
  markExplored(STORIES[1].slug, store);
  markExplored(STORIES[1].slug, store);
  markExplored("not-a-story", store);
  assert.deepEqual(explored(store), [STORIES[1].slug, STORIES[5].slug]);
  assert.deepEqual(JSON.parse(mem.get("sgraphs.explored")), [STORIES[1].slug, STORIES[5].slug]);
  forgetExplored(store);
  assert.deepEqual(explored(store), []);
  mem.set("sgraphs.explored", "{not json");
  assert.deepEqual(explored(store), [], "a broken value reads as empty");
  const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
  assert.deepEqual(markExplored(STORIES[0].slug, broken), [], "storage blocked: no error");
});
test("nextStory and threadHtml: the next unexplored story after the current one; counts and dots", () => {
  const all = STORIES.map((s) => s.slug);
  assert.equal(nextStory([], null), STORIES[0]);
  assert.equal(nextStory([all[0], all[1]], all[1]), STORIES[2]);
  assert.equal(nextStory([all[2]], all.at(-1)), STORIES[0], "wraps");
  assert.equal(nextStory(all, null), null);
  assert.equal(nextStory([], all[0], (s) => s.slug !== all[1]), STORIES[2], "skips stories the build lacks");
  const h = threadHtml([all[0], all[4]], all[4]);
  assert.match(h, new RegExp(`You've explored <b>2 of ${all.length}</b> stories`));
  assert.equal((h.match(/<i class="on/g) || []).length, 2);
  assert.match(h, /class="on cur"/);
  assert.match(h, new RegExp(`Next: ${STORIES[5].title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.match(h, /Kept on this device only/);
  assert.match(threadHtml([], null), new RegExp(`<b>${all.length} stories</b> to explore`));
  assert.doesNotMatch(threadHtml([], null), /Forget/, "nothing to forget");
  assert.match(threadHtml(all, null), new RegExp(`all ${all.length}</b> stories`));
});
test("deltaText / changeText (Compare two moments): A → B with a ratio from double, else a percentage; points for rates", async () => {
  const { deltaText, changeText } = await import("../src/delta.js");
  assert.equal(deltaText(335800, 405100, "S$"), "S$335,800 → S$405,100 (+21%)");
  assert.equal(deltaText(3360, 278800, "visitors"), "3,360 visitors → 278,800 visitors (83×)");
  assert.equal(deltaText(9.3, 15.0, "%", (v) => `${v.toFixed(1)}%`), "9.3% → 15.0% (+5.7 points)");
  assert.equal(deltaText(41.2, 26.7, "% of women", (v) => `${v}%`), "41.2% → 26.7% (−14.5 points)");
  assert.equal(deltaText(1000, 300, "S$"), "S$1,000 → S$300 (−70%)");
  assert.equal(deltaText(117800, 117300, "visitors", (v) => `${v / 1000}K`), "117.8K → 117.3K (−0.4%)", "a small fall is not 'no change'");
  assert.equal(deltaText(100, 100, ""), "100 → 100 (no change)");
  assert.equal(deltaText(null, 5, "S$"), null);
  assert.equal(deltaText(-2, 5, "S$bn"), "S$-2.0bn → S$5.0bn", "no ratio across zero");
  assert.equal(changeText(2), "2.0×");
  assert.equal(changeText(1.999), "+100%");
  assert.equal(changeText(0.004), "under 1% of A");
  const { markFraction } = await import("../src/compare.js");
  assert.equal(markFraction(0, 10), 0);
  assert.equal(markFraction(9, 10), 1);
  assert.equal(markFraction(1, 3, [1990, 2000, 2020]), 1 / 3, "time-spaced sliders place A by year");
});

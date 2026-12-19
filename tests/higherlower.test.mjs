import { test } from "node:test";
import assert from "node:assert/strict";
import { HOL_STORIES, holMeasure, distinct, makeRound, barWidths, score, raceRows } from "../src/higherlower.js";
import { STORIES } from "../src/stories.js";
import { storyFixtures } from "./fixtures/stories-json.mjs";

const F = Object.fromEntries(Object.entries(storyFixtures()).map(([k, v]) => [k, JSON.parse(v)]));
/** Deterministic rng for repeatable rounds. */
const seeded = (seed) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

test("every Higher-or-lower story exists and has a measure", () => {
  for (const slug of HOL_STORIES) {
    assert.ok(STORIES.find((s) => s.slug === slug), slug);
    assert.ok(holMeasure(F[slug]), slug);
  }
  assert.equal(holMeasure(F.ageing), null, "pyramids aren't entity stories");
});

test("distinct: 5% apart, or 1 point for rates; equal or missing values never make a round", () => {
  assert.equal(distinct(100, 104, "S$"), false);
  assert.equal(distinct(100, 105, "S$"), true);
  assert.equal(distinct(2.0, 2.9, "%"), false);
  assert.equal(distinct(2.0, 3.0, "%"), true);
  assert.equal(distinct(-1, 1, "%"), true);
  assert.equal(distinct(5, 5, ""), false);
  assert.equal(distinct(null, 5, ""), false);
});

test("makeRound: two different entities at one period, a fair gap, the right answer, and a link to that moment", () => {
  for (const slug of HOL_STORIES) {
    const d = F[slug], m = holMeasure(d);
    for (let seed = 1; seed <= 25; seed++) {
      const r = makeRound(slug, d, seeded(seed));
      assert.ok(r, `${slug} ${seed}`);
      assert.notEqual(r.a.id, r.b.id);
      assert.equal(r.period, d.periods[r.i]);
      const ea = d.entities.find((e) => e.id === r.a.id), eb = d.entities.find((e) => e.id === r.b.id);
      assert.equal(r.a.value, m.get(ea, r.i)); assert.equal(r.b.value, m.get(eb, r.i));
      assert.ok(distinct(r.a.value, r.b.value, m.unit));
      assert.equal(r.higher, r.a.value > r.b.value ? "a" : "b");
      assert.equal(r.question, `In ${r.period}, which was higher?`);
      const hi = r.higher === "a" ? r.a : r.b;
      assert.ok(r.compare.startsWith(hi.label), `${slug}: higher first: ${r.compare}`);
      assert.ok(r.link.startsWith(`#/story/${slug}?at=${encodeURIComponent(r.period)}&${d.kind === "barrace" ? "pin" : "hl"}=`), r.link);
    }
  }
});

test("makeRound prefers the latest quarter of the story", () => {
  const d = F["hdb-towns"], N = d.periods.length;
  const idx = Array.from({ length: 40 }, (_, k) => makeRound("hdb-towns", d, seeded(k + 1)).i);
  assert.ok(idx.filter((i) => i >= N - Math.round(N / 4)).length >= 36, idx.join(","));
});

test("barWidths: one scale from zero; the higher is full length", () => {
  assert.deepEqual(barWidths(50, 100), [50, 100]);
  assert.deepEqual(barWidths(-2, 4), [0, 100]);
  assert.deepEqual(barWidths(0, 0), [0, 0]);
});

test("score: streak counts right answers in a row; best keeps the record", () => {
  let s = { streak: 0, best: 0, played: 0 };
  s = score(s, true); s = score(s, true); s = score(s, false); s = score(s, true);
  assert.deepEqual(s, { streak: 1, best: 2, played: 4 });
  assert.deepEqual(score(undefined, true), { streak: 1, best: 1, played: 1 });
});

test("bar races: both answers are among the rows the race draws, so the story link shows them", () => {
  for (const slug of HOL_STORIES.filter((x) => F[x].kind === "barrace")) {
    const d = F[slug], m = holMeasure(d), n = raceRows(d);
    for (let seed = 1; seed <= 40; seed++) {
      const r = makeRound(slug, d, seeded(seed));
      const ranked = d.entities.filter((e) => m.get(e, r.i) != null).sort((x, y) => m.get(y, r.i) - m.get(x, r.i)).map((e) => e.id);
      for (const id of [r.a.id, r.b.id]) assert.ok(ranked.indexOf(id) < n, `${slug} seed ${seed}: ${id} is rank ${ranked.indexOf(id) + 1} of ${n} shown`);
    }
  }
});

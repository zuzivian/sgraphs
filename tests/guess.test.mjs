// Guess first: the series each story asks about, the result wording, the scale and the
// device-only "guessed" list. Pure; no DOM.
import { test } from "node:test";
import assert from "node:assert/strict";
import { guessSeries, guessResult, guessDomain, differenceUnit, guessed, markGuessed, forgetGuessed, guessMode, setGuessMode } from "../src/guess.js";
import { STORIES } from "../src/stories.js";
import { storyFixtures } from "./fixtures/stories-json.mjs";
import { threadHtml } from "../src/explored.js";

const FX = storyFixtures();
const memStore = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; };

test("guessSeries: every story has one headline series, ending on its latest real figure", () => {
  for (const s of STORIES) {
    const d = JSON.parse(FX[s.slug]);
    const g = guessSeries(s, d);
    assert.ok(g, `${s.slug} has a question`);
    assert.equal(g.periods.length, g.values.length);
    assert.ok(g.values.length >= 3);
    assert.ok(g.values.at(-1) != null && Number.isFinite(g.values.at(-1)), `${s.slug}: the answer is a number`);
    assert.ok(g.label.length > 5);
  }
});
test("guessSeries: picks the clearest series for each kind", () => {
  const by = (slug) => guessSeries(STORIES.find((s) => s.slug === slug), JSON.parse(FX[slug]));
  const coe = JSON.parse(FX.coe);
  assert.deepEqual(by("coe").values, coe.panels[0].series[0].values.slice(0, by("coe").values.length));
  assert.match(by("household-income").label, /: 5th$/);
  assert.match(by("visitors-recovery").label, /^All visitor arrivals/);
  const v = JSON.parse(FX["visitors-recovery"]);
  assert.equal(by("visitors-recovery").values.at(-1), v.total.values.filter((x) => x != null).at(-1));
  assert.match(by("hdb-towns").label, /\(middle town\)$/);
  // The middle town: the median across towns with a figure.
  const h = JSON.parse(FX["hdb-towns"]), i = h.periods.length - 1, xs = h.entities.map((e) => e.values[i]?.[0]).filter((x) => x != null).sort((a, b) => a - b);
  const med = xs.length % 2 ? xs[xs.length >> 1] : (xs[xs.length / 2 - 1] + xs[xs.length / 2]) / 2;
  assert.equal(by("hdb-towns").values.at(-1), med);
  assert.match(by("ageing").label, /aged 65 and over/);
  assert.equal(by("ageing").unit, "% of residents");
  assert.match(by("women-at-work").label, /^Women aged 30–34/);
  assert.match(by("climate").label, /averaged over the year$/);
  const c = JSON.parse(FX.climate);
  const full = c.panels[0].values.map((r) => (r.length === 12 && r.every((x) => x != null) ? r.reduce((a, b) => a + b, 0) / 12 : null));
  assert.equal(by("climate").values.at(-1), full.filter((x) => x != null).at(-1), "the latest complete year");
  assert.match(by("industries").label, /^Manufacturing: Value added/);
  assert.match(by("prices").label, /^Food: Consumer price index/, "an index, not a % change");
});
test("guessResult: percentage off for amounts, points or degrees for rates; spot on when close", () => {
  assert.deepEqual(guessResult(65503, 44182, "S$"), { off: (65503 - 44182) / 44182, verdict: "48% high", text: "It was S$44,182. You guessed S$65,503: 48% high." });
  assert.equal(guessResult(40000, 44182, "S$").verdict, "9.5% low");
  assert.equal(guessResult(44500, 44182, "S$").verdict, "within 2%, spot on");
  assert.equal(guessResult(19.6, 15.0, "% of residents").verdict, "4.6 points high");
  assert.equal(guessResult(0.1, 0.5, "°C").verdict, "0.4 °C low");
  assert.equal(guessResult(15.02, 15.0, "%").verdict, "spot on");
  assert.ok(differenceUnit("°C") && differenceUnit("% of GDP") && !differenceUnit("S$"));
});
test("guessDomain: from zero to twice the highest known value; shares stop at 100%; negatives get room both ways", () => {
  assert.deepEqual(guessDomain([10, 20, 30]), [0, 60]);
  assert.deepEqual(guessDomain([40, 60, 70], "%"), [0, 100]);
  assert.deepEqual(guessDomain([10, 20], "%"), [0, 40]);
  assert.deepEqual(guessDomain([-0.5, 0.5], "°C"), [-1.5, 1.5]);
});
test("guessed list and mode: device-only, story slugs only; Forget in the thread clears both lists", () => {
  const st = memStore();
  assert.deepEqual(guessed(st), []);
  markGuessed("coe", st); markGuessed("coe", st); markGuessed("nope", st); markGuessed("ageing", st);
  assert.deepEqual(guessed(st), STORIES.map((s) => s.slug).filter((x) => x === "coe" || x === "ageing"));
  forgetGuessed(st);
  assert.deepEqual(guessed(st), []);
  assert.equal(guessMode(st), false, "off by default");
  setGuessMode(true, st); assert.equal(guessMode(st), true);
  setGuessMode(false, st); assert.equal(guessMode(st), false);
  const blocked = { getItem: () => { throw new Error("x"); }, setItem: () => { throw new Error("x"); }, removeItem: () => { throw new Error("x"); } };
  assert.equal(guessMode(blocked), false);
  assert.deepEqual(markGuessed("coe", blocked), []);
  assert.match(threadHtml(["coe"], "coe", () => true, 2), /guessed <b>2<\/b>/);
  assert.doesNotMatch(threadHtml(["coe"], "coe", () => true, 0), /guessed/);
});

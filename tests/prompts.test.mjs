// Guided "Try" prompts: computed from each story's data, distinct, and pointing at real periods.
import { test } from "node:test";
import assert from "node:assert/strict";
import { storyPrompts } from "../src/prompts.js";
import { STORIES, momentsFor } from "../src/stories.js";
import { storyFixtures } from "./fixtures/stories-json.mjs";

const FX = storyFixtures();
const promptsFor = (slug) => { const s = STORIES.find((x) => x.slug === slug), d = JSON.parse(FX[slug]); return { d, list: storyPrompts(d, momentsFor(s, d)) }; };

test("storyPrompts: every story with Compare gets 1–4 distinct prompts ending at its latest period; the heatmap gets none", () => {
  for (const s of STORIES) {
    const { d, list } = promptsFor(s.slug);
    if ((d.kind || "bubble") === "heatmap") { assert.deepEqual(list, [], `${s.slug}: no Compare, no prompts`); continue; }
    assert.ok(list.length >= 1 && list.length <= 4, `${s.slug}: ${list.length} prompts`);
    assert.equal(new Set(list.map((p) => p.a)).size, list.length, `${s.slug}: each prompt starts somewhere different`);
    for (const p of list) {
      assert.equal(p.to, d.periods.length - 1, `${s.slug}: ${p.label} ends at the latest period`);
      assert.ok(p.a >= 0 && p.a < p.to, `${s.slug}: ${p.label} starts earlier`);
      assert.match(p.label, /^(Who changed most since .+\?|Compare .+ with (now|a year earlier|ten years earlier))$/);
    }
  }
});
test("'Who changed most' pins the entity with the largest rise between the two periods", () => {
  const { d, list } = promptsFor("hdb-towns");
  const p = list.find((x) => x.id === "most");
  assert.equal(p.label, `Who changed most since ${d.periods[p.a]}?`);
  const last = d.periods.length - 1, ratio = (e) => e.values[last][0] / e.values[p.a][0];
  const best = d.entities.filter((e) => e.values[p.a] && e.values[last]).sort((x, y) => ratio(y) - ratio(x))[0];
  assert.deepEqual(p.pin, [best.id]);
  // Percent-change views (CPI's default) don't ask it: a "change in a % change" isn't a clear question.
  assert.equal(promptsFor("prices").list.some((x) => x.id === "most"), false);
});
test("'a year earlier' / 'ten years earlier' by grain; moments are older than that and spaced apart", () => {
  const coe = promptsFor("coe");
  const y = coe.list.find((x) => x.id === "year");
  assert.equal(y.label, `Compare ${coe.d.periods.at(-1)} with a year earlier`);
  assert.equal(y.a, coe.d.periods.length - 13);
  const hdb = promptsFor("hdb-towns").list.find((x) => x.id === "year");
  assert.equal(hdb.a, promptsFor("hdb-towns").d.periods.length - 5, "quarterly: four back");
  const age = promptsFor("ageing");
  assert.equal(age.list.find((x) => x.id === "year").label, `Compare ${age.d.periods.at(-1)} with ten years earlier`);
  for (const s of STORIES) {
    const { list } = promptsFor(s.slug);
    const as = list.map((p) => p.a).sort((a, b) => a - b);
    for (let i = 1; i < as.length; i++) assert.ok(as[i] - as[i - 1] >= 1, s.slug);
  }
  assert.deepEqual(storyPrompts({ periods: ["2020", "2021"] }), [], "too short to compare");
});

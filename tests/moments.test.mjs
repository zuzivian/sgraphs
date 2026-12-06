import { test } from "node:test";
import assert from "node:assert/strict";
import { STORIES, momentsFor, spotlightFor } from "../src/stories.js";
import { storyFixtures } from "./fixtures/stories-json.mjs";

const DATA = Object.fromEntries(Object.entries(storyFixtures()).map(([k, v]) => [k, JSON.parse(v)]));
// Causal wording the walk-through must not add (the stories' own caveats handle causation).
const CAUSAL = /\b(because|caus(e|ed|es|ing)|due to|led to|leads? to|driven by|thanks to|as a result|result(ed|s)? (in|from)|so that|therefore|triggered|boosted|hurt)\b/i;

test("every story has a walk-through: 2 to 5 moments, in time order, one per period, on real periods", () => {
  for (const s of STORIES) {
    const d = DATA[s.slug], m = momentsFor(s, d);
    assert.ok(m.length >= 2 && m.length <= 5, `${s.slug}: ${m.length} moments`);
    for (let k = 0; k < m.length; k++) {
      assert.equal(d.periods[m[k].index], m[k].at, `${s.slug}: index matches at`);
      if (k) assert.ok(m[k].index > m[k - 1].index, `${s.slug}: strictly increasing`);
      assert.ok(m[k].text.length > 10 && !/undefined|NaN|null|\[object/.test(m[k].text), `${s.slug}: ${m[k].text}`);
    }
  }
});

test("moments are computed facts in neutral wording: no causal claims, numbers come from the data", () => {
  for (const s of STORIES) for (const x of momentsFor(s, DATA[s.slug])) assert.doesNotMatch(x.text, CAUSAL, `${s.slug}: ${x.text}`);
  // Spot-check that the numbers are the data's.
  const hdb = momentsFor(STORIES[0], DATA["hdb-towns"]), f = DATA["hdb-towns"].facts;
  assert.match(hdb[0].text, new RegExp(`S\\$${f.medianPrice[0].toLocaleString("en-US")}`));
  const v = momentsFor(STORIES.find((s) => s.slug === "visitors-recovery"), DATA["visitors-recovery"]);
  const vf = DATA["visitors-recovery"].facts;
  assert.equal(v.find((x) => x.text.includes("first of the")).at, vf.firstBack[0].at);
  assert.match(v.at(-1).text, new RegExp(`${Math.round(vf.latest.pctOf2019)}%`));
});

test("the spotlight is always one of the moments, flagged, without repeating its own period", () => {
  for (const s of STORIES) {
    const d = DATA[s.slug], sp = spotlightFor(s, d), m = momentsFor(s, d);
    if (!sp) continue;
    const hit = m.find((x) => x.index === sp.index);
    assert.ok(hit?.spotlight, `${s.slug}: spotlight ${sp.at} present`);
    assert.ok(!hit.text.startsWith(`${sp.at}: `), `${s.slug}: period prefix dropped`);
  }
});

test("momentsFor: unknown periods dropped, same-period texts joined, fewer than two means none", () => {
  const d = { periods: ["2001", "2002", "2003"], facts: {} };
  const story = (moments, spotlight) => ({ moments: () => moments, spotlight: spotlight && (() => spotlight) });
  assert.deepEqual(momentsFor(story([{ at: "1999", text: "Gone." }, { at: "2002", text: "Kept." }]), d), []);
  const m = momentsFor(story([{ at: "2003", text: "Last." }, { at: "2001", text: "First." }, { at: 2001, text: "Also first." }], { at: "2003", hook: "2003: the peak." }), d);
  assert.deepEqual(m.map((x) => [x.at, x.text, Boolean(x.spotlight)]), [["2001", "First. Also first.", false], ["2003", "The peak. Last.", true]]);
  assert.deepEqual(momentsFor({ moments: () => { throw new Error("bad facts"); } }, d), []);
  assert.deepEqual(momentsFor(story([{ at: "2001", text: "x" }, { at: "2002", text: "y" }]), null), []);
});

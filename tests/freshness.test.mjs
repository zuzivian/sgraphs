// Data freshness: period arithmetic, the stale rule, the story-page line, and (after a build)
// a check that fails when any story's latest period is older than its source datasets'.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { parsePeriod, periodEnd, nextPeriodEnd, storyFreshness, latestPeriod, asOfText, staleStories, freshnessFor } from "../src/freshness.js";
import { storyFixtures } from "./fixtures/stories-json.mjs";

test("periodEnd / nextPeriodEnd: years, quarters and months (leap years included)", () => {
  assert.deepEqual(parsePeriod("2026 Q2"), { y: 2026, grain: "quarter", n: 2 });
  assert.equal(periodEnd("2025"), "2025-12-31");
  assert.equal(periodEnd("2026 Q2"), "2026-06-30");
  assert.equal(periodEnd("Feb 2024"), "2024-02-29");
  assert.equal(periodEnd("2026-10"), "2026-10-31");
  assert.equal(nextPeriodEnd("2025"), "2026-12-31");
  assert.equal(nextPeriodEnd("2026 Q4"), "2027-03-31");
  assert.equal(nextPeriodEnd("Dec 2026"), "2027-01-31");
  assert.equal(nextPeriodEnd("Jan 2028"), "2028-02-29");
  assert.equal(periodEnd("week 3"), null);
});
test("storyFreshness: stale only when every source covers the whole next period; the slowest source sets the limit", () => {
  const src = (coverageEnd) => ({ id: "d_x", name: "X", coverageEnd });
  assert.equal(storyFreshness("Oct 2026", [src("2026-10-31")]).status, "ok");
  assert.equal(storyFreshness("Oct 2026", [src("2026-11-15")]).status, "ok", "a partial newer month is not stale");
  assert.equal(storyFreshness("Oct 2026", [src("2026-11-30")]).status, "stale");
  assert.equal(storyFreshness("2026 Q2", [src("2026-12-31"), src("2026-06-30")]).status, "ok", "limited by the slower source");
  const f = storyFreshness("2025", [src("2026-12-31T00:00:00+08:00"), { id: "frozen", name: "Frozen file" }]);
  assert.equal(f.status, "stale");
  assert.equal(f.limit, "2026-12-31");
  assert.equal(storyFreshness("2025", [{ id: "d_y" }]).status, "unknown", "no coverage date: unknown, never stale");
  assert.equal(storyFreshness(null, [src("2026-01-01")]).status, "unknown");
});
test("staleStories: lists stale rows only (the check below fails on any)", () => {
  const report = { stories: [{ slug: "coe", after: "Oct 2026", limit: "2026-12-31", status: "stale" }, { slug: "ageing", after: "2025", limit: "2025-12-31", status: "ok" }, { slug: "climate", after: null, limit: null, status: "missing" }] };
  assert.deepEqual(staleStories(report), ["coe: story ends Oct 2026, its sources cover to 2026-12-31"]);
  assert.deepEqual(staleStories({ stories: [] }), []);
});
test("asOfText: the story's latest period and its source", () => {
  const d = JSON.parse(storyFixtures().coe);
  assert.equal(asOfText(d, [{ name: "COE Bidding Results" }]), `Data as of ${d.periods.at(-1)} · COE Bidding Results`);
  assert.equal(asOfText(d, [{ name: "A" }, { name: "B" }, { name: "C" }]), `Data as of ${d.periods.at(-1)} · A and 2 more`);
  assert.equal(asOfText({ ...d, asOf: { period: "Sep 2026" } }, []), "Data as of Sep 2026");
  assert.equal(asOfText({ periods: [] }), "");
  for (const [slug, body] of Object.entries(storyFixtures())) assert.ok(latestPeriod(JSON.parse(body)), `${slug} has a latest period`);
});
test("freshnessFor (the build step): sources from stories.js and the story, looked up in the catalogue; a newer dataset flags the story", async () => {
  const { STORIES } = await import("../src/stories.js");
  const fx = storyFixtures();
  for (const s of STORIES) {
    const d = JSON.parse(fx[s.slug]);
    const ids = [...new Set([...s.sources, ...(d.sources || [])].map((x) => x.id))];
    // A catalogue whose datasets end exactly at the story's latest period: fresh.
    const same = new Map(ids.map((id) => [id, { id, name: `Dataset ${id}`, coverageEnd: periodEnd(latestPeriod(d)), updated: "2026-12-01" }]));
    const ok = freshnessFor(s.slug, d, s.sources, same);
    assert.equal(ok.row.status, ids.length ? "ok" : "unknown", `${s.slug}: fresh when the data ends where the story does`);
    assert.equal(ok.asOf.period, latestPeriod(d));
    if (!ids.length) continue;
    // The same catalogue a whole period later: stale, and the check below would fail.
    const later = new Map(ids.map((id) => [id, { id, coverageEnd: nextPeriodEnd(latestPeriod(d)) }]));
    const st = freshnessFor(s.slug, d, s.sources, later);
    assert.equal(st.row.status, "stale", `${s.slug}: stale when every source has a newer period`);
    assert.deepEqual(staleStories({ stories: [st.row] }).length, 1);
  }
});
// After `npm run build`: every story must be as new as its sources allow.
const REPORT = new URL("../dist/freshness.json", import.meta.url);
test("built stories are as new as their source datasets (dist/freshness.json; skipped without a build)", { skip: !existsSync(REPORT) && "no dist/freshness.json: run `npm run build` first" }, () => {
  const report = JSON.parse(readFileSync(REPORT, "utf8"));
  assert.deepEqual(staleStories(report), [], "stories older than their datasets");
  // Each built story records the period it is as of, and it is the story's own latest period.
  const dir = new URL("../dist/stories/", import.meta.url);
  for (const f of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith(".json")) : []) {
    const d = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
    assert.equal(d.asOf?.period, latestPeriod(d), `${f}: asOf matches its latest period`);
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILD_HOSTS, classify, blockers, expectedFiles, verifyDist } from "../scripts/buildcheck.mjs";
import { STORIES } from "../src/stories.js";

test("the build's hosts: both data.gov.sg APIs are required, caches are optional", () => {
  const req = BUILD_HOSTS.filter((h) => h.required).map((h) => h.host).sort();
  assert.deepEqual(req, ["api-production.data.gov.sg", "data.gov.sg"]);
  assert.ok(BUILD_HOSTS.some((h) => h.host === "sggraphs.natwong.dev" && !h.required));
  assert.ok(BUILD_HOSTS.some((h) => h.host === "api-open.data.gov.sg" && !h.required));
});

test("classify: any answer from the host is reachable; proxy refusals, DNS and timeouts are not", () => {
  assert.equal(classify({ status: 404 }).ok, true);
  assert.equal(classify({ status: 200 }).ok, true);
  assert.deepEqual(classify({ proxyStatus: 403 }), { ok: false, why: "blocked by the network proxy (HTTP 403)" });
  assert.equal(classify({ error: "ENOTFOUND" }).why, "DNS lookup failed");
  assert.equal(classify({ error: "timeout" }).why, "timed out");
  assert.equal(classify({ error: "ECONNRESET" }).ok, false);
  assert.equal(classify({}).ok, false);
});

test("blockers: only required hosts that are down stop the build", () => {
  const r = [{ host: "a", required: true, ok: true }, { host: "b", required: true, ok: false }, { host: "c", required: false, ok: false }];
  assert.deepEqual(blockers(r).map((x) => x.host), ["b"]);
});

test("expectedFiles: offline is the copy plus teaser share pages; a full build adds data and every story", () => {
  const off = expectedFiles({ offline: true });
  assert.ok(off.includes("index.html") && off.includes("src/app.js"));
  assert.equal(off.filter((f) => f.startsWith("s/")).length, STORIES.length);
  assert.ok(!off.some((f) => f.startsWith("stories/")));
  const full = expectedFiles();
  for (const f of ["catalog.json", "featured.json", "sparks.json", "freshness.json"]) assert.ok(full.includes(f), f);
  assert.equal(full.filter((f) => f.startsWith("stories/")).length, STORIES.length);
});

test("verifyDist names exactly what's missing", () => {
  const want = expectedFiles();
  assert.deepEqual(verifyDist(want), { missing: [], present: want.length, expected: want.length });
  const v = verifyDist(want.filter((f) => f !== "stories/coe.json" && f !== "sparks.json"));
  assert.deepEqual(v.missing.sort(), ["sparks.json", "stories/coe.json"]);
  assert.equal(v.present, want.length - 2);
});

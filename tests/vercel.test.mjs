import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { UPSTREAM, PROXY } from "../src/config.js";

const raw = readFileSync(new URL("../vercel.json", import.meta.url), "utf8");
const v = JSON.parse(raw);

test("vercel.json: the same-origin rewrites match the app's proxy paths and upstreams", () => {
  const map = Object.fromEntries(v.rewrites.map((r) => [r.source, r.destination]));
  assert.equal(map[`${PROXY.catalogBase}/:path*`], `${UPSTREAM.catalogBase}/:path*`);
  assert.equal(map[`${PROXY.datastoreBase}/:path*`], `${UPSTREAM.datastoreBase}/:path*`);
  assert.equal(v.rewrites.length, 2);
});

test("vercel.json: git builds stay on, output is dist/, the build is capped, tests run first", () => {
  assert.equal(v.outputDirectory, "dist");
  assert.equal(v.framework, null);
  assert.equal(v.installCommand, "");
  assert.notEqual(v.git?.deploymentEnabled, false);
  assert.match(v.buildCommand, /^npm test && /);
  assert.match(v.buildCommand, /SNAPSHOT_MAX_MINUTES=15/);
  assert.match(v.buildCommand, /BUILD_MAX_MINUTES=\d+/);
  assert.ok(Number(v.buildCommand.match(/BUILD_MAX_MINUTES=(\d+)/)[1]) < 45, "under Vercel's 45-minute build limit");
  assert.match(v.buildCommand, /npm run build$/);
});

test("vercel.json: the security headers the old deploy sent", () => {
  const h = Object.fromEntries(v.headers.find((x) => x.source === "/(.*)").headers.map((x) => [x.key, x.value]));
  assert.deepEqual(h, {
    "Cache-Control": "public, max-age=0, must-revalidate",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Strict-Transport-Security": "max-age=31536000",
  });
});

test("vercel.json and DEPLOY.md hold no tokens, project/org ids or env values", () => {
  const deploy = readFileSync(new URL("../DEPLOY.md", import.meta.url), "utf8");
  for (const text of [raw, deploy]) {
    assert.doesNotMatch(text, /\b(prj|team)_[A-Za-z0-9]{8,}/);
    assert.doesNotMatch(text, /projectId|orgId|VERCEL_TOKEN|Bearer /i);
  }
  assert.deepEqual(Object.keys(v).sort(), ["$schema", "buildCommand", "framework", "headers", "installCommand", "outputDirectory", "rewrites"]);
});

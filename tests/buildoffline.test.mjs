// The build never fails over data.gov.sg. Here every data.gov.sg request is refused (a local
// HTTPS proxy answers 403 to each tunnel, as a blocked network does), and a local "previous site"
// serves last deploy's files. The build must exit 0 with a working dist/: the previous catalogue,
// sparklines and stories carried over, and the rest left for the browser to load.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { storyFixtures } from "./fixtures/stories-json.mjs";
import { STORIES } from "../src/stories.js";
import { verifyDist } from "../scripts/buildcheck.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const stories = Object.fromEntries(Object.entries(storyFixtures()).map(([k, v]) => [k, JSON.parse(v)]));
const carriedSlug = STORIES[0].slug;
const prevCatalog = { fetchedAt: "2026-12-01T00:00:00Z", complete: true, pages: 1, pagesFetched: 1, datasets: [{ id: "d_prev_1", name: "Previous dataset", agency: "Test", format: "CSV", frequency: "Monthly", updated: "2026-11-30" }] };
const prevFiles = {
  "catalog.json": prevCatalog,
  "sparks.json": { builtAt: "2026-12-01T00:00:00Z", n: 300, sparks: { d_prev_1: { points: [1, 2, 3], updated: "2026-10-31" } }, skips: {} },
  [`stories/${carriedSlug}.json`]: { ...stories[carriedSlug], builtAt: "2026-12-01T00:00:00Z" },
};

function startServer() {
  const seen = { tunnels: 0, prev: [] };
  const srv = createServer((req, res) => {
    const path = req.url.replace(/^\/prev\//, "");
    seen.prev.push(path);
    if (req.url.startsWith("/prev/") && prevFiles[path]) { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(prevFiles[path])); }
    else { res.statusCode = 404; res.end("{}"); }
  });
  srv.on("connect", (req, socket) => { seen.tunnels++; socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); });
  return new Promise((r) => srv.listen(0, "127.0.0.1", () => r({ srv, seen, port: srv.address().port })));
}

function build(env) {
  return new Promise((resolve) => {
    let log = "";
    const child = spawn(process.execPath, ["scripts/build.mjs"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
    child.stdout.on("data", (b) => (log += b));
    child.stderr.on("data", (b) => (log += b));
    child.on("close", (code) => resolve({ code, log }));
  });
}

function filesIn(dir) {
  const out = [];
  const walk = (d, pre) => { for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(join(d, e.name), `${pre}${e.name}/`) : out.push(pre + e.name); };
  walk(dir, "");
  return out;
}

const baseEnv = (port, outDir) => {
  const env = { ...process.env };
  for (const k of Object.keys(env)) if (/^(https?|no|all)_proxy$/i.test(k) || /^SKIP_/.test(k)) delete env[k];
  return {
    ...env,
    HTTPS_PROXY: `http://127.0.0.1:${port}`, https_proxy: `http://127.0.0.1:${port}`, NODE_USE_ENV_PROXY: "1",
    NO_PROXY: "127.0.0.1,localhost", no_proxy: "127.0.0.1,localhost", NODE_NO_WARNINGS: "1",
    NET_INTERVAL_MS: "0", NET_RETRY_WAIT_MS: "0", BUILD_OUT_DIR: outDir,
  };
};

test("data.gov.sg unreachable: the build exits 0, carries the previous site's files over, and dist/ is complete", { timeout: 120000 }, async () => {
  const { srv, seen, port } = await startServer();
  const outDir = mkdtempSync(join(tmpdir(), "sgraphs-offline-"));
  try {
    const { code, log } = await build({ ...baseEnv(port, outDir), PREVIOUS_SITE_URL: `http://127.0.0.1:${port}/prev/` });
    assert.equal(code, 0, log.slice(-3000));
    assert.ok(seen.tunnels > 0, "data.gov.sg requests went to the (refusing) proxy");
    assert.match(log, /CARRIED catalog\.json/);
    assert.match(log, new RegExp(`CARRIED ${carriedSlug}:`));
    assert.match(log, /build: DEGRADED, carried over from/);
    assert.match(log, /data\.gov\.sg was unreachable/);
    assert.deepEqual(JSON.parse(readFileSync(join(outDir, "catalog.json"), "utf8")), prevCatalog);
    // The dataset changed since last deploy, so its sparkline was re-fetched; that failed, so the old one stays.
    assert.match(log, /kept-old-on-failure=1/);
    assert.deepEqual(JSON.parse(readFileSync(join(outDir, "sparks.json"), "utf8")).sparks, prevFiles["sparks.json"].sparks);
    const story = JSON.parse(readFileSync(join(outDir, `stories/${carriedSlug}.json`), "utf8"));
    assert.deepEqual(story.periods, stories[carriedSlug].periods);
    // Stories with nothing to carry are left out (their page says so); every card loads lazily.
    const featured = JSON.parse(readFileSync(join(outDir, "featured.json"), "utf8"));
    assert.deepEqual(featured.cards, {});
    const fr = JSON.parse(readFileSync(join(outDir, "freshness.json"), "utf8"));
    assert.equal(fr.stories.find((r) => r.slug === carriedSlug).status, "carried");
    assert.ok(fr.stories.filter((r) => r.slug !== carriedSlug).every((r) => r.status === "missing"));
    // The site itself is all there.
    const v = verifyDist(filesIn(outDir), { offline: true });
    assert.deepEqual(v.missing, []);
    assert.ok(existsSync(join(outDir, `s/${carriedSlug}.html`)));
  } finally { srv.close(); rmSync(outDir, { recursive: true, force: true }); }
});

test("data.gov.sg and the previous site both unreachable: still exit 0 with a site that loads data in the browser", { timeout: 120000 }, async () => {
  const { srv, port } = await startServer();
  const outDir = mkdtempSync(join(tmpdir(), "sgraphs-offline-"));
  try {
    const { code, log } = await build({ ...baseEnv(port, outDir), PREVIOUS_SITE_URL: "none" });
    assert.equal(code, 0, log.slice(-3000));
    assert.match(log, /catalogue snapshot skipped/);
    assert.match(log, /build: no files carried over; data\.gov\.sg was unreachable/);
    assert.ok(!existsSync(join(outDir, "catalog.json")), "no partial catalogue to write; the browser loads pages live");
    assert.deepEqual(verifyDist(filesIn(outDir), { offline: true }).missing, []);
    assert.ok(existsSync(join(outDir, "featured.json")));
  } finally { srv.close(); rmSync(outDir, { recursive: true, force: true }); }
});

test("BUILD_MAX_MINUTES: once the budget is spent, requests fail at once instead of waiting", async () => {
  const code = `import("./scripts/net.mjs").then(async (m) => { await new Promise((r) => setTimeout(r, 30)); const t = Date.now(); try { await m.get("https://data.gov.sg/x"); console.log("NO THROW"); } catch (e) { console.log(e.message, Date.now() - t, m.requests, m.netState().budgetSpent); } })`;
  const out = await new Promise((resolve) => {
    let s = "";
    const c = spawn(process.execPath, ["-e", code], { cwd: root, env: { ...process.env, BUILD_MAX_MINUTES: "0.0001" } });
    c.stdout.on("data", (b) => (s += b));
    c.on("close", () => resolve(s.trim()));
  });
  const m = out.match(/^build time budget \(BUILD_MAX_MINUTES\) spent; skipped (\d+) 0 true$/);
  assert.ok(m, out);
  assert.ok(Number(m[1]) < 50, "no network wait");
});

// `npm run build:local`: build dist/ the way the deploy did, from any machine.
//   1. checks Node (>= 20; the deploy used 22) and that the data hosts answer; stops early, naming any blocked host
//   2. runs `npm test` (the deploy did; skip with --no-test), then scripts/build.mjs with the deploy's settings (your env vars pass through)
//   3. checks dist/ holds every file a deploy needs, and keeps the full log in build.log
// `npm run build:local -- --offline` does the copy-only build (SKIP_SNAPSHOT=1) and checks that.
// Behind an HTTPS proxy (HTTPS_PROXY set) Node's fetch is told to use it.
import { spawn } from "node:child_process";
import { request } from "node:http";
import { readdirSync, createWriteStream } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative } from "node:path";
import { BUILD_HOSTS, classify, blockers, verifyDist } from "./buildcheck.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const offline = process.argv.includes("--offline") || Boolean(process.env.SKIP_SNAPSHOT);
const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || "";

const major = Number(process.versions.node.split(".")[0]);
if (major < 20) { console.error(`build:local needs Node 20 or later (this is ${process.versions.node})`); process.exit(1); }

/** One reachability probe. Through a proxy, ask for the tunnel ourselves so a refusal is visible. */
function probe(host) {
  if (proxy) {
    return new Promise((resolve) => {
      const p = new URL(proxy);
      const req = request({ host: p.hostname, port: p.port || 80, method: "CONNECT", path: `${host}:443`, timeout: 15000 });
      req.on("connect", (res, socket) => { socket.destroy(); resolve(res.statusCode === 200 ? { status: 200 } : { proxyStatus: res.statusCode }); });
      req.on("timeout", () => { req.destroy(); resolve({ error: "timeout" }); });
      req.on("error", (e) => resolve({ error: e.code || e.message }));
      req.end();
    });
  }
  return fetch(`https://${host}/`, { method: "HEAD", signal: AbortSignal.timeout(15000) })
    .then((r) => ({ status: r.status }), (e) => ({ error: e.cause?.code || e.message }));
}

function listFiles(dir) {
  const out = [];
  const walk = (d) => { for (const e of readdirSync(d, { withFileTypes: true })) e.isDirectory() ? walk(join(d, e.name)) : out.push(relative(dir, join(d, e.name)).split("\\").join("/")); };
  try { walk(dir); } catch { /* no dist/ */ }
  return out;
}

if (!offline) {
  console.log(`preflight (Node ${process.versions.node}${proxy ? ", via HTTPS proxy" : ""}):`);
  const results = [];
  for (const h of BUILD_HOSTS) {
    const v = classify(await probe(h.host));
    results.push({ ...h, ...v });
    console.log(`  ${v.ok ? "OK     " : h.required ? "BLOCKED" : "WARN   "} ${h.host}: ${v.why}${v.ok ? "" : ` (needed for ${h.use})`}`);
  }
  const stop = blockers(results);
  if (stop.length) {
    console.error(`\nbuild:local stopped: ${stop.map((r) => r.host).join(", ")} ${stop.length === 1 ? "is" : "are"} unreachable from here, so the data steps can't run.`);
    console.error("Allow those hosts (or run where they're reachable), or use `npm run build:local -- --offline` for a copy-only build.");
    process.exit(2);
  }
}

if (!process.argv.includes("--no-test")) {
  console.log("npm test (as the deploy did; --no-test skips it):");
  const t = await new Promise((resolve) => spawn(process.platform === "win32" ? "npm.cmd" : "npm", ["test", "--silent"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] }).on("close", resolve));
  if (t !== 0) { console.error(`build:local stopped: npm test failed (exit ${t}); run it to see why`); process.exit(4); }
  console.log("  unit tests passed");
}

const env = { ...process.env, ...(offline ? { SKIP_SNAPSHOT: "1" } : {}), ...(proxy && !offline ? { NODE_USE_ENV_PROXY: "1" } : {}) };
const log = createWriteStream(join(root, "build.log"));
const t0 = Date.now();
const code = await new Promise((resolve) => {
  const child = spawn(process.execPath, [join(root, "scripts/build.mjs")], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.on("data", (b) => { process.stdout.write(b); log.write(b); });
  child.stderr.on("data", (b) => { process.stderr.write(b); log.write(b); });
  child.on("close", resolve);
});
log.end();

const v = verifyDist(listFiles(join(root, "dist")), { offline });
console.log(`\nbuild:local: build.mjs exited ${code} after ${Math.round((Date.now() - t0) / 1000)} s; dist/ has ${v.present}/${v.expected} expected files${offline ? " (offline build)" : ""}; log in build.log`);
if (v.missing.length) console.error(`missing from dist/: ${v.missing.join(", ")}`);
process.exit(code || (v.missing.length ? 3 : 0));

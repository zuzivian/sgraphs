// Load-time harness: serves a directory, stubs every data.gov.sg call with realistic latency
// (300–800 ms, seeded) and reports time-to-first-chart. Not part of `npm test`.
//   node tests/perf/measure.mjs <siteDir> [label]
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { readFileSync, existsSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";

const root = resolve(process.argv[2] || ".");
const label = process.argv[3] || root;
const FX = new URL("../fixtures/", import.meta.url);
const fx = (f) => JSON.parse(readFileSync(new URL(f, FX)));
let pw; try { pw = await import("playwright"); } catch { pw = createRequire(execSync("npm root -g").toString().trim() + "/")("playwright"); }

// ---- realistic stub data ----
let seed = 42; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const latency = () => 300 + Math.round(rnd() * 500);
const { FEATURED } = await import("../../src/featured.js");
const catalog = [];
for (let i = 0; i < 5602; i++) catalog.push({ id: `d_${String(i).padStart(32, "0")}`, name: `Synthetic dataset ${i} about ${["housing", "rainfall", "transport", "births", "trade"][i % 5]}`, agency: ["HDB", "NEA", "LTA", "SingStat", "MOM"][i % 5], format: "CSV", updated: "2026-11-01" });
FEATURED.forEach((f, i) => { catalog[i] = { ...catalog[i], id: f.id, name: f.title }; });
catalog.push({ id: "d_big", name: "Big transactions table", agency: "HDB", format: "CSV", updated: "2026-11-01" });
catalog.push({ id: "d_small", name: "Small table", agency: "LTA", format: "CSV", updated: "2026-11-01" });
const CYCLE = ["rows-d_fx_cpi_wide.json", "rows-d_fx_resale_monthly.json", "rows-d_fx_bus_stops.json"];
const rowsFor = (id) => { const i = FEATURED.findIndex((f) => f.id === id); return i >= 0 ? fx(CYCLE[i % 3]) : null; };
// 246,305-row table, served page by page (newest first if sorted)
const BIG_TOTAL = 246305;
function bigPage(offset, limit) {
  const records = [];
  for (let k = 0; k < limit && offset + k < BIG_TOTAL; k++) {
    const n = BIG_TOTAL - offset - k, m = Math.floor(n / 2500);
    records.push({ _id: n, month: `${2017 + Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}`, flat_type: ["3 ROOM", "4 ROOM", "5 ROOM"][n % 3], resale_price: String(400000 + (n % 997) * 300) });
  }
  return { success: true, result: { fields: [{ id: "_id" }, { id: "month" }, { id: "flat_type" }, { id: "resale_price" }], records, total: BIG_TOTAL } };
}

// ---- static server ----
const types = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml" };
const server = createServer(async (req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html";
  if (p === "/catalog.json") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ complete: true, pages: 561, pagesFetched: 561, datasets: catalog })); }
  try { const b = await readFile(join(root, p)); res.writeHead(200, { "Content-Type": types[extname(p)] || "application/octet-stream" }); res.end(b); }
  catch { res.writeHead(404); res.end(); }
}).listen(4888);

const browser = await pw.chromium.launch();
async function run(path, waitFor, { extra } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  let calls = 0;
  const reply = (r, body, status = 200) => setTimeout(() => r.fulfill({ status, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) }).catch(() => {}), latency());
  await p.route("https://api-production.data.gov.sg/**", (r) => { calls++; const u = new URL(r.request().url());
    if (u.pathname.endsWith("/metadata")) { const id = u.pathname.split("/").at(-2); const c = catalog.find((d) => d.id === id); return reply(r, { code: 0, data: { datasetId: id, name: c?.name || id, managedBy: c?.agency, format: "CSV", datasetSize: 1234567 } }); }
    reply(r, { code: 0, data: { pages: 1, datasets: [] } }); });
  await p.route("https://data.gov.sg/api/action/**", (r) => { calls++; const u = new URL(r.request().url()); const id = u.searchParams.get("resource_id");
    if (id === "d_big") return reply(r, bigPage(+u.searchParams.get("offset") || 0, +u.searchParams.get("limit") || 100));
    if (id === "d_small") return reply(r, fx("rows-d_fx_bus_stops.json"));
    const d = rowsFor(id); d ? reply(r, d) : reply(r, { success: false }, 404); });
  const t0 = Date.now();
  await p.goto(`http://localhost:4888/${path}`);
  const marks = {};
  for (const [name, fn] of Object.entries(waitFor)) { await p.waitForFunction(fn, null, { timeout: 120000, polling: 50 }); marks[name] = Date.now() - t0; }
  marks.apiCalls = calls;
  await ctx.close();
  return marks;
}
const results = {
  home: await run("#/", {
    firstCard: () => document.querySelector(".mini[data-state=ready]"),
    visibleCards: () => [...document.querySelectorAll(".mini")].filter((m) => m.getBoundingClientRect().top < innerHeight).every((m) => m.dataset.state === "ready") && document.querySelector(".mini[data-state=ready]"),
  }),
  featuredDataset: await run(`#/d/${FEATURED[1].id}`, { firstChart: () => document.querySelector("svg.chart path, svg.chart g.bar"), metadata: () => document.querySelector("#prov")?.textContent.includes("Size") }),
  smallDataset: await run("#/d/d_small", { firstChart: () => document.querySelector("svg.chart g.bar"), metadata: () => document.querySelector("#prov")?.textContent.includes("Size") }),
  bigDataset: await run("#/d/d_big", { firstChart: () => document.querySelector("svg.chart path"), allRows: () => !document.querySelector("#chart-state:not([hidden])") && /10,000/.test(document.querySelector("#note")?.textContent || "") }),
};
console.log(JSON.stringify({ label, results }, null, 1));
await browser.close(); server.close();

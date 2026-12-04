// Playwright smoke test. Serves the repo, replays recorded-shape fixtures for every
// data.gov.sg call (no live network), and checks that a dataset renders a chart.
// Set SCREENSHOTS=<dir> to also save 390px and 1280px screenshots.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { execSync, spawn } from "node:child_process";

async function loadPlaywright() {
  try { return await import("playwright"); } catch {
    const g = execSync("npm root -g").toString().trim();
    return createRequire(g + "/")("playwright");
  }
}
const fx = (f) => readFileSync(new URL(`./fixtures/${f}`, import.meta.url), "utf8");
const { FEATURED } = await import("../src/featured.js");
// Featured ids are real; in tests their rows come from synthetic fixtures. One is made to fail
// so we can check that broken cards are hidden.
const FAILING = FEATURED[3].id;
const CYCLE = ["rows-d_fx_cpi_wide.json", "rows-d_fx_resale_monthly.json", "rows-d_fx_bus_stops.json"];
const featuredFixture = (id) => { const i = FEATURED.findIndex((f) => f.id === id); return i < 0 || id === FAILING ? null : CYCLE[i % CYCLE.length]; };
const PORT = 4791;
const BASE = `http://localhost:${PORT}/`;
let server, browser, chromium;
let rowCalls = [];

before(async () => {
  ({ chromium } = await loadPlaywright());
  server = spawn(process.execPath, ["scripts/serve.mjs", ".", String(PORT)], { stdio: "pipe" });
  await new Promise((r) => server.stdout.once("data", r));
  browser = await chromium.launch();
});
after(async () => { await browser?.close(); server?.kill(); });

async function page(width = 1280, { failRows = false } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 844 : 900 }, deviceScaleFactor: process.env.SCREENSHOTS ? 2 : 1 });
  const p = await ctx.newPage();
  rowCalls = [];
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
  await p.route("**/featured.json", (r) => r.fulfill({ status: 404, body: "" }));
  await p.route("https://api-production.data.gov.sg/**", (r) => {
    const n = new URL(r.request().url()).searchParams.get("page") || "1";
    r.fulfill({ contentType: "application/json", body: fx(`catalog-page-${n}.json`), headers: { "access-control-allow-origin": "*" } });
  });
  await p.route("https://data.gov.sg/api/action/**", (r) => {
    const id = new URL(r.request().url()).searchParams.get("resource_id");
    rowCalls.push(id);
    const f = featuredFixture(id) || `rows-${id}.json`;
    if (failRows || !existsSync(new URL(`./fixtures/${f}`, import.meta.url))) return r.fulfill({ status: 404, body: "{}", headers: { "access-control-allow-origin": "*" } });
    r.fulfill({ contentType: "application/json", body: fx(f), headers: { "access-control-allow-origin": "*" } });
  });
  return { p, ctx, errors };
}
const shot = async (p, name) => { if (process.env.SCREENSHOTS) await p.screenshot({ path: `${process.env.SCREENSHOTS}/${name}.png`, fullPage: false }); };

test("home lists datasets, search filters, dataset renders a line chart", async () => {
  const { p, ctx, errors } = await page(1280);
  await p.goto(BASE + "#/?all=1");
  await p.getByText(/chartable datasets from/).waitFor({ timeout: 15000 });
  assert.equal(await p.locator(".results .card").count(), 9, "non-CSV filtered out");
  await p.getByLabel("Search datasets and agencies").fill("resale");
  await p.waitForFunction(() => document.querySelectorAll(".results .card").length === 1);
  assert.match(p.url(), /q=resale/);
  await p.locator(".results .card").first().click();
  await p.locator("svg.chart path").first().waitFor({ timeout: 15000 });
  assert.match(p.url(), /#\/d\/d_fx_resale_monthly/);
  assert.equal(await p.locator(".legend li").count(), 4);
  assert.equal(await p.locator("svg.chart path").count(), 4);
  assert.match(await p.locator("svg.chart").getAttribute("aria-label"), /Line chart of Resale price \(average\) by Month/);
  const dl = p.getByRole("link", { name: /Download CSV on data.gov.sg/ });
  assert.equal(await dl.getAttribute("href"), "https://data.gov.sg/datasets/d_fx_resale_monthly/view");
  // keyboard read-out
  await p.locator("svg.chart .hit").focus();
  await p.keyboard.press("Home");
  assert.match(await p.locator("[data-live]").textContent(), /^Jan 2019: /);
  await p.locator("svg.chart .hit").hover();
  await shot(p, "after-chart-1280");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("shareable URL restores settings; wide and category datasets chart", async () => {
  const { p, ctx, errors } = await page(390);
  await p.goto(BASE + "#/d/d_fx_resale_monthly?type=bar&s=");
  await p.locator("svg.chart rect[fill^='var(--series']").first().waitFor({ timeout: 15000 });
  assert.equal(await p.locator(".legend li").count(), 0, "split cleared via URL");
  await p.goto(BASE + "#/");
  await p.getByText(/chartable datasets from/).waitFor({ timeout: 15000 });
  await p.goto(BASE + "#/d/d_fx_cpi_wide");
  await p.locator("svg.chart path").first().waitFor({ timeout: 15000 });
  assert.match(await p.locator("#note").textContent(), /reshaped/);
  await p.locator("#ds-title").getByText("Consumer price index").waitFor();
  await shot(p, "after-chart-390");
  await p.goto(BASE + "#/d/d_fx_bus_stops");
  await p.locator("svg.chart g.bar").first().waitFor({ timeout: 15000 });
  assert.equal(await p.locator("svg.chart g.bar").count(), 15);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("row errors show a message and retry", async () => {
  const { p, ctx } = await page(1280, { failRows: true });
  await p.goto(BASE + "#/d/d_fx_rainfall");
  await p.getByRole("button", { name: "Retry" }).waitFor({ timeout: 15000 });
  assert.match(await p.locator("#chart-state").textContent(), /Request failed \(404\)/);
  await ctx.close();
});

test("datasets with nothing numeric show a clear can't-chart state", async () => {
  const { p, ctx, errors } = await page(1280);
  await p.goto(BASE + "#/d/d_fx_directory");
  await p.getByText(/can’t chart this dataset/).waitFor({ timeout: 15000 });
  assert.equal(await p.getByRole("link", { name: /Open on data.gov.sg/ }).getAttribute("href"), "https://data.gov.sg/datasets/d_fx_directory/view");
  assert.equal(await p.locator("svg.chart").count(), 0);
  assert.ok(await p.locator("#table-view").evaluate((d) => d.open));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("on the production host the app calls same-origin /api/dgs/ paths", async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  const seen = [];
  await p.route("https://sggraphs.natwong.dev/**", async (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.startsWith("/api/dgs/")) {
      seen.push(u.pathname);
      if (u.pathname === "/api/dgs/catalog/datasets") return r.fulfill({ contentType: "application/json", body: fx(`catalog-page-${u.searchParams.get("page")}.json`) });
      if (u.pathname === "/api/dgs/action/datastore_search") return r.fulfill({ contentType: "application/json", body: fx(`rows-${u.searchParams.get("resource_id")}.json`) });
      return r.fulfill({ status: 404, body: "" });
    }
    const res = await fetch(BASE + u.pathname.slice(1)).catch(() => null);
    if (!res || !res.ok) return r.fulfill({ status: 404, body: "" });
    r.fulfill({ status: 200, body: Buffer.from(await res.arrayBuffer()), contentType: res.headers.get("content-type") });
  });
  await p.route(/data\.gov\.sg\//, (r) => (new URL(r.request().url()).hostname === "sggraphs.natwong.dev" ? r.fallback() : r.abort()));
  const catalogReq = p.waitForResponse((q) => new URL(q.url()).pathname === "/api/dgs/catalog/datasets", { timeout: 15000 });
  await p.goto("https://sggraphs.natwong.dev/#/d/d_fx_bus_stops");
  await p.locator("svg.chart g.bar").first().waitFor({ timeout: 15000 });
  await catalogReq;
  assert.ok(seen.includes("/api/dgs/catalog/datasets"));
  assert.ok(seen.includes("/api/dgs/action/datastore_search"));
  await ctx.close();
});

test("partial snapshot: no crawl on load, honest status, Load more appends pages", async () => {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const p = await ctx.newPage();
  const apiCalls = [];
  const snap = JSON.parse(fx("catalog-page-1.json")).data.datasets.map((d) => ({ id: d.datasetId, name: d.name, agency: d.managedByAgencyName, format: d.format, updated: d.lastUpdatedAt }));
  await p.route("**/catalog.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ fetchedAt: "2026-12-03T00:00:00Z", complete: false, pages: 561, pagesFetched: 146, datasets: snap }) }));
  await p.route("https://api-production.data.gov.sg/**", (r) => {
    const u = new URL(r.request().url()); apiCalls.push(u.pathname + u.search);
    const n = Number(u.searchParams.get("page"));
    r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ code: 0, data: { pages: 561, datasets: [{ datasetId: `d_live_${n}`, name: `Live page ${n} dataset`, managedByAgencyName: "Live Agency", format: "CSV" }] } }) });
  });
  await p.route("**/featured.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ cards: {} }) }));
  await p.route("https://data.gov.sg/**", (r) => r.fulfill({ status: 404, body: "{}" }));
  await p.goto(BASE);
  await p.getByText(/loaded so far \(catalogue page 146 of 561\)/).waitFor({ timeout: 15000 });
  await p.waitForTimeout(500);
  assert.deepEqual(apiCalls, [], "no catalogue requests on load");
  await p.getByRole("button", { name: "Load more datasets" }).click();
  await p.getByText(/catalogue page 149 of 561/).waitFor({ timeout: 20000 });
  assert.deepEqual(apiCalls, ["/v2/public/api/datasets?page=147", "/v2/public/api/datasets?page=148", "/v2/public/api/datasets?page=149"]);
  await p.getByLabel("Search datasets and agencies").fill("live page 148");
  await p.waitForFunction(() => document.querySelectorAll(".results .card").length === 1);
  await ctx.close();
});

test("deep link to a dataset outside the loaded catalogue looks it up by id", async () => {
  const { p, ctx, errors } = await page(1280);
  await p.route("https://api-production.data.gov.sg/v2/public/api/datasets/*/metadata", (r) =>
    r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ code: 0, data: { datasetId: "d_fx_unlisted", name: "Unlisted dataset (fixture)", managedByAgencyName: "Some Agency", format: "CSV" } }) }));
  await p.route("https://data.gov.sg/api/action/**", (r) => r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: fx("rows-d_fx_bus_stops.json") }));
  await p.goto(BASE + "#/d/d_fx_unlisted");
  await p.locator("#ds-title").getByText("Unlisted dataset (fixture)").waitFor({ timeout: 20000 });
  assert.equal(await p.locator(".eyebrow").textContent(), "Some Agency");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("home shelves: lazy cards with computed captions; failed card hidden; Surprise me", async () => {
  const { p, ctx, errors } = await page(1280);
  await p.goto(BASE);
  await p.locator(".shelf").first().waitFor();
  assert.equal(await p.locator(".shelf").count(), 5);
  assert.equal(await p.locator("#results-section").isHidden(), true);
  // Cards fill as they scroll into view; scroll through the page.
  for (let y = 0; y < 4000; y += 500) { await p.mouse.wheel(0, 500); await p.waitForTimeout(150); }
  await p.waitForFunction(() => !document.querySelector(".mini:not([data-state=ready])"), null, { timeout: 120000 });
  assert.equal(await p.locator(`.mini[data-id="${FAILING}"]`).count(), 0, "failed card removed");
  assert.equal(await p.locator(".mini").count(), FEATURED.length - 1);
  const caps = await p.locator(".mini-cap").allTextContents();
  assert.ok(caps.every((c) => /^(Up|Down|Little changed|Peak:|Low:|Latest:|Highest of)/.test(c)), caps.join(" | "));
  assert.ok(new Set(rowCalls).size <= FEATURED.length, "at most one row request per card");
  await p.evaluate(() => scrollTo(0, 0));
  await shot(p, "after-home-1280");
  await p.getByRole("button", { name: /Surprise me/ }).click();
  await p.waitForURL(/#\/d\/d_[0-9a-f]{32}/);
  const id = p.url().split("#/d/")[1];
  assert.ok(FEATURED.some((f) => f.id === id) && id !== FAILING);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("home shelves: precomputed featured.json costs zero row requests", async () => {
  const { summarize } = await import("../src/insights.js");
  const { parseRows } = await import("../src/parse.js");
  const cards = {};
  for (const f of FEATURED) cards[f.id] = featuredFixture(f.id) ? summarize(parseRows(JSON.parse(fx(featuredFixture(f.id))))) : null;
  const { p, ctx, errors } = await page(390);
  await p.route("**/featured.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ builtAt: "x", cards }) }));
  await p.goto(BASE);
  for (let y = 0; y < 6000; y += 600) { await p.mouse.wheel(0, 600); await p.waitForTimeout(100); }
  await p.waitForFunction((n) => document.querySelectorAll(".mini[data-state=ready]").length === n && !document.querySelector(".mini:not([data-state=ready])"), FEATURED.length - 1, { timeout: 30000 });
  assert.deepEqual(rowCalls, []);
  await p.evaluate(() => scrollTo(0, 0));
  await shot(p, "after-home-390");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("dataset page: provenance, citation, API panel, exports and compare", async () => {
  const { p, ctx, errors } = await page(1280);
  await p.goto(BASE + "#/?all=1");
  await p.getByText(/chartable datasets from/).waitFor({ timeout: 15000 });
  await p.goto(BASE + "#/d/d_fx_resale_monthly");
  await p.locator("svg.chart path").first().waitFor({ timeout: 15000 });
  const prov = await p.locator("#prov").textContent();
  assert.match(prov, /Housing & Development Board/);
  assert.match(prov, /Rows1,128/);
  assert.match(prov, /Singapore Open Data Licence v1\.0/);
  assert.match(await p.locator("#cite").textContent(), /^Housing & Development Board\. \(2026\)\. Resale flat prices by flat type \(monthly, fixture\) \[Data set\]\. data\.gov\.sg\. Retrieved \w+ \d+, \d{4}, from https:\/\/data\.gov\.sg\/datasets\/d_fx_resale_monthly\/view$/);
  assert.equal(await p.locator("#api-url").textContent(), "https://data.gov.sg/api/action/datastore_search?resource_id=d_fx_resale_monthly&limit=100");
  const grab = async (name) => {
    const [dl] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name, exact: true }).click()]);
    const path = await dl.path();
    return { name: dl.suggestedFilename(), body: readFileSync(path) };
  };
  const csv = await grab("Chart data (CSV)");
  assert.equal(csv.name, "resale-flat-prices-by-flat-type-monthly-fixture-d_fx_resale_monthly-chart.csv");
  assert.match(csv.body.toString(), /^Month,3 ROOM,4 ROOM,5 ROOM,EXECUTIVE\r\nJan 2019,/);
  const rows = await grab("Loaded rows (CSV)");
  assert.equal(rows.body.toString().split("\r\n").length - 2, 1128);
  const svg = (await grab("SVG")).body.toString();
  assert.match(svg, /^<\?xml/); assert.match(svg, /Source: Housing &amp; Development Board, data\.gov\.sg \(d_fx_resale_monthly\)/);
  assert.ok(!/var\(--/.test(svg), "CSS variables resolved");
  const png = (await grab("PNG")).body;
  assert.equal(png.subarray(1, 4).toString(), "PNG");
  // Compare two columns: forces indexing, one axis.
  await p.goto(BASE + "#/d/d_fx_resale_monthly?cmp=floor_area_sqm");
  await p.getByText(/both are indexed so different units share one axis/).waitFor({ timeout: 15000 });
  assert.deepEqual(await p.locator(".legend li").allTextContents(), ["Resale price", "Floor area sqm"]);
  assert.ok(await p.locator("#c-idx").isChecked());
  assert.match(await p.locator(".axis-title").textContent(), /^Index, first value = 100/);
  await shot(p, "after-dataset-1280");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("deprecated datasets: hidden from default search, opt-in link, flagged on their page", async () => {
  const { p, ctx, errors } = await page(1280);
  const cat = JSON.parse(fx("catalog-page-1.json"));
  cat.data.pages = 1;
  cat.data.datasets.push({ datasetId: "d_fx_old_resale", name: "Resale flat prices 1990-1999 (fixture, deprecated)", managedByAgencyName: "Housing & Development Board", format: "CSV", isDeprecated: true });
  await p.route("https://api-production.data.gov.sg/**", (r) => {
    const u = new URL(r.request().url());
    if (u.pathname.endsWith("/metadata")) return r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" },
      body: JSON.stringify({ code: 0, data: { datasetId: "d_fx_old_resale", name: "Resale flat prices 1990-1999 (fixture, deprecated)", managedBy: "Housing & Development Board", format: "CSV", isDeprecated: true, datasetSize: 1536000, coverageStart: "1990-01-01", coverageEnd: "1999-12-31" } }) });
    r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(cat) });
  });
  await p.goto(BASE + "#/?q=resale");
  await p.getByText(/1 deprecated hidden/).waitFor({ timeout: 15000 });
  assert.equal(await p.locator(".results .card").count(), 1);
  await p.getByRole("link", { name: "Show them" }).click();
  await p.waitForFunction(() => document.querySelectorAll(".results .card").length === 2);
  assert.equal(await p.locator(".badge").textContent(), "Deprecated");
  await p.goto(BASE + "#/d/d_fx_old_resale");
  await p.locator("#dep-note").waitFor({ timeout: 20000 });
  const prov = await p.locator("#prov").textContent();
  assert.match(prov, /Size1\.5 MB/);
  assert.match(prov, /StatusDeprecated on data\.gov\.sg/);
  assert.match(prov, /Coverage1 Jan 1990 – 31 Dec 1999/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("stacked-measure tables chart one measure, switchable via a Measure select", async () => {
  const { p, ctx, errors } = await page(1280);
  await p.goto(BASE + "#/d/d_fx_births_long");
  await p.locator("svg.chart path").first().waitFor({ timeout: 15000 });
  assert.equal(await p.locator("#c-m0").inputValue(), "Total Live-Births");
  assert.equal(await p.locator("label[for=c-m0]").textContent(), "Measure");
  assert.equal(await p.locator(".legend li").count(), 0, "one measure, no legend");
  assert.match(await p.locator(".axis-title").textContent(), /^Total Live-Births/);
  assert.match(await p.locator("#note").textContent(), /stacks 3 different measures/);
  // y-axis top is near 62,000 births, not births + rates summed
  const ticks = await p.locator("svg.chart .tick").allTextContents();
  assert.ok(ticks.includes("60K") || ticks.includes("70K"), ticks.join(","));
  await p.locator("#c-m0").selectOption("Total Fertility Rate (Per Female)");
  await p.waitForURL(/m0=Total\+Fertility\+Rate/);
  await p.waitForFunction(() => /^Total Fertility Rate/.test(document.querySelector(".axis-title")?.textContent || ""));
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("footer carries the licence notice", async () => {
  const { p, ctx } = await page(1280);
  await p.goto(BASE);
  assert.match(await p.locator("footer").textContent(), /Unofficial\. Data from data\.gov\.sg under the Singapore Open Data Licence v1\.0/);
  await ctx.close();
});

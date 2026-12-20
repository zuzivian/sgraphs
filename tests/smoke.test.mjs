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
  await p.waitForURL(/#\/explore$/, { timeout: 15000 }); // old "browse all" links land on Explore
  await p.waitForFunction(() => document.querySelectorAll(".ex-list .card").length === 9, null, { timeout: 15000 });
  await p.getByLabel("Search within the selection").fill("resale");
  await p.waitForFunction(() => document.querySelectorAll(".ex-list .card").length === 1);
  assert.match(p.url(), /#\/explore\?q=resale/);
  await p.goto(BASE);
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

test("a directory with no numbers is counted by category and district, never charted as a measure", async () => {
  const { p, ctx, errors } = await page(1280);
  await p.goto(BASE + "#/d/d_fx_directory");
  await p.locator("#chart .axis-title", { hasText: /Number of records by planning area/ }).waitFor({ timeout: 15000 });
  assert.match(await p.locator("#chart .axis-title").first().textContent(), /\(counted from the rows\)/);
  assert.ok(await p.locator("svg.chart g.bar").count() >= 2);
  assert.deepEqual(await p.locator(".rec-views input").evaluateAll((xs) => xs.map((x) => x.value)), ["category", "district", "text"]);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("datasets with nothing to count still show a clear can't-chart state", async () => {
  const { p, ctx, errors } = await page(1280);
  await p.route("https://data.gov.sg/api/action/**", (r) => r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify({ success: true, result: { fields: [{ id: "_id" }, { id: "remarks" }], records: [...Array(80)].map((_, i) => ({ _id: i + 1, remarks: `Free text note number ${i}` })), total: 80 } }) }));
  await p.goto(BASE + "#/d/d_fx_notes");
  await p.getByText(/can’t chart this dataset/).waitFor({ timeout: 15000 });
  assert.equal(await p.getByRole("link", { name: /Open on data.gov.sg/ }).getAttribute("href"), "https://data.gov.sg/datasets/d_fx_notes/view");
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
  assert.equal(await p.locator("#shelves .shelf").count(), 5);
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
  // Surprise me picks a long-running chartable series from the catalogue (all fixture CSVs here).
  await p.waitForURL(/#\/d\/d_fx_/);
  const id = p.url().split("#/d/")[1];
  assert.notEqual(id, "d_fx_geojson");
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
  await p.goto(BASE);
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

// ---- stories ----
const STORY = (await import("./fixtures/stories-json.mjs")).storyFixtures();
const storyJSON = async () => STORY["hdb-towns"];
async function storyPage({ reducedMotion = "no-preference", width = 1280, only = null } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion, deviceScaleFactor: process.env.SCREENSHOTS ? 2 : 1 });
  const p = await ctx.newPage();
  const errors = []; p.on("pageerror", (e) => errors.push(e.message));
  let api = 0;
  await p.route("**/stories/*.json", (r) => {
    const slug = new URL(r.request().url()).pathname.split("/").pop().replace(/\.json$/, "");
    const body = (!only || only.includes(slug)) && STORY[slug];
    return body ? r.fulfill({ contentType: "application/json", body }) : r.fulfill({ status: 404, body: "" });
  });
  await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
  await p.route("**/featured.json", (r) => r.fulfill({ contentType: "application/json", body: '{"cards":{}}' }));
  // Count dataset row/metadata requests only; the app-wide catalogue load is separate (and only
  // hits the API here because this test removes catalog.json).
  await p.route(/data\.gov\.sg/, (r) => { if (/datastore_search|\/metadata/.test(r.request().url())) api++; r.fulfill({ status: 404, body: "{}" }); });
  return { p, ctx, errors, api: () => api };
}
const periodIdx = (p) => p.locator(".bubble-controls input[type=range]").inputValue().then(Number);
/** Scroll the story shelf through the viewport so every lazily loaded thumbnail appears. */
async function fillShelf(p) {
  for (const li of await p.locator(".story-card").all()) await li.scrollIntoViewIfNeeded().catch(() => {});
  await p.waitForFunction(() => [...document.querySelectorAll(".story-card")].every((li) => li.querySelector(".story-thumb svg")) && document.querySelector("#poke-chart svg"), null, { timeout: 15000 });
  await p.evaluate(() => { window.scrollTo(0, 0); const r = document.querySelector(".story-row"); if (r) r.scrollLeft = 0; });
}
const storyShot = async (p, name) => { if (process.env.SCREENSHOTS) await p.screenshot({ path: `${process.env.SCREENSHOTS}/${name}.png`, fullPage: true }); };

test("story: renders from static JSON, autoplays, pauses, narrative is computed", async () => {
  const { p, ctx, errors, api } = await storyPage();
  await p.goto(BASE + "#/story/hdb-towns");
  await p.locator(".bubble").first().waitFor({ timeout: 15000 });
  assert.equal(await p.locator(".bubble").count(), 23);
  assert.match(await p.locator("#story-narrative").textContent(), /Across the \d+ towns shown in both 2008 Q1 and 2026 Q2, the middle town's median price went from S\$[\d,]+ to S\$[\d,]+ \(up \d+%\).*not a like-for-like price change/);
  assert.match(await p.locator("#story-narrative").textContent(), /Bubble area is how many 4-room flats/);
  assert.match(await p.locator("#story-notice").textContent(), /does not mean one causes the other/);
  assert.equal(await p.locator(".guide").count(), 3);
  assert.equal(await p.locator(".size-legend .legend-bubble").count(), 3, "size legend drawn");
  assert.match(await p.locator(".size-legend").textContent(), /4-room resale transactions in the quarter/);
  assert.match(await p.locator(".axis-label").first().textContent(), /Median 4-room resale price \(S\$\)/);
  // Autoplay (motion allowed): the period advances on its own.
  await p.waitForFunction(() => Number(document.querySelector(".bubble-controls input[type=range]").value) >= 2, null, { timeout: 8000 });
  await p.getByRole("button", { name: "Pause" }).click();
  const at = await periodIdx(p);
  await p.waitForTimeout(700);
  assert.equal(await periodIdx(p), at, "paused");
  await p.getByRole("button", { name: "Play" }).waitFor();
  assert.match(await p.locator("#story-sources").textContent(), /Housing & Development Board\. \(\d{4}\)\. Median Resale Prices for Registered Applications by Town and Flat Type \[Data set\]/);
  assert.equal(api(), 0, "a story page makes no row or metadata requests");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("story: keyboard (Space, arrows, Home/End) and pinned trails", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce" });
  await p.goto(BASE + "#/story/hdb-towns");
  await p.locator(".bubble").first().waitFor({ timeout: 15000 });
  await p.locator(".bubble-plot").focus();
  await p.keyboard.press("End");
  assert.equal(await periodIdx(p), 73);
  await p.keyboard.press("ArrowLeft"); await p.keyboard.press("ArrowLeft");
  assert.equal(await periodIdx(p), 71);
  await p.keyboard.press("Home");
  assert.equal(await periodIdx(p), 0);
  await p.keyboard.press("ArrowRight");
  assert.equal(await p.locator(".period-out").textContent(), "2008 Q2");
  assert.match(await p.locator("[data-live]").textContent(), /2008 Q2/);
  await p.keyboard.press(" ");
  await p.getByRole("button", { name: "Pause" }).waitFor();
  await p.keyboard.press(" ");
  await p.getByRole("button", { name: "Play" }).waitFor();
  // Pin a town: its trail is drawn; Enter on a focused bubble toggles too.
  await p.keyboard.press("End");
  await p.locator('.bubble[data-id="PUNGGOL"]').click();
  const pts = (await p.locator(".trail").getAttribute("points")).trim().split(" ").length;
  assert.ok(pts > 50, `trail has ${pts} points`);
  await p.locator('.bubble[data-id="PUNGGOL"]').focus();
  await p.keyboard.press("Enter");
  await p.locator(".bubble-plot").focus();
  assert.match(await p.locator('.bubble[data-id="PUNGGOL"]').getAttribute("aria-label"), /^Punggol, 2026 Q2: Median 4-room resale price S\$[\d,]+.*4-room resale transactions in the quarter [\d,]+ flats/);
  // Area is proportional to the count: Punggol's count grows, so does its radius.
  const rEnd = Number(await p.locator('.bubble[data-id="PUNGGOL"]').getAttribute("r"));
  await p.keyboard.press("Home");
  for (let k = 0; k < 24; k++) await p.keyboard.press("ArrowRight");
  assert.equal(await p.locator(".period-out").textContent(), "2014 Q1");
  assert.ok(Number(await p.locator('.bubble[data-id="PUNGGOL"]').getAttribute("r")) < rEnd, "fewer transactions -> smaller bubble");
  await p.keyboard.press("End");
  // Log scale toggle is labelled on the axis.
  await p.getByLabel("Log x").check();
  assert.match(await p.locator(".axis-label").first().textContent(), /log scale/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("story: reduced motion means no autoplay and whole-period steps", async () => {
  const { p, ctx } = await storyPage({ reducedMotion: "reduce" });
  await p.goto(BASE + "#/story/hdb-towns");
  await p.locator(".bubble").first().waitFor({ timeout: 15000 });
  await p.waitForTimeout(1500);
  assert.equal(await periodIdx(p), 0, "did not autoplay");
  await p.getByRole("button", { name: "Play" }).click();
  // Sample positions: with reduced motion a bubble only ever sits at a period's exact value.
  const d = JSON.parse(await storyJSON());
  const amk = d.entities.find((e) => e.id === "ANGMOKIO");
  const seen = new Set();
  for (let k = 0; k < 12; k++) {
    const cx = await p.locator('.bubble[data-id="ANGMOKIO"]').getAttribute("cx");
    seen.add(cx);
    await p.waitForTimeout(150);
  }
  const i = await periodIdx(p);
  assert.ok(i >= 1 && i <= 3, `stepped to ${i}`);
  assert.ok(seen.size <= 4, `few distinct positions (${seen.size}), no tweening`);
  await p.getByRole("button", { name: "Pause" }).click();
  assert.ok(amk.values[i]);
  await ctx.close();
});

test("story hdb-towns: labels without overlaps; highlight via picker, click and URL; region legend", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce" });
  await p.goto(BASE + "#/story/hdb-towns?hl=punggol,bishan");
  await p.locator(".bubble").first().waitFor({ timeout: 15000 });
  // URL highlight restored: two chips, those labels always on, others dimmed.
  assert.equal(await p.locator(".hl-chip").count(), 2);
  assert.match(await p.locator(".hl-chips").textContent(), /Punggol.*Bishan/);
  await p.locator(".bubble-plot").focus(); await p.keyboard.press("End");
  assert.equal(await p.locator('.bubble[data-id="PUNGGOL"].active').count(), 1);
  assert.ok(await p.locator(".bubble.dim").count() >= 15, "non-highlighted bubbles dimmed");
  assert.equal(await p.locator(".trail").count(), 2, "one trail per highlight");
  const boxes = await p.$$eval(".bubble-label", (ts) => ts.filter((t) => t.getAttribute("visibility") === "visible").map((t) => { const b = t.getBBox(); return [b.x, b.y, b.width, b.height, t.textContent]; }));
  assert.ok(boxes.length >= 8, `labels shown: ${boxes.length}`);
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const [a, b] = [boxes[i], boxes[j]];
    assert.ok(!(a[0] < b[0] + b[2] - 0.5 && a[0] + a[2] > b[0] + 0.5 && a[1] < b[1] + b[3] - 0.5 && a[1] + a[3] > b[1] + 0.5), `${a[4]} overlaps ${b[4]}`);
  }
  assert.ok(boxes.some((b) => b[4] === "Punggol") && boxes.some((b) => b[4] === "Bishan"), "highlighted labels always visible");
  // Picker adds a third; a fourth replaces the oldest (max 3); URL follows.
  await p.getByLabel("Highlight town").fill("Bedok"); await p.getByLabel("Highlight town").press("Enter");
  await p.getByLabel("Highlight town").dispatchEvent("change");
  await p.waitForFunction(() => document.querySelectorAll(".hl-chip").length === 3);
  assert.match(p.url(), /hl=punggol%2Cbishan%2Cbedok/);
  await p.locator('.bubble[data-id="YISHUN"]').click();
  await p.waitForFunction(() => /yishun/.test(location.hash) && !/punggol/.test(location.hash));
  assert.equal(await p.locator(".hl-chip").count(), 3);
  await p.getByRole("button", { name: "Clear" }).click();
  await p.waitForFunction(() => !/hl=/.test(location.hash));
  assert.equal(await p.locator(".bubble.dim").count(), 0);
  // Legend: colour per URA region; clicking one highlights it and goes in the URL.
  assert.equal(await p.locator(".legend-item").count(), 5);
  assert.match(await p.locator(".group-legend").textContent(), /URA planning region:.*Central.*East.*North.*North-East.*West/);
  await p.locator('.legend-item[data-group="east"]').click();
  await p.waitForFunction(() => /group=east/.test(location.hash));
  assert.equal(await p.locator('.legend-item[data-group="east"]').getAttribute("aria-pressed"), "true");
  const eastDim = await p.locator('.bubble[data-group="east"].dim').count(), otherDim = await p.locator('.bubble:not([data-group="east"]).dim').count();
  assert.equal(eastDim, 0); assert.ok(otherDim >= 15);
  const fills = await p.$$eval(".bubble", (cs) => new Set(cs.map((c) => getComputedStyle(c).fill)).size);
  assert.ok(fills >= 5, `distinct region colours: ${fills}`);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("story visitors-recovery: bars coloured by world region; legend highlights a region", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce", only: ["visitors-recovery"] });
  await p.goto(BASE + "#/story/visitors-recovery");
  await p.locator(".race-row").first().waitFor({ timeout: 15000 });
  assert.match(await p.locator(".race-legend").textContent(), /World region.*Southeast Asia.*Oceania/);
  await p.locator('.race-legend .legend-item[data-group="oceania"]').click();
  await p.waitForFunction(() => /group=oceania/.test(location.hash));
  await p.locator(".story-plot").focus(); await p.keyboard.press("End");
  assert.equal(await p.locator('.race-row[data-group="oceania"].dim').count(), 0);
  assert.ok(await p.locator(".race-row.dim[visibility=visible]").count() >= 5);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("bubble screenshots with labels and a highlight (only with SCREENSHOTS)", { skip: !process.env.SCREENSHOTS }, async () => {
  for (const width of [1280, 390]) {
    const { p, ctx } = await storyPage({ reducedMotion: "reduce", width, only: ["hdb-towns"] });
    await p.goto(BASE + "#/story/hdb-towns?hl=punggol,queenstown");
    await p.locator(".bubble").first().waitFor({ timeout: 15000 });
    await p.locator(".bubble-plot").focus(); await p.keyboard.press("End"); await p.waitForTimeout(300);
    await p.locator("#story-chart").screenshot({ path: `${process.env.SCREENSHOTS}/prD-after-hdb-${width}.png` });
    await p.goto(BASE + "#/story/hdb-towns?group=central");
    await p.waitForTimeout(400);
    await p.locator(".bubble-plot").focus(); await p.keyboard.press("End"); await p.waitForTimeout(300);
    await p.locator("#story-chart").screenshot({ path: `${process.env.SCREENSHOTS}/prD-after-hdb-legend-${width}.png` });
    await ctx.close();
  }
});

// The three timeline stories share one controller; each is checked for play/pause, keyboard,
// reduced motion, its computed text and its own chart marks.
const TL = [
  { slug: "visitors-recovery", marks: ".race-row[visibility=visible]", min: 10, text: /In April 2020 arrivals fell to [\d,.]+( million)?, under 1% of April 2019's/, notice: /the first back to 50% of their 2019 level were Australia \(Mar 2022\)/, last: "Jun 2026", first: "Jan 2008" },
  { slug: "ageing", marks: ".pyr-bar", min: 36, text: /From 1990 to 2025, the share of residents aged 65 and over went from [\d.]+% to [\d.]+%/, notice: /The widest band was/, last: "2025", first: "1990" },
  { slug: "coe", marks: ".lines-svg .line-dot", min: 5, text: /Cat A went from S\$[\d,]+ in Jan 2002 to S\$[\d,]+ in Oct 2026; its highest month was/, notice: /own axis.*doesn't separate those effects/s, last: "Oct 2026", first: "Jan 2002" },
  { slug: "throughput", marks: ".lines-svg .line-dot", min: 2, text: /Changi's lowest month in 2020–22 was \w+ 20\d\d, at \d+% of its 2019 monthly average/, notice: /separate scales/, last: "Sep 2026", first: "Jan 2000" },
  { slug: "women-at-work", marks: ".pyr-bar", min: 24, text: /Overall, women's participation went from [\d.]+% in 1991 to [\d.]+% in 2025/, notice: /The biggest rise for women was at ages/, last: "2025", first: "1991" },
  { slug: "household-income", marks: ".lines-svg .line-dot", min: 8, text: /From 2000 to 2025, the 1st decile went from S\$[\d,]+ to S\$[\d,]+ \(up \d+%\)/, notice: /separate panels and scales/, last: "2025", first: "2000" },
  { slug: "industries", marks: ".race-row[visibility=visible]", min: 10, text: /was the largest industry in 1960; Manufacturing in 2025/, notice: /doesn't mean an industry shrank/, last: "2025", first: "1960" },
  { slug: "prices", marks: ".race-row[visibility=visible]", min: 8, text: /Overall, prices rose [\d.]+% in 1974, the most in any year shown/, notice: /Bars to the left of the zero line/, last: "2025", first: "1962" },
  { slug: "climate", marks: ".hm-cell", min: 500, text: /The 1982–1991 years averaged [\d.]+ °C; 2016–2025 averaged [\d.]+ °C/, notice: /separate scales, never one axis/, last: "2026", first: "1982" },
];
// Index of the current frame (the ageing slider is in years, so subtract its minimum).
const tlIdx = (p) => p.evaluate(() => { const r = document.querySelector(".story-controls input[type=range]"); return Number(r.value) - Number(r.min); });
for (const s of TL) {
  test(`story ${s.slug}: renders, autoplays, pauses; text is computed; no API calls`, async () => {
    const { p, ctx, errors, api } = await storyPage({ only: [s.slug] });
    await p.goto(BASE + `#/story/${s.slug}`);
    await p.locator(s.marks).first().waitFor({ timeout: 15000 });
    assert.ok(await p.locator(s.marks).count() >= s.min, `${s.marks} drawn`);
    assert.match(await p.locator("#story-narrative").textContent(), s.text);
    assert.match(await p.locator("#story-notice").textContent(), s.notice);
    assert.ok((await p.locator("#story-caveats li").count()) >= 2);
    assert.match(await p.locator("#story-sources").textContent(), /\(fixture\)/);
    await p.waitForFunction(() => { const r = document.querySelector(".story-controls input[type=range]"); return Number(r.value) - Number(r.min) >= 2; }, null, { timeout: 8000 });
    await p.getByRole("button", { name: "Pause" }).click();
    const at = await tlIdx(p);
    await p.waitForTimeout(600);
    assert.equal(await tlIdx(p), at, "paused");
    assert.equal(api(), 0);
    assert.deepEqual(errors, []);
    await ctx.close();
  });
  test(`story ${s.slug}: keyboard and reduced motion`, async () => {
    const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce", only: [s.slug] });
    await p.goto(BASE + `#/story/${s.slug}`);
    await p.locator(s.marks).first().waitFor({ timeout: 15000 });
    await p.waitForTimeout(1200);
    assert.equal(await tlIdx(p), 0, "no autoplay with reduced motion");
    await p.locator(".story-plot").focus();
    await p.keyboard.press("End");
    assert.equal(await p.locator(".period-out").textContent(), s.last);
    await p.keyboard.press("Home");
    assert.equal(await p.locator(".period-out").textContent(), s.first);
    await p.keyboard.press("ArrowRight");
    assert.equal(await tlIdx(p), 1);
    assert.match(await p.locator("[data-live]").textContent(), /\S/);
    await p.keyboard.press(" ");
    await p.getByRole("button", { name: "Pause" }).waitFor();
    await p.waitForTimeout(1700);
    const i = await tlIdx(p);
    assert.ok(i >= 2 && i <= 3, `reduced motion steps one period at a time (at ${i})`);
    await p.keyboard.press(" ");
    await p.getByRole("button", { name: "Play" }).waitFor();
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}
test("story visitors-recovery: % of 2019 view ranks only big markets against a 100% line", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce", only: ["visitors-recovery"] });
  await p.goto(BASE + "#/story/visitors-recovery");
  await p.locator(".race-row").first().waitFor({ timeout: 15000 });
  await p.getByRole("radio", { name: "% of 2019" }).check();
  await p.locator(".ref-line").waitFor({ state: "attached" });
  assert.equal(await p.locator(".period-out").textContent(), "Jan 2019", "view starts where 2019 comparison begins");
  await p.locator(".story-plot").focus();
  await p.keyboard.press("End");
  assert.match(await p.locator(".axis-label").textContent(), /% of the same month in 2019/);
  const names = await p.locator(".race-row[visibility=visible] .race-name").allTextContents();
  assert.ok(names.length >= 10 && !names.some((n) => /asia|total|other/i.test(n)), names.join(","));
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("story: shelf shows every story with data; missing story data degrades gracefully", async () => {
  const { p, ctx, errors } = await storyPage();
  await p.goto(BASE);
  await p.locator(".story-card .story-thumb svg").first().waitFor({ timeout: 15000 });
  await fillShelf(p);
  assert.equal(await p.locator(".story-card").count(), Object.keys(STORY).length, "every story with data has a card (Poke the chart plays one of them live above)");
  await p.locator('.story-card a').first().click();
  await p.waitForURL(/#\/story\//);
  await p.goto(BASE + "#/story/hdb-towns");
  await p.waitForURL(/#\/story\/hdb-towns/);
  await p.unroute("**/stories/*.json");
  await p.route("**/stories/*.json", (r) => r.fulfill({ status: 404, body: "" }));
  await p.goto(BASE + "#/story/nope");
  await p.getByText("No such story").waitFor();
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("story pages: screenshots at 1280 and 390 (only with SCREENSHOTS)", { skip: !process.env.SCREENSHOTS }, async () => {
  for (const width of [1280, 390]) {
    const { p, ctx } = await storyPage({ reducedMotion: "reduce", width });
    await p.goto(BASE);
    await p.clock.setFixedTime(new Date("2026-12-11T12:00:00Z")); // week 50: visitors-recovery
    await p.goto(BASE + "#/explore"); await p.goto(BASE);
    await fillShelf(p);
    if (process.env.SCREENSHOTS) await p.locator("#stories").screenshot({ path: `${process.env.SCREENSHOTS}/prF-after-home-${width}.png` });
    await ctx.close();
  }
  for (const width of [1280, 390]) for (const slug of Object.keys(STORY)) {
    const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce", width, only: [slug] });
    await p.goto(BASE + `#/story/${slug}`);
    await p.locator("#story-chart svg").first().waitFor({ timeout: 15000 });
    await p.locator(".story-plot, .bubble-plot").first().focus();
    await p.keyboard.press("End");
    await p.waitForTimeout(300);
    await storyShot(p, `${["area-ageing", "prices"].includes(slug) ? "prI" : ["trade-partners", "industries"].includes(slug) ? "prH" : slug === "household-income" ? "prF" : ["coe", "throughput", "women-at-work"].includes(slug) ? "prE" : "prB"}-after-story-${slug}-${width}`);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("story ageing: years with no data are shown as gaps, not tweened", async () => {
  const d = JSON.parse(STORY.ageing);
  const keep = d.periods.map((p, i) => [p, i]).filter(([p]) => p === "1990" || +p >= 2000).map(([, i]) => i);
  const gapped = JSON.stringify({ ...d, periods: keep.map((i) => d.periods[i]), values: keep.map((i) => d.values[i]) });
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce", only: [] });
  await p.route("**/stories/ageing.json", (r) => r.fulfill({ contentType: "application/json", body: gapped }));
  await p.goto(BASE + "#/story/ageing");
  await p.locator(".pyr-bar").first().waitFor({ timeout: 15000 });
  assert.equal(await p.locator(".time-strip .gap").count(), 1);
  assert.match(await p.locator(".time-strip").textContent(), /no annual data/);
  const r = p.locator(".story-controls input[type=range]");
  assert.equal(await r.getAttribute("min"), "1990"); assert.equal(await r.getAttribute("max"), "2025");
  await p.locator(".story-plot").focus();
  await p.keyboard.press("Home");
  assert.match(await p.locator(".gap-note").textContent(), /No annual data between 1990 and 2000/);
  await storyShot(p, "prC-after-ageing-gaps-1280");
  await p.keyboard.press("ArrowRight");
  assert.equal(await p.locator(".period-out").textContent(), "2000");
  assert.equal(await r.inputValue(), "2000", "slider is spaced by real years");
  await p.keyboard.press("ArrowRight");
  assert.equal(await p.locator(".gap-note").textContent(), "");
  assert.deepEqual(errors, []);
  await ctx.close();
});

// ---- explore ----
const SYN = (await import("./fixtures/catalog-synthetic.mjs")).syntheticCatalog();
async function explorePage({ width = 1280, sparks = null } = {}) {
  const { p, ctx, errors } = await page(width);
  await p.route("**/catalog.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(SYN) }));
  await p.route("**/sparks.json", (r) => (sparks ? r.fulfill({ contentType: "application/json", body: JSON.stringify(sparks) }) : r.fulfill({ status: 404, body: "" })));
  return { p, ctx, errors };
}
const exCount = (p) => p.locator("#ex-status").textContent().then((t) => Number(t.match(/^([\d,]+)/)[1].replace(/,/g, "")));
test("explore: topic map drills into agencies; facets, sorts and search are instant and in the URL", async () => {
  const { p, ctx, errors } = await explorePage();
  await p.goto(BASE);
  await p.getByRole("link", { name: /^All datasets/ }).first().click();
  await p.waitForURL(/#\/explore$/);
  await p.locator(".tm-cell").first().waitFor({ timeout: 15000 });
  const live = SYN.datasets.filter((d) => (d.format === "CSV") && !d.deprecated).length;
  assert.equal(await exCount(p), live, "default: chartable, not deprecated");
  assert.ok(await p.locator(".tm-cell").count() >= 10, "one box per topic");
  await shot(p, "prC-after-explore-1280");
  // Sorted by longest history by default: first card spans at least as many years as the second.
  const yrs = await p.locator(".ex-card .card-meta").evaluateAll((els) => els.slice(0, 2).map((e) => Number((e.textContent.match(/(\d+) yrs/) || [])[1] || 0)));
  assert.ok(yrs[0] >= yrs[1], yrs.join(","));
  await p.locator('.tm-cell[data-id="housing"]').click();
  await p.waitForURL(/topic=housing/);
  await p.locator("#map-crumbs b", { hasText: "Housing & property" }).waitFor();
  assert.match(await p.locator("#map-crumbs").textContent(), /All topics › Housing & property/);
  assert.ok(await p.locator('.tm-cell[data-level="agency"]').count() >= 1, "drilled into agencies");
  const housing = await exCount(p);
  assert.ok(housing > 0 && housing < live);
  await p.locator('.tm-cell[data-level="agency"]').first().click();
  await p.waitForURL(/agency=/);
  await p.getByLabel("Frequency").selectOption("annual");
  await p.waitForURL(/freq=annual/);
  assert.ok(await exCount(p) <= housing);
  await p.getByRole("link", { name: "All topics" }).click();
  await p.waitForURL((u) => !/topic=/.test(u.toString()));
  await p.getByLabel("Sort").selectOption("updated");
  await p.waitForURL(/sort=updated/);
  await p.getByLabel("Search within the selection").fill("rainfall");
  await p.waitForURL(/q=rainfall/);
  await p.waitForFunction(() => [...document.querySelectorAll(".ex-card .card-title")].every((e) => /rainfall/i.test(e.textContent)));
  const before = await exCount(p);
  await p.getByLabel("Include deprecated").check();
  await p.waitForURL(/deprecated=1/);
  assert.ok(await exCount(p) >= before);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("explore: timeline view draws one bar per dataset from first to last covered year", async () => {
  const { p, ctx, errors } = await explorePage();
  await p.goto(BASE + "#/explore?view=timeline&topic=environment");
  await p.locator(".tl-bar").first().waitFor({ timeout: 15000 });
  const n = await p.locator(".tl-bar").count();
  assert.ok(n > 5 && n <= 150, `bars: ${n}`);
  assert.match(await p.locator(".tl-bar").first().getAttribute("aria-label"), /, \d{4} to \d{4}$/);
  await p.locator(".tl-bar").first().hover();
  assert.match(await p.locator("#ex-results .tooltip").textContent(), /National Environment Agency|Public Utilities|Energy Market/);
  await shot(p, "prC-after-timeline-1280");
  await p.locator(".tl-bar").first().click();
  await p.waitForURL(/#\/d\/d_syn/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("explore: sparklines from sparks.json, typed placeholders otherwise; phone layout", async () => {
  const first = SYN.datasets.find((d) => d.format === "CSV" && !d.deprecated && d.coverageStart);
  const { p, ctx, errors } = await explorePage({ width: 390, sparks: { builtAt: "x", sparks: { [first.id]: { label: "Total", from: "2000", to: "2026", points: [1, 3, 2, 5, 4, 6] } } } });
  await p.goto(BASE + "#/explore?sort=name");
  await p.locator(".ex-card").first().waitFor({ timeout: 15000 });
  await p.goto(BASE + `#/explore?q=${encodeURIComponent(first.name)}`);
  await p.locator(".spark polyline").first().waitFor({ timeout: 15000 });
  assert.match(await p.locator(".spark").first().getAttribute("aria-label"), /Sparkline of Total, 2000 to 2026/);
  assert.ok(await p.locator(".spark-ph").count() >= 1, "others get a typed placeholder");
  await p.goto(BASE + "#/explore");
  await p.locator(".tm-cell").first().waitFor();
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(overflow <= 0, `no horizontal scroll (${overflow}px)`);
  await shot(p, "prC-after-explore-390");
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("surprise me: lands on a long-running, non-deprecated chartable dataset", async () => {
  const { p, ctx } = await explorePage();
  await p.goto(BASE);
  await p.getByText(/chartable datasets from/).waitFor({ timeout: 15000 });
  const byId = new Map(SYN.datasets.map((d) => [d.id, d]));
  for (let k = 0; k < 5; k++) {
    await p.goto(BASE);
    await p.getByRole("button", { name: /Surprise me/ }).click();
    await p.waitForURL(/#\/d\//);
    const d = byId.get(p.url().split("#/d/")[1]);
    assert.ok(d && !d.deprecated && d.format === "CSV", p.url());
    assert.ok(+d.coverageEnd.slice(0, 4) - +d.coverageStart.slice(0, 4) + 1 >= 10, `${d.coverageStart}–${d.coverageEnd}`);
  }
  await ctx.close();
});

test("story women-at-work: missing survey years are hatched gaps, named in the caveats", async () => {
  const { buildLfpr } = await import("../src/storydata.js");
  const { lfprTable } = await import("./fixtures/story-tables.mjs");
  const body = JSON.stringify({ ...buildLfpr(lfprTable({ skipYears: [1996, 2001, 2002] })), sources: [], builtAt: "2026-12-04T00:00:00Z" });
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce", only: [] });
  await p.route("**/stories/women-at-work.json", (r) => r.fulfill({ contentType: "application/json", body }));
  await p.goto(BASE + "#/story/women-at-work");
  await p.locator(".pyr-bar").first().waitFor({ timeout: 15000 });
  assert.equal(await p.locator(".time-strip .gap").count(), 2, "1996, and 2001–2002");
  assert.match(await p.locator("#story-caveats").textContent(), /No figures for 1996, 2001, 2002/);
  assert.match(await p.locator("#story-narrative").textContent(), /Overall, women's participation went from/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("footer carries the licence notice", async () => {
  const { p, ctx } = await page(1280);
  await p.goto(BASE);
  assert.match(await p.locator("footer").textContent(), /Unofficial\. Data from data\.gov\.sg under the Singapore Open Data Licence v1\.0/);
  await ctx.close();
});

// ---- record tables: no measure, so the page counts rows ----
const REC = await import("./fixtures/record-tables.mjs");
/** Serve a record table through datastore_search with limit/offset/sort like the real API. */
async function recordPage(width, table, { id = "d_fx_bankruptcy", outline = null } = {}) {
  const env = await page(width);
  const calls = [];
  await env.p.route("https://data.gov.sg/api/action/**", (r) => {
    const u = new URL(r.request().url());
    if (u.searchParams.get("resource_id") !== id) return r.fulfill({ status: 404, body: "{}", headers: { "access-control-allow-origin": "*" } });
    const limit = +u.searchParams.get("limit") || 100, offset = +u.searchParams.get("offset") || 0;
    calls.push(offset);
    const rows = /_id desc/.test(u.searchParams.get("sort") || "") ? table.records.slice().reverse() : table.records;
    r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ success: true, result: { fields: [{ id: "_id" }, ...table.fields.map((f) => ({ id: f }))], records: rows.slice(offset, offset + limit), total: table.records.length } }) });
  });
  await env.p.route("**/sg-outline.json", (r) => (outline ? r.fulfill({ contentType: "application/json", body: JSON.stringify(outline) }) : r.fulfill({ status: 404, body: "" })));
  return { ...env, calls };
}
const BIG = REC.bankruptcyTable({ n: 14000 });
test("record table (bankruptcy-shaped): derived views, honest coverage, count all, URL, privacy", async () => {
  const { p, ctx, errors, calls } = await recordPage(1280, BIG);
  await p.goto(BASE + "#/d/d_fx_bankruptcy");
  await p.locator("#chart .axis-title", { hasText: /Number of records per month, by date of application/ }).waitFor({ timeout: 20000 });
  await p.waitForFunction(() => /latest 10,000 of 14,000/.test(document.querySelector("#note")?.textContent || ""), null, { timeout: 20000 });
  assert.match(await p.locator("#chart .axis-title").first().textContent(), /\(counted from the rows\)/);
  assert.match(await p.locator("#note").textContent(), /is incomplete: the newest record is dated 2026-11-/);
  assert.deepEqual(await p.locator(".rec-views input").evaluateAll((xs) => xs.map((x) => x.value)), ["time", "calendar", "category", "cat-time", "duration", "text"]);
  assert.ok(await p.locator("svg.chart path").count() >= 1, "a line for a long span");
  // Count all: the extra pages only on a click, then the coverage says all.
  const before = calls.length;
  await p.getByRole("button", { name: "Count all 14,000 records" }).click();
  await p.waitForFunction(() => /Counted from all 14,000 records/.test(document.querySelector("#note")?.textContent || ""), null, { timeout: 30000 });
  assert.equal(calls.length - before, 6, "14,000 rows at 2,500 a page");
  assert.equal(await p.locator("#prov").getByText(/^14,000$/).count(), 1, "provenance shows every row is loaded");
  // Switch views by keyboard; the view goes in the URL.
  await p.locator(".rec-views input[value=time]").focus();
  await p.keyboard.press("ArrowRight");
  await p.waitForURL(/view=calendar/);
  await p.locator("svg.rec-cal").waitFor();
  assert.ok(await p.locator("svg.rec-cal rect.cal-on").count() > 300);
  await p.locator(".rec-views input[value=duration]").check();
  await p.locator("#chart .axis-title", { hasText: /Time from date of application to date of discharge/ }).waitFor();
  assert.match(await p.locator("#note").textContent(), /lack one of the dates .* left out/);
  await p.locator(".rec-views input[value=category]").check();
  await p.locator("#chart .axis-title", { hasText: /Number of records by type of application/ }).waitFor();
  await p.selectOption("#rec-col", "status");
  await p.waitForURL(/col=status/);
  await p.locator(".rec-views input[value=text]").check();
  await p.getByText(/Values not shown: this column may identify people or cases/).first().waitFor();
  assert.equal(await p.getByText(/PERSON [A-Z]\d/).count(), 0, "no debtor names anywhere on the chart side");
  assert.ok(await p.locator("#export").isVisible());
  // Reload keeps the view.
  await p.reload();
  await p.locator("#chart .axis-title", { hasText: /Text and ID columns/ }).waitFor({ timeout: 20000 });
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("record table under 10k rows: counted from all rows, no count-all button; dates only gives day bars", async () => {
  const { p, ctx, errors } = await recordPage(1280, REC.datesOnlyTable(), { id: "d_fx_events" });
  await p.goto(BASE + "#/d/d_fx_events");
  await p.locator("#chart .axis-title", { hasText: /Number of records per day/ }).waitFor({ timeout: 20000 });
  assert.match(await p.locator("#note").textContent(), /Counted from all 400 records/);
  assert.equal(await p.getByRole("button", { name: /Count all/ }).count(), 0);
  assert.ok(await p.locator("svg.chart rect").count() >= 50, "columns for a 60-day span");
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("record table with places: hexagon map on the planning-area outline, and postal districts", async () => {
  const ring = (x, y) => [[x, y], [x + 0.1, y], [x + 0.1, y + 0.08], [x, y + 0.08], [x, y]];
  const outline = { areas: [{ name: "A", rings: [ring(103.65, 1.3)] }, { name: "B", rings: [ring(103.8, 1.3)] }] };
  const { p, ctx, errors } = await recordPage(1280, REC.placesTable(), { id: "d_fx_places", outline });
  await p.goto(BASE + "#/d/d_fx_places");
  await p.locator("svg.rec-mapsvg polygon.hex").first().waitFor({ timeout: 20000 });
  assert.equal(await p.locator("svg.rec-mapsvg path.sg-area").count(), 2);
  assert.match(await p.locator("svg.rec-mapsvg").textContent(), /Outline: URA Master Plan 2019 planning areas/);
  await p.locator(".rec-views input[value=district]").check();
  await p.locator("#chart .axis-title", { hasText: /Number of records by postal district/ }).waitFor();
  assert.match(await p.locator("svg.chart").textContent(), /D01 Raffles Place/);
  assert.match(await p.locator("#note").textContent(), /districts with no records are not shown/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("record table screenshots at 1280 and 390 (only with SCREENSHOTS)", { skip: !process.env.SCREENSHOTS }, async () => {
  for (const width of [1280, 390]) {
    const { p, ctx } = await recordPage(width, BIG);
    for (const [v, wait] of [["", "svg.chart path"], ["duration", "svg.chart g.bar"], ["calendar", "svg.rec-cal"], ["cat-time", "svg.chart path"]]) {
      await p.goto(BASE + `#/d/d_fx_bankruptcy${v ? `?view=${v}` : ""}`);
      await p.locator(wait).first().waitFor({ timeout: 20000 });
      await p.waitForFunction(() => /latest 10,000/.test(document.querySelector("#note")?.textContent || ""), null, { timeout: 20000 });
      await p.locator(".panel").screenshot({ path: `${process.env.SCREENSHOTS}/prG-after-records-${v || "time"}-${width}.png` });
    }
    await ctx.close();
    const m = await recordPage(width, REC.placesTable(), { id: "d_fx_places" });
    await m.p.goto(BASE + "#/d/d_fx_places");
    await m.p.locator("svg.rec-mapsvg polygon.hex").first().waitFor({ timeout: 20000 });
    await m.p.locator(".panel").screenshot({ path: `${process.env.SCREENSHOTS}/prG-after-records-map-${width}.png` });
    await m.ctx.close();
  }
});

// ---- Story of the week: Poke the chart ----
const { storyOfWeek, spotlightFor, storyBySlug: storyBy, STORIES: ALL_STORIES } = await import("../src/stories.js");
/** Wait until the Poke card's open link names the given period. */
const pokeAt = (p, at) => p.waitForFunction((a) => new URLSearchParams((document.querySelector("#poke-open")?.getAttribute("href") || "").split("?")[1] || "").get("at") === a, at, { timeout: 15000 });
for (const [when, kind] of [["2026-12-04T12:00:00Z", "bubble"], ["2026-12-11T12:00:00Z", "bar race"], ["2027-02-24T12:00:00Z", "lines"]]) {
  test(`story of the week (${when.slice(0, 10)}, ${kind}): Poke the chart leads with it live, glides to its spotlight, opens the story there; no extra requests`, async () => {
    const { p, ctx, errors, api } = await storyPage();
    await p.clock.setFixedTime(new Date(when));
    const { story, week } = storyOfWeek(new Date(when));
    const sp = spotlightFor(storyBy(story.slug), JSON.parse(STORY[story.slug]));
    const storyReqs = [];
    p.on("request", (r) => { if (/\/stories\/[^/]+\.json/.test(r.url())) storyReqs.push(r.url()); });
    await p.goto(BASE);
    const card = p.locator("#story-week.poke");
    await card.locator("#poke-chart svg").first().waitFor({ timeout: 15000 });
    assert.match(await p.locator("#poke-k").textContent(), new RegExp(`Story of the week · week ${week}`));
    assert.equal(await p.locator("#poke-h").textContent(), story.title);
    assert.ok((await p.locator("#poke-hook").textContent()).includes(sp.hook), "hook from the story's facts");
    await pokeAt(p, sp.at);
    assert.equal(await p.locator("#poke-chart .period-out").textContent(), sp.at, "settles on the spotlight");
    const href = await p.locator("#poke-open").getAttribute("href");
    assert.equal(href.split("?")[0], `#/story/${story.slug}`);
    assert.deepEqual([...new URLSearchParams(href.split("?")[1])], [["at", sp.at]]);
    await fillShelf(p);
    assert.equal(new Set(storyReqs).size, storyReqs.length, "each story file fetched at most once (the card reuses it)");
    assert.equal(storyReqs.length, Object.keys(STORY).length, "after scrolling, every story was fetched exactly once");
    await p.locator("#poke-open").scrollIntoViewIfNeeded();
    await p.locator("#poke-open").click();
    await p.waitForURL(new RegExp(`#/story/${story.slug}`));
    const api0 = api();
    await p.locator("#story-spot:not([hidden])").waitFor({ timeout: 15000 });
    assert.ok((await p.locator("#story-spot").textContent()).includes(sp.hook));
    assert.equal(await p.locator("#story-chart .period-out").textContent(), sp.at, "opens at the spotlight period");
    await p.waitForTimeout(1200);
    assert.equal(await p.locator("#story-chart .period-out").textContent(), sp.at, "and stays paused there");
    const first = JSON.parse(STORY[story.slug]).periods[0];
    await p.getByRole("button", { name: `Play from ${first}` }).click();
    await p.waitForFunction((a) => document.querySelector("#story-chart .period-out").textContent !== a, sp.at, { timeout: 8000 });
    assert.equal(api(), api0, "the story page makes no API calls");
    assert.deepEqual(errors, []);
    await ctx.close();
  });
}
test("story ?at= with an unknown period falls back to the normal start", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce", only: ["household-income"] });
  await p.goto(BASE + "#/story/household-income?at=1850");
  await p.locator(".lines-svg .line-dot").first().waitFor({ state: "attached", timeout: 15000 });
  assert.equal(await p.locator("#story-spot").isHidden(), true);
  assert.equal(await p.locator(".period-out").textContent(), "2000");
  assert.match(await p.locator(".lines-svg .axis-label").nth(1).textContent(), /Gini coefficient .*axis does not start at 0/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("story of the week: if the week's story has no data in the build, the next one in rotation is shown", async () => {
  const when = "2026-12-04T12:00:00Z";
  const missing = storyOfWeek(new Date(when)).story.slug;
  const { p, ctx, errors } = await storyPage({ only: Object.keys(STORY).filter((k) => k !== missing) });
  await p.clock.setFixedTime(new Date(when));
  const next = storyOfWeek(new Date(when), undefined, (s) => s.slug !== missing).story;
  await p.goto(BASE);
  await p.locator("#poke-chart svg").first().waitFor({ timeout: 15000 });
  assert.equal(await p.locator("#poke-h").textContent(), next.title);
  assert.match(await p.locator("#poke-open").getAttribute("href"), new RegExp(`^#/story/${next.slug}\\?at=`));
  await fillShelf(p);
  assert.equal(await p.locator(`.story-card[data-slug="${missing}"]`).count(), 0, "missing story's card removed");
  // Shuffle skips the missing story too.
  for (let k = 0; k < 3; k++) {
    await p.locator("#poke-shuffle").click();
    await p.waitForFunction(() => !document.querySelector("#poke-shuffle").hasAttribute("aria-busy"));
    assert.notEqual(await p.locator("#poke-h").textContent(), storyBy(missing).title);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("Poke the chart (bubbles): tap to pin with a computed comparison, tap another to compare, quick picks, and the open link carries the pins", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce" });
  await p.clock.setFixedTime(new Date("2026-12-04T12:00:00Z")); // week 49: hdb-towns
  const d = JSON.parse(STORY["hdb-towns"]);
  await p.goto(BASE);
  await pokeAt(p, "2011 Q2");
  assert.match(await p.locator("#poke-detail").textContent(), /Tap a town in the chart to pin it/);
  const at = d.periods.indexOf("2011 Q2");
  const [a, b] = d.entities.filter((e) => e.values[at] && e.values[0]);
  await p.locator(`#poke-chart circle.bubble[data-id="${a.id}"]`).dispatchEvent("click");
  const ratio = a.values[at][0] / a.values[0][0];
  const want = `${ratio >= 9.95 ? Math.round(ratio) : ratio.toFixed(1)}× its ${d.periods[0]} level`;
  await p.waitForFunction((w) => document.querySelector("#poke-detail").textContent.includes(w), want);
  assert.match(await p.locator("#poke-detail").textContent(), new RegExp(`${a.label} · 2011 Q2`));
  assert.match(await p.locator("#poke-detail").textContent(), /Tap another town to compare/);
  assert.equal(await p.locator(".poke-pin").count(), 1);
  await p.locator(`#poke-chart circle.bubble[data-id="${b.id}"]`).dispatchEvent("click");
  const [hi, lo] = a.values[at][0] >= b.values[at][0] ? [a, b] : [b, a], r2 = hi.values[at][0] / lo.values[at][0];
  await p.waitForFunction((w) => document.querySelector(".poke-d-pair")?.textContent.includes(w), `${hi.label} is ${r2 >= 9.95 ? Math.round(r2) : r2.toFixed(1)}× ${lo.label}`);
  const href = await p.locator("#poke-open").getAttribute("href");
  assert.match(href, new RegExp(`^#/story/hdb-towns\\?at=2011\\+Q2&hl=`), href);
  // Unpin from its chip.
  await p.locator(`.poke-pin[data-id="${b.id}"]`).click();
  assert.equal(await p.locator(".poke-pin").count(), 1);
  // Biggest rise: the town whose resale price grew most, first figure to last; the chart goes to the end.
  const { biggestRise } = await import("../src/poke.js");
  const best = biggestRise(d.entities, (e, k) => e.values[k]?.[0] ?? null, d.periods.length, "S$").e;
  await p.locator('#poke-chips [data-pick="rise"]').click();
  await p.waitForFunction((l) => document.querySelector("#poke-chart .period-out").textContent === l, d.periods.at(-1));
  assert.deepEqual(await p.locator(".poke-pin").evaluateAll((bs) => bs.map((x) => x.dataset.id)), [best.id]);
  // Find a town: pins it alongside.
  await p.locator("#poke-find").selectOption(a.id);
  assert.deepEqual(await p.locator(".poke-pin").evaluateAll((bs) => bs.map((x) => x.dataset.id)), [best.id, a.id]);
  // Top now: the highest resale price in the period shown.
  await p.locator('#poke-chips [data-pick="top"]').click();
  const last = d.periods.length - 1, top = d.entities.filter((e) => e.values[last]).sort((x, y) => y.values[last][0] - x.values[last][0])[0];
  assert.deepEqual(await p.locator(".poke-pin").evaluateAll((bs) => bs.map((x) => x.dataset.id)), [top.id]);
  // The open link lands on the story with the same highlight.
  await p.locator("#poke-open").click();
  await p.waitForURL(/#\/story\/hdb-towns\?/);
  await p.locator("#story-chart .hl-chip").first().waitFor({ timeout: 15000 });
  assert.match(await p.locator("#story-chart .hl-chips").textContent(), new RegExp(top.label));
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("Poke the chart (bar race): tap a bar to pin it, with its rank and a computed comparison; Shuffle swaps in the next story", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce" });
  await p.clock.setFixedTime(new Date("2026-12-11T12:00:00Z")); // week 50: visitors-recovery
  const d = JSON.parse(STORY["visitors-recovery"]);
  await p.goto(BASE);
  const sp = spotlightFor(storyBy("visitors-recovery"), d);
  await pokeAt(p, sp.at);
  const row = p.locator("#poke-chart .race-row[visibility=visible]").first();
  const id = await row.getAttribute("data-id");
  await row.dispatchEvent("click");
  await p.waitForFunction((i) => document.querySelector(`#poke-chart .race-row[data-id="${i}"]`).classList.contains("pinned"), id);
  const txt = await p.locator("#poke-detail").textContent();
  assert.match(txt, /Visitors: .* · #\d+ of \d+/, txt);
  assert.match(txt, new RegExp(`its ${d.periods[0]} level`));
  // Shuffle: the next story in the rotation, announced, with its own chart.
  const order = (await import("../src/poke.js")).pokeOrder(storyBy("visitors-recovery"));
  await p.locator("#poke-shuffle").click();
  await p.waitForFunction((t) => document.querySelector("#poke-h").textContent === t, order[1].story.title);
  assert.match(await p.locator("#poke-k").textContent(), /^Poke the chart · Shuffled/);
  assert.equal(await p.locator("#poke-live").textContent(), `Now showing: ${order[1].story.title}`);
  await p.locator("#poke-chart svg").first().waitFor();
  assert.deepEqual(errors, []);
  await ctx.close();
});

// ---- Batch A: trade bubble, industry race views, topic pages ----
test("story trade-partners: log-log bubbles by partner, balanced-trade line, region legend, no subtotal bubbles", async () => {
  const { p, ctx, errors, api } = await storyPage({ reducedMotion: "reduce", only: ["trade-partners"] });
  await p.goto(BASE + "#/story/trade-partners");
  await p.locator(".bubble-plot circle").first().waitFor({ state: "attached", timeout: 15000 });
  assert.match(await p.locator(".axis-label").first().textContent(), /Exports to the partner \(S\$ billion\) · log scale/);
  assert.match(await p.locator(".guides").textContent(), /Balanced trade/);
  assert.ok(await p.locator(".group-legend .legend-item").count() >= 4);
  await p.locator(".bubble-plot").focus(); await p.keyboard.press("End");
  assert.equal(await p.locator(".period-out").textContent(), "2025");
  assert.match(await p.locator("#story-narrative").textContent(), /China overtook the United States in 2008/);
  const names = await p.locator(".bubble-table th[scope=row]").allTextContents();
  assert.ok(names.length >= 10 && !names.some((n) => /total|^asia$|others/i.test(n)), names.join(","));
  assert.equal(api(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("story industries: value and % of GDP views on one race; sector legend", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce", only: ["industries"] });
  await p.goto(BASE + "#/story/industries");
  await p.locator(".race-row").first().waitFor({ state: "attached", timeout: 15000 });
  assert.match(await p.locator(".axis-label").textContent(), /Value added in the year \(S\$ billion, nominal\)/);
  await p.getByRole("radio", { name: "% of GDP" }).check();
  await p.locator(".story-plot").focus(); await p.keyboard.press("End");
  assert.match(await p.locator(".axis-label").textContent(), /Share of GDP/);
  assert.match(await p.locator(".race-svg").textContent(), /\d+\.\d%/);
  assert.deepEqual(await p.locator(".race-legend .legend-item").allTextContents(), ["Goods-producing", "Services-producing", "Ownership of dwellings"]);
  assert.match(await p.locator(".race-table thead").textContent(), /Industry.*Value added.*% of GDP/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
const SPARKS = { builtAt: "2026-12-04", sparks: {
  d_fx_cpi_wide: { label: "CPI", from: "2015 Q1", to: "2026 Q2", points: [90, 92, 95, 99, 101, 104, 108] },
  d_fx_employment: { label: "Employment", from: "2015", to: "2025", points: [5, 7, 3, 9, 4, 6] },
  d_fx_resale_monthly: { label: "Resale", from: "Jan 2020", to: "Jun 2026", points: [400, 420, 470, 520, 560, 590] },
  d_fx_rainfall: { label: "Rain", from: "Jan 2020", to: "Jun 2026", points: [200, 150, 260, 90, 300, 180] },
} };
test("topic pages: tiles with sparkline mosaics, a topic's stories and sparkline grid; no API row calls", async () => {
  const { p, ctx, errors } = await page(1280);
  await p.route("**/sparks.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(SPARKS) }));
  rowCalls.length = 0;
  await p.goto(BASE + "#/topics");
  await p.locator(".topic-tile").first().waitFor({ timeout: 15000 });
  const labels = await p.locator(".topic-tile .tile-label").allTextContents();
  assert.ok(labels.includes("Economy & trade") && labels.includes("Housing & property"), labels.join(","));
  assert.ok(await p.locator(".topic-tile .mosaic svg.spark").count() >= 3);
  await p.locator(".topic-tile", { hasText: "Economy & trade" }).click();
  await p.waitForURL(/#\/topic\/economy/);
  await p.locator("#tp-grid .card").first().waitFor({ timeout: 15000 });
  assert.match(await p.locator(".tp-stories").textContent(), /Who Singapore trades with.*What Singapore makes/s);
  assert.match(await p.locator("#tp-more a").getAttribute("href"), /#\/explore\?topic=economy/);
  assert.equal(rowCalls.length, 0, "topic pages fetch no rows");
  await p.goto(BASE + "#/topic/nope");
  await p.getByText("No such topic").waitFor();
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("home links to topics", async () => {
  const { p, ctx } = await page(1280);
  await p.goto(BASE);
  await p.getByRole("link", { name: "Browse by topic" }).click();
  await p.waitForURL(/#\/topics$/);
  await ctx.close();
});
test("topic screenshots at 1280 and 390 (only with SCREENSHOTS)", { skip: !process.env.SCREENSHOTS }, async () => {
  for (const width of [1280, 390]) {
    const { p, ctx } = await page(width);
    await p.route("**/sparks.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(SPARKS) }));
    await p.goto(BASE + "#/topics");
    await p.locator(".topic-tile svg.spark").first().waitFor({ timeout: 15000 });
    await p.screenshot({ path: `${process.env.SCREENSHOTS}/prH-after-topics-${width}.png`, fullPage: true });
    await p.goto(BASE + "#/topic/economy");
    await p.locator("#tp-grid .card").first().waitFor({ timeout: 15000 });
    await p.screenshot({ path: `${process.env.SCREENSHOTS}/prH-after-topic-economy-${width}.png`, fullPage: true });
    await ctx.close();
  }
});
test("a pivot table with years as columns charts as lines, not as a record table", async () => {
  const years = [...Array(34)].map((_, i) => String(1992 + i));
  const rows = ["Bankruptcy Applications", "Bankruptcy Orders Made", "Discharges"].map((l, i) => ({ _id: i + 1, DataSeries: l, ...Object.fromEntries(years.map((y, k) => [y, String(1000 + i * 300 + k * 10)])) }));
  const { p, ctx, errors } = await page(1280);
  await p.route("https://data.gov.sg/api/action/**", (r) => r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" },
    body: JSON.stringify({ success: true, result: { fields: [{ id: "_id" }, { id: "DataSeries" }, ...years.map((y) => ({ id: y }))], records: rows, total: 3 } }) }));
  await p.goto(BASE + "#/d/d_fx_pivot");
  await p.locator("svg.chart path").first().waitFor({ timeout: 15000 });
  assert.equal(await p.locator(".legend li").count(), 3);
  assert.equal(await p.locator(".rec-views").count(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

// ---- Batch B ----
test("story area-ageing: planning-area bubbles of 65+ vs under-15 shares, region legend", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce", only: ["area-ageing"] });
  await p.goto(BASE + "#/story/area-ageing");
  await p.locator(".bubble-plot circle").first().waitFor({ state: "attached", timeout: 15000 });
  assert.match(await p.locator(".axis-label").first().textContent(), /Residents aged 65 and over \(% of residents\)/);
  assert.match(await p.locator(".guides").textContent(), /65\+ = under-15/);
  assert.ok(await p.locator(".group-legend .legend-item").count() >= 4);
  assert.match(await p.locator("#story-narrative").textContent(), /The oldest area in 2025 was Outram/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("story prices: falling prices draw left of a zero line", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce", only: ["prices"] });
  await p.goto(BASE + "#/story/prices");
  await p.locator(".race-row").first().waitFor({ state: "attached", timeout: 15000 });
  await p.locator(".race-svg .zero-line").waitFor({ state: "attached" });
  assert.match(await p.locator(".axis-label").textContent(), /Change in prices from the year before/);
  await p.getByRole("radio", { name: "Index" }).check();
  assert.match(await p.locator(".axis-label").textContent(), /2024 = 100/);
  assert.deepEqual(errors, []);
  await ctx.close();
});
const MOVE_SPARKS = (() => {
  const base = [...Array(24)].map((_, i) => 100 + (i % 3));
  return { builtAt: "2026-12-04", sparks: {
    d_fx_cpi_wide: { label: "All items", from: "2020 Q1", to: "2026 Q2", points: [...base, 130] },
    d_fx_rail_ridership: { label: "Daily ridership", from: "Jan 2025", to: "Nov 2026", points: [...base, 112] },
    d_fx_rainfall: { label: "Rainfall", from: "Jan 2025", to: "Nov 2026", points: [...base, 101] },
    d_fx_employment: { label: "Employment", from: "2000", to: "2009", points: [...base, 300] },
  } };
})();
test("home: Biggest moves ranks by how unusual the latest change is; 'Updated this week' filters; topic tiles", async () => {
  const { p, ctx, errors } = await page(1280);
  await p.clock.setFixedTime(new Date("2026-12-04T12:00:00Z"));
  await p.route("**/sparks.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(MOVE_SPARKS) }));
  await p.goto(BASE);
  await p.locator(".move-card").first().waitFor({ timeout: 15000 });
  const titles = await p.locator(".move-card .move-title").allTextContents();
  assert.equal(titles.length, 2, titles.join(" | "));
  assert.match(titles[0], /Consumer price index/);
  assert.match(await p.locator(".move-card").first().textContent(), /up 2\d(\.\d)?% to 2026 Q2.*largest change in its last 24 steps/s);
  assert.equal(await p.locator(".move-spark .now").count(), 2);
  await p.getByRole("radio", { name: "Updated this week" }).check();
  await p.waitForFunction(() => !document.querySelector(".move-card") || document.querySelectorAll(".move-card").length < 2, null, { timeout: 5000 });
  assert.ok(await p.locator("#moves .topic-tile").count() >= 3);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("Batch B screenshots (only with SCREENSHOTS)", { skip: !process.env.SCREENSHOTS }, async () => {
  for (const width of [1280, 390]) {
    const { p, ctx } = await page(width);
    await p.clock.setFixedTime(new Date("2026-12-04T12:00:00Z"));
    await p.route("**/sparks.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify(MOVE_SPARKS) }));
    await p.goto(BASE);
    await p.locator(".move-card").first().waitFor({ timeout: 15000 });
    await p.locator("#moves").screenshot({ path: `${process.env.SCREENSHOTS}/prI-after-moves-${width}.png` });
    await ctx.close();
  }
});

test("home story shelf loads thumbnails lazily: only cards near the viewport fetch their data", async () => {
  const { p, ctx, errors } = await storyPage({ width: 1280 });
  const reqs = [];
  p.on("request", (r) => { if (/\/stories\/[^/]+\.json/.test(r.url())) reqs.push(r.url()); });
  await p.goto(BASE);
  await p.locator("#poke-chart svg").first().waitFor({ timeout: 15000 });
  await p.waitForTimeout(800);
  assert.ok(reqs.length < Object.keys(STORY).length, `fetched ${reqs.length} of ${Object.keys(STORY).length} before scrolling`);
  await fillShelf(p);
  assert.equal(new Set(reqs).size, Object.keys(STORY).length);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("home: Poke the chart starts on the first screen and is large; hero takes little of it; no overflow", async () => {
  for (const [w, h] of [[1280, 800], [390, 844], [360, 740]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, reducedMotion: "reduce", ...(w < 500 ? { hasTouch: true, isMobile: true } : {}) });
    const p = await ctx.newPage();
    await p.clock.setFixedTime(new Date("2026-12-04T12:00:00Z"));
    await p.route("**/stories/*.json", (r) => { const s = new URL(r.request().url()).pathname.split("/").pop().replace(/\.json$/, ""); return STORY[s] ? r.fulfill({ contentType: "application/json", body: STORY[s] }) : r.fulfill({ status: 404, body: "" }); });
    await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
    await p.route(/data\.gov\.sg/, (r) => r.fulfill({ status: 404, body: "{}" }));
    await p.goto(BASE);
    await p.locator("#poke-chart svg").first().waitFor({ timeout: 15000 });
    const m = await p.evaluate(() => ({ hero: document.querySelector(".hero").getBoundingClientRect(), chart: document.querySelector("#poke-chart .bubble-plot svg").getBoundingClientRect(), card: document.querySelector("#story-week").getBoundingClientRect(), range: document.querySelector("#poke-chart input[type=range]").getBoundingClientRect(), over: document.documentElement.scrollWidth - document.documentElement.clientWidth }));
    assert.equal(await p.locator(".hero h1").textContent(), "Singapore: by the numbers");
    assert.equal(await p.locator("#agency").count(), 0, "agency filter lives in Explore");
    assert.equal(m.over, 0, `${w}: no sideways scroll`);
    assert.ok(m.range.bottom <= h, `${w}: the timeline is on the first screen (${Math.round(m.range.bottom)} of ${h})`);
    assert.ok(m.chart.top <= (w >= 1000 ? h * 0.8 : h - 80), `${w}: the chart starts on the first screen (top ${Math.round(m.chart.top)} of ${h})`);
    if (w >= 1000) assert.ok(m.hero.height <= h * 0.25, `hero (tagline + controls + status) is ${Math.round(m.hero.height)}px of ${h}`);
    assert.ok(m.chart.width >= m.card.width * 0.8, `${w}: chart is ${Math.round((m.chart.width / m.card.width) * 100)}% of the card`);
    await ctx.close();
  }
});
// ---- home motion ----
const thumbLabel = (p, sel) => p.locator(`${sel} .thumb-label`).first().textContent();
test("home motion: card thumbnails play while visible, stay still offscreen, and scrub under the pointer", async () => {
  const { p, ctx, errors } = await storyPage({ width: 1280 });
  await p.clock.setFixedTime(new Date("2026-12-04T12:00:00Z"));
  await p.goto(BASE);
  const first = '.story-card[data-slug="visitors-recovery"] .story-thumb';
  await p.locator(`${first} svg`).waitFor({ timeout: 15000 });
  await p.locator(first).scrollIntoViewIfNeeded();
  const a = await thumbLabel(p, first);
  await p.waitForTimeout(900);
  const b = await thumbLabel(p, first);
  assert.notEqual(a, b, `visible thumbnail animates (${a} -> ${b})`);
  // Pointer scrub: far left is the first period.
  const box = await p.locator(first).boundingBox();
  await p.mouse.move(box.x + 0.5, box.y + box.height / 2);
  assert.equal(await thumbLabel(p, first), "Jan 2008");
  await p.mouse.move(box.x + box.width - 0.5, box.y + box.height / 2);
  assert.equal(await thumbLabel(p, first), "Jun 2026");
  // A loaded card scrolled far offscreen doesn't redraw.
  await p.mouse.move(0, 0);
  await p.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await p.waitForTimeout(300);
  const c = await thumbLabel(p, first);
  await p.waitForTimeout(900);
  assert.equal(await thumbLabel(p, first), c, "offscreen thumbnail is paused");
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("home motion: reduced motion shows static end states and no reveal transitions", async () => {
  const { p, ctx, errors } = await storyPage({ width: 1280, reducedMotion: "reduce" });
  await p.clock.setFixedTime(new Date("2026-12-04T12:00:00Z"));
  await p.goto(BASE);
  const sel = '.story-card[data-slug="visitors-recovery"] .story-thumb';
  await p.locator(`${sel} svg`).waitFor({ timeout: 15000 });
  assert.equal(await thumbLabel(p, sel), "Jun 2026", "last period, as before");
  await p.waitForTimeout(800);
  assert.equal(await thumbLabel(p, sel), "Jun 2026", "and it doesn't move");
  assert.equal(await p.locator("#poke-chart .period-out").textContent(), "2011 Q2", "Poke opens on its spotlight at once");
  // Scrubbing jumps (no easing) under reduced motion.
  await p.locator("#poke-chart .bubble-plot").focus();
  await p.keyboard.press("ArrowLeft");
  assert.equal(await p.locator("#poke-chart .period-out").textContent(), "2011 Q1");
  // Shuffle swaps at once, without the cross-fade.
  await p.locator("#poke-shuffle").click();
  await p.waitForFunction(() => !document.querySelector("#poke-shuffle").hasAttribute("aria-busy"));
  assert.equal(await p.locator("#poke-stage").evaluate((el) => getComputedStyle(el).transitionDuration), "0s");
  const op = await p.locator(".story-card").first().evaluate((el) => getComputedStyle(el).opacity);
  assert.equal(op, "1");
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("home motion: Poke glides calmly into its spotlight, and arrow keys and the slider ease the chart (no jumps)", async () => {
  const { p, ctx, errors } = await storyPage({ width: 1280 });
  await p.clock.setFixedTime(new Date("2026-12-04T12:00:00Z"));
  const d = JSON.parse(STORY["hdb-towns"]);
  await p.addInitScript(() => {
    // Record every period the Poke chart shows, and the largest jump of a bubble between frames.
    window.__seen = []; window.__jump = 0;
    const tick = () => {
      const out = document.querySelector("#poke-chart .period-out");
      if (out && window.__seen.at(-1) !== out.textContent) window.__seen.push(out.textContent);
      const c = document.querySelector(`#poke-chart circle.bubble[data-id="${window.__id || "ANGMOKIO"}"]`);
      if (c) { const x = +c.getAttribute("cx"), y = +c.getAttribute("cy"); if (window.__c && window.__track) window.__jump = Math.max(window.__jump, Math.hypot(x - window.__c[0], y - window.__c[1])); window.__c = [x, y]; }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await p.goto(BASE);
  await pokeAt(p, "2011 Q2");
  await p.waitForFunction(() => window.__seen.at(-1) === "2011 Q2"); // the recorder samples once a frame
  const seen = await p.evaluate(() => window.__seen);
  const at = d.periods.indexOf("2011 Q2");
  assert.ok(seen.length >= 4 && d.periods.indexOf(seen[0]) < at, `started before the spotlight and passed through periods: ${seen.join(", ")}`);
  assert.equal(seen.at(-1), "2011 Q2");
  // Arrow keys ease one period at a time.
  await p.locator("#poke-chart .bubble-plot").focus();
  await p.keyboard.press("ArrowLeft");
  await p.waitForFunction(() => document.querySelector("#poke-chart .period-out").textContent === "2011 Q1");
  await p.keyboard.press("ArrowRight");
  await p.waitForFunction(() => document.querySelector("#poke-chart .period-out").textContent === "2011 Q2");
  // A big slider jump eases over several frames: bubbles never leap across the chart in one frame.
  await p.evaluate(() => { window.__seen = []; window.__jump = 0; window.__track = true; });
  await p.locator("#poke-chart input[type=range]").evaluate((r, v) => { r.value = String(v); r.dispatchEvent(new Event("input", { bubbles: true })); }, d.periods.length - 1);
  assert.equal(await p.locator("#poke-chart input[type=range]").inputValue(), String(d.periods.length - 1), "the knob stays where it was dropped");
  await p.waitForFunction((l) => document.querySelector("#poke-chart .period-out").textContent === l, d.periods.at(-1));
  const s2 = await p.evaluate(() => ({ seen: window.__seen, jump: window.__jump, w: document.querySelector("#poke-chart svg").getBoundingClientRect().width }));
  assert.ok(s2.seen.length >= 6, `glided through periods: ${s2.seen.length}`);
  assert.ok(s2.jump < s2.w * 0.06, `largest bubble step in one frame: ${s2.jump.toFixed(1)} px of a ${Math.round(s2.w)} px chart`);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("explored thread: counts stories this device opened, suggests the next, marks cards, and forgets on request; stored locally only", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce" });
  await p.clock.setFixedTime(new Date("2026-12-04T12:00:00Z"));
  const posts = [];
  p.on("request", (r) => { if (r.method() !== "GET") posts.push(r.url()); });
  await p.goto(BASE);
  const home = p.locator("#thread-home");
  await home.waitFor();
  assert.match(await home.textContent(), new RegExp(`${ALL_STORIES.length} stories to explore`));
  assert.match(await home.textContent(), new RegExp(`Start with: ${ALL_STORIES[0].title}`));
  assert.match(await home.textContent(), /Kept on this device only/);
  await p.goto("about:blank");
  await p.goto(BASE + "#/story/coe");
  await p.locator("#thread-story:not([hidden])").waitFor({ timeout: 15000 });
  assert.match(await p.locator("#thread-story").textContent(), new RegExp(`You've explored 1 of ${ALL_STORIES.length} stories`));
  const ci = ALL_STORIES.findIndex((s) => s.slug === "coe");
  assert.match(await p.locator("#thread-story .thread-next").textContent(), new RegExp(`Next: ${ALL_STORIES[ci + 1].title}`));
  assert.equal(await p.locator("#thread-story .thread-dots i.on").count(), 1);
  assert.equal(await p.locator("#thread-story .thread-dots i.cur").count(), 1);
  assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem("sgraphs.explored"))), ["coe"], "only story slugs, in this browser");
  await p.goto("about:blank");
  await p.goto(BASE);
  await p.locator('.story-card.seen[data-slug="coe"]').waitFor({ timeout: 15000 });
  assert.match(await home.textContent(), new RegExp(`You've explored 1 of ${ALL_STORIES.length}`));
  assert.match(await p.locator('.story-card[data-slug="coe"] .eyebrow').evaluate((el) => getComputedStyle(el, "::after").content), /Explored/);
  await home.getByRole("button", { name: /Forget/ }).click();
  assert.match(await home.textContent(), new RegExp(`${ALL_STORIES.length} stories to explore`));
  assert.equal(await p.evaluate(() => localStorage.getItem("sgraphs.explored")), null);
  assert.equal(await p.locator(".story-card.seen").count(), 0);
  assert.deepEqual(posts, [], "nothing is sent anywhere");
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("story page scrubbing: dragging the slider eases the chart through the periods between; reduced motion jumps", async () => {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const { p, ctx, errors } = await storyPage({ reducedMotion, only: ["visitors-recovery"] });
    await p.goto(BASE + "#/story/visitors-recovery?at=Jan%202008");
    await p.locator("#story-chart .race-row").first().waitFor({ state: "attached", timeout: 15000 });
    await p.evaluate(() => { window.__seen = []; const out = document.querySelector("#story-chart .period-out"); new MutationObserver(() => window.__seen.push(out.textContent)).observe(out, { childList: true, characterData: true, subtree: true }); });
    await p.locator("#story-chart input[type=range]").evaluate((r) => { r.value = "40"; r.dispatchEvent(new Event("input", { bubbles: true })); });
    const want = JSON.parse(STORY["visitors-recovery"]).periods[40];
    await p.waitForFunction((l) => document.querySelector("#story-chart .period-out").textContent === l, want);
    await p.waitForTimeout(300);
    const seen = await p.evaluate(() => [...new Set(window.__seen)]);
    if (reducedMotion === "reduce") assert.deepEqual(seen, [want], "jumps straight there");
    else assert.ok(seen.length >= 5 && seen.at(-1) === want, `eased through ${seen.length} periods`);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

// ---- story walk-through (scrollytelling) ----
/** Record every period the chart shows (its period readout) from now on. */
const watchPeriods = (p) => p.evaluate(() => {
  window.__seen = [];
  const out = document.querySelector("#story-chart .period-out");
  new MutationObserver(() => window.__seen.push(out.textContent)).observe(out, { childList: true, characterData: true, subtree: true });
});
const centreStep = (p, i) => p.locator(`.step[data-i="${i}"]`).evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight / 2 + el.offsetHeight / 2));

test("walk-through (wide): sticky chart, steps scroll beside it and glide the chart to each moment", async () => {
  const { p, ctx, errors } = await storyPage({ only: ["visitors-recovery"] });
  await p.goto(BASE + "#/story/visitors-recovery");
  await p.locator(".scrolly.vertical .step.intro.active").waitFor();
  const { STORIES, momentsFor } = await import("../src/stories.js");
  const m = momentsFor(STORIES.find((s) => s.slug === "visitors-recovery"), JSON.parse(STORY["visitors-recovery"]));
  assert.equal(await p.locator(".step[data-i]").count(), m.length);
  assert.equal(await p.locator(".steps").getAttribute("aria-label"), `Walk-through: ${m.length} moments`);
  await watchPeriods(p);
  await centreStep(p, 1);
  await p.waitForFunction((at) => document.querySelector("#story-chart .period-out").textContent === at, m[1].at, { timeout: 5000 });
  assert.equal(await p.locator(".step.active").getAttribute("aria-current"), "step");
  assert.match(await p.locator(".step.active").textContent(), new RegExp(m[1].at));
  // It glided: periods between the two moments were drawn on the way.
  const seen = await p.evaluate(() => [...new Set(window.__seen)]);
  assert.ok(seen.length > 3, `glided through ${seen.length} periods`);
  // The chart stays put (sticky) while the steps scroll.
  const top1 = await p.locator(".scrolly-chart").evaluate((el) => el.getBoundingClientRect().top);
  await centreStep(p, 2);
  await p.waitForFunction((at) => document.querySelector("#story-chart .period-out").textContent === at, m[2].at, { timeout: 5000 });
  assert.equal(Math.round(await p.locator(".scrolly-chart").evaluate((el) => el.getBoundingClientRect().top)), Math.round(top1));
  // The last card hands the chart back: it sets nothing, and its button plays from the start.
  await p.locator(".step.end").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - innerHeight / 2 + 40));
  await p.locator(".step.end.active").waitFor();
  // Let the card finish sliding in: Playwright re-scrolls a moving target before clicking, which
  // would move a different step to the middle of the screen.
  await p.waitForFunction(() => document.querySelector(".step.end .step-card").getAnimations().length === 0);
  await p.getByRole("button", { name: /Watch it all from Jan 2008/ }).click();
  await p.waitForFunction(() => document.querySelector("#story-chart .play").getAttribute("aria-pressed") === "true");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("walk-through (390): a docked rail of moments under the chart; buttons and swipes set the period", async () => {
  const { p, ctx, errors } = await storyPage({ width: 390, only: ["hdb-towns"] });
  await p.goto(BASE + "#/story/hdb-towns");
  await p.locator(".scrolly.rail .step.intro.active").waitFor();
  const { STORIES, momentsFor } = await import("../src/stories.js");
  const m = momentsFor(STORIES[0], JSON.parse(STORY["hdb-towns"]));
  await p.locator(".scrolly-chart").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 70));
  // Docked: the rail sits at the bottom of the screen while the chart is in view.
  const dock = await p.locator(".rail-dock").boundingBox();
  assert.ok(Math.abs(dock.y + dock.height - 900) < 2, `dock bottom ${dock.y + dock.height}`);
  await p.getByRole("button", { name: "Next moment" }).click();
  await p.waitForFunction((at) => document.querySelector("#story-chart .bubble-controls output, #story-chart .period-out")?.textContent === at, m[0].at, { timeout: 5000 }).catch(() => {});
  await p.waitForFunction((i) => Number(document.querySelector(".bubble-controls input[type=range]").value) === i, m[0].index, { timeout: 5000 });
  assert.equal(await p.locator(".rail-pos").textContent(), `1 / ${m.length}`);
  // Swipe to the next card.
  await p.locator(".steps").evaluate((ol) => { const li = ol.querySelector('.step[data-i="1"]'); ol.scrollTo({ left: li.offsetLeft - (ol.clientWidth - li.offsetWidth) / 2 }); });
  await p.waitForFunction((i) => Number(document.querySelector(".bubble-controls input[type=range]").value) === i, m[1].index, { timeout: 5000 });
  assert.equal(await p.getByRole("button", { name: "Previous moment" }).isDisabled(), false);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("walk-through: reduced motion jumps straight to each moment; touching the chart stops a glide", async () => {
  {
    const { p, ctx } = await storyPage({ reducedMotion: "reduce", only: ["visitors-recovery"] });
    await p.goto(BASE + "#/story/visitors-recovery");
    await p.locator(".scrolly.vertical .step.intro.active").waitFor();
    const before = await p.locator("#story-chart .period-out").textContent();
    await watchPeriods(p);
    await centreStep(p, 1);
    await p.locator('.step[data-i="1"].active').waitFor();
    await p.waitForTimeout(600);
    const seen = await p.evaluate(() => [...new Set(window.__seen)]);
    const target = await p.locator('.step[data-i="1"] .step-at').textContent();
    assert.deepEqual(seen.filter((x) => x !== before), [target], "no in-between periods");
    // The cards don't slide either.
    assert.equal(await p.locator('.step[data-i="0"] .step-card').evaluate((el) => getComputedStyle(el).transform), "none");
    await ctx.close();
  }
  {
    const { p, ctx } = await storyPage({ only: ["coe"] });
    await p.goto(BASE + "#/story/coe");
    await p.locator(".scrolly.vertical .step.intro.active").waitFor();
    await p.locator("#story-chart .story-plot").focus();
    await centreStep(p, 1);
    await p.locator('.step[data-i="1"].active').waitFor();
    await p.waitForTimeout(150);
    await p.keyboard.press("ArrowLeft"); // the reader takes over mid-glide (and eases one period back)
    await p.waitForTimeout(500);
    const a = await p.locator("#story-chart .period-out").textContent();
    await p.waitForTimeout(700);
    assert.equal(await p.locator("#story-chart .period-out").textContent(), a, "glide stopped");
    await ctx.close();
  }
});

test("walk-through recordings at 1280 and 390 (only with SCREENSHOTS)", { skip: !process.env.SCREENSHOTS }, async () => {
  for (const width of [1280, 390]) {
    const { p, ctx } = await storyPage({ width, only: ["visitors-recovery"] });
    await p.goto(BASE + "#/story/visitors-recovery");
    await p.locator(".scrolly .step.intro.active").waitFor();
    if (width > 500) await centreStep(p, 1);
    else { await p.locator(".scrolly-chart").evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 70)); await p.getByRole("button", { name: "Next moment" }).click(); await p.getByRole("button", { name: "Next moment" }).click(); }
    await p.waitForTimeout(1800);
    await p.screenshot({ path: `${process.env.SCREENSHOTS}/prN-walkthrough-${width}.png` });
    await ctx.close();
  }
});

// ---- exploration hooks ----
test("dataset page: 'You might also like' lists related datasets and the topic's stories", async () => {
  const { p, ctx, errors } = await explorePage();
  await p.goto(BASE + "#/d/d_syn0001");
  const box = p.locator("#related");
  await box.locator(".related-list .card").first().waitFor({ timeout: 15000 });
  assert.equal(await box.locator("h2").textContent(), "You might also like");
  const hrefs = await box.locator(".related-list .card").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  assert.ok(hrefs.length >= 2 && hrefs.length <= 4, hrefs.join());
  assert.ok(hrefs.every((h) => /^#\/d\/d_syn\d+$/.test(h) && h !== "#/d/d_syn0001"), hrefs.join());
  // Housing topic: its stories are offered too.
  assert.ok(await box.getByRole("link", { name: "HDB towns, priced and rented" }).count());
  await box.locator(".related-list .card").first().click();
  await p.waitForURL((u) => String(u).endsWith(hrefs[0]));
  await p.locator("#related .related-list .card").first().waitFor({ timeout: 15000 });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("story page: 'Explore the data behind this story' links each source dataset and the topic", async () => {
  const { p, ctx, errors } = await storyPage({ only: ["throughput"] });
  await p.goto(BASE + "#/story/throughput");
  const box = p.locator("#story-data");
  await box.locator(".card").first().waitFor({ timeout: 15000 });
  const d = JSON.parse(STORY.throughput);
  const hrefs = await box.locator(".card").evaluateAll((as) => as.map((a) => a.getAttribute("href")));
  assert.deepEqual(hrefs, d.sources.map((s) => `#/d/${s.id}`));
  assert.equal(await box.getByRole("link", { name: /More on transport/ }).getAttribute("href"), "#/topic/transport");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("surprise me: a reel of titles lands on the pick; the landing page offers another; reduced motion goes straight there", async () => {
  {
    const { p, ctx, errors } = await explorePage();
    await p.goto(BASE);
    await p.getByText(/chartable datasets from/).waitFor({ timeout: 15000 });
    await p.getByRole("button", { name: /Surprise me/ }).click();
    const reel = p.locator(".surprise-reel");
    await reel.waitFor();
    assert.equal(await reel.getAttribute("aria-hidden"), "true");
    const first = await reel.textContent();
    await p.waitForURL(/#\/d\//);
    const id = p.url().split("#/d/")[1];
    assert.ok(first.length > 3);
    // The reel landed on the dataset it opened.
    await p.getByRole("button", { name: /Another surprise/ }).click();
    await p.waitForURL((u) => /#\/d\//.test(String(u)) && !String(u).endsWith(id));
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  {
    const { p, ctx } = await explorePage();
    await p.emulateMedia({ reducedMotion: "reduce" });
    await p.goto(BASE);
    await p.getByText(/chartable datasets from/).waitFor({ timeout: 15000 });
    await p.getByRole("button", { name: /Surprise me/ }).click();
    await p.waitForURL(/#\/d\//, { timeout: 500 });
    assert.equal(await p.locator(".surprise-reel").count(), 0);
    await ctx.close();
  }
});

test("home: the empty search box cycles example searches; reduced motion shows one", async () => {
  const { p, ctx } = await page(1280);
  await p.clock.install();
  await p.goto(BASE);
  const q = p.locator("#q");
  const ph0 = await q.getAttribute("placeholder");
  await p.clock.runFor(2700);
  const ph1 = await q.getAttribute("placeholder");
  await p.clock.runFor(2700);
  const ph2 = await q.getAttribute("placeholder");
  assert.match(ph1, /^Try “.+”$/); assert.notEqual(ph1, ph0); assert.notEqual(ph2, ph1);
  await q.fill("rain");
  await p.clock.runFor(2700);
  assert.equal(await q.getAttribute("placeholder"), ph2, "no cycling while typing");
  await ctx.close();
  const r = await page(1280);
  await r.p.emulateMedia({ reducedMotion: "reduce" });
  await r.p.goto(BASE);
  assert.match(await r.p.locator("#q").getAttribute("placeholder"), /e\.g\. “rainfall”/);
  await r.ctx.close();
});

test("page changes cross-fade with view transitions; parameter-only changes and reduced motion don't", async () => {
  const run = async (reducedMotion) => {
    const { p, ctx, errors } = await storyPage({ reducedMotion });
    await p.addInitScript(() => { window.__vt = 0; const o = document.startViewTransition?.bind(document); if (o) document.startViewTransition = (cb) => { window.__vt++; return o(cb); }; });
    await p.goto(BASE);
    await p.evaluate(() => { location.hash = "#/story/hdb-towns"; });
    await p.locator("#story-title").waitFor();
    await p.evaluate(() => { location.hash = "#/explore"; });
    await p.locator("#ex-title").waitFor();
    await p.evaluate(() => { location.hash = "#/explore?q=rain"; });
    await p.waitForTimeout(300);
    const n = await p.evaluate(() => window.__vt);
    assert.deepEqual(errors, []);
    await ctx.close();
    return n;
  };
  assert.equal(await run("no-preference"), 2);
  assert.equal(await run("reduce"), 0);
});

// ---- sharing a moment; Keep exploring ----
test("?step=N opens a story at that moment, no glide; the URL follows the reader's step", async () => {
  const { STORIES, momentsFor } = await import("../src/stories.js");
  const m = momentsFor(STORIES.find((s) => s.slug === "visitors-recovery"), JSON.parse(STORY["visitors-recovery"]));
  for (const width of [1280, 390]) {
    const { p, ctx, errors } = await storyPage({ width, only: ["visitors-recovery"] });
    await p.goto(BASE + "#/story/visitors-recovery?step=3");
    await p.locator('.step[data-i="2"].active').waitFor();
    assert.equal(await p.locator("#story-chart .period-out").textContent(), m[2].at, `${width}: straight to the moment`);
    assert.equal(await p.locator('.step[data-i="2"]').getAttribute("aria-current"), "step");
    // The moment's card is on screen.
    await p.waitForTimeout(300);
    const r = await p.locator('.step[data-i="2"] .step-card').boundingBox();
    assert.ok(r.y >= 0 && r.y + r.height <= 900 + 1 && r.x >= 0 && r.x + r.width <= width + 1, `${width}: card visible ${JSON.stringify(r)}`);
    // Moving on updates ?step.
    if (width > 500) await centreStep(p, 3); else await p.getByRole("button", { name: "Next moment" }).click();
    await p.waitForFunction(() => /[?&]step=4\b/.test(location.hash));
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});

test("Share on a moment copies a link that reopens the story at that moment", async () => {
  const { p, ctx, errors } = await storyPage({ only: ["coe"] });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  await p.goto(BASE + "#/story/coe?step=2");
  await p.locator('.step[data-i="1"].active').waitFor();
  const btn = p.locator('.step[data-i="1"] .step-share');
  assert.match(await btn.getAttribute("aria-label"), /^Share moment 2: /);
  await btn.click();
  await p.waitForFunction(() => document.querySelector('.step[data-i="1"] .step-share').textContent.includes("Link copied"));
  const url = await p.evaluate(() => navigator.clipboard.readText());
  assert.equal(url, `${BASE}#/story/coe?step=2`);
  await p.goto("about:blank"); await p.goto(url);
  await p.locator('.step[data-i="1"].active').waitFor();
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("story pages end with 'Keep exploring': three more stories, animated, same topic first", async () => {
  const { p, ctx, errors } = await storyPage();
  await p.goto(BASE + "#/story/ageing");
  const rail = p.locator("#more-stories");
  await rail.scrollIntoViewIfNeeded();
  await p.waitForFunction(() => document.querySelectorAll("#more-stories .story-card .story-thumb svg").length === 3, null, { timeout: 15000 });
  const slugs = await rail.locator(".story-card").evaluateAll((li) => li.map((x) => x.dataset.slug));
  assert.equal(slugs.length, 3);
  assert.equal(slugs[0], "area-ageing");
  assert.ok(!slugs.includes("ageing"));
  await rail.locator(".story-card a").first().click();
  await p.waitForURL(/#\/story\/area-ageing/);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("a story's share page has preview tags and forwards to the story, keeping the moment", async () => {
  const { sharePage } = await import("../src/share.js");
  const { storyBySlug } = await import("../src/stories.js");
  const { p, ctx } = await storyPage({ only: ["hdb-towns"] });
  const html = sharePage(storyBySlug("hdb-towns"), JSON.parse(STORY["hdb-towns"]));
  await p.route("**/s/hdb-towns.html*", (r) => r.fulfill({ contentType: "text/html", body: html }));
  await p.goto(BASE + "s/hdb-towns.html?step=2");
  await p.waitForURL(/#\/story\/hdb-towns\?step=2$/);
  await p.locator('.step[data-i="1"].active').waitFor();
  await ctx.close();
});

test("sharing screenshots at 1280 and 390 (only with SCREENSHOTS)", { skip: !process.env.SCREENSHOTS }, async () => {
  for (const width of [1280, 390]) {
    const { p, ctx } = await storyPage({ width, reducedMotion: "reduce" });
    await p.goto(BASE + "#/story/visitors-recovery?step=2");
    await p.locator('.step[data-i="1"].active').waitFor(); await p.waitForTimeout(400);
    await p.screenshot({ path: `${process.env.SCREENSHOTS}/prP-moment-${width}.png` });
    const rail = p.locator("#more-stories"); await rail.scrollIntoViewIfNeeded();
    await p.waitForFunction(() => document.querySelectorAll("#more-stories .story-thumb svg").length === 3, null, { timeout: 15000 });
    await rail.screenshot({ path: `${process.env.SCREENSHOTS}/prP-keep-exploring-${width}.png` });
    await ctx.close();
  }
});

// ---- Reduce motion (WCAG 2.2.2) ----
test("Reduce motion: stops thumbnails at their end state, is remembered, and resumes", async () => {
  const { p, ctx, errors } = await storyPage({ width: 1280 });
  await p.clock.setFixedTime(new Date("2026-12-04T12:00:00Z"));
  await p.goto(BASE);
  const first = '.story-card[data-slug="visitors-recovery"] .story-thumb';
  await p.locator(`${first} svg`).waitFor({ timeout: 15000 });
  await p.locator(first).scrollIntoViewIfNeeded();
  const btn = p.getByRole("button", { name: "Reduce motion" });
  assert.equal(await btn.getAttribute("aria-pressed"), "false");
  await btn.click();
  assert.equal(await btn.getAttribute("aria-pressed"), "true");
  assert.equal(await p.evaluate(() => document.documentElement.dataset.motion), "off");
  // Settled on the last period, and still.
  assert.equal(await thumbLabel(p, first), "Jun 2026");
  await p.waitForTimeout(900);
  assert.equal(await thumbLabel(p, first), "Jun 2026");
  // Remembered on reload: still paused, cards drawn at their end state, nothing fading in.
  await p.reload();
  // Thumbnails load as their cards near the viewport; don't rely on scroll restoration.
  await p.locator('.story-card[data-slug="visitors-recovery"]').scrollIntoViewIfNeeded();
  await p.locator(`${first} svg`).waitFor({ timeout: 15000 });
  assert.equal(await p.getByRole("button", { name: "Reduce motion" }).getAttribute("aria-pressed"), "true");
  assert.equal(await thumbLabel(p, first), "Jun 2026");
  assert.equal(await p.locator(".story-card").first().evaluate((el) => getComputedStyle(el).opacity), "1");
  // Back on: thumbnails play again.
  await p.getByRole("button", { name: "Reduce motion" }).click();
  await p.locator(first).scrollIntoViewIfNeeded();
  await p.waitForFunction((sel) => document.querySelector(`${sel} .thumb-label`)?.textContent !== "Jun 2026", first, { timeout: 5000 });
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Reduce motion: stops a playing story chart and makes walk-through moments jump", async () => {
  const { p, ctx, errors } = await storyPage({ only: ["visitors-recovery"] });
  await p.goto(BASE + "#/story/visitors-recovery");
  await p.waitForFunction(() => document.querySelector("#story-chart .play").getAttribute("aria-pressed") === "true", null, { timeout: 5000 });
  await p.getByRole("button", { name: "Reduce motion" }).click();
  assert.equal(await p.locator("#story-chart .play").getAttribute("aria-pressed"), "false", "chart paused");
  const before = await p.locator("#story-chart .period-out").textContent();
  await p.waitForTimeout(700);
  assert.equal(await p.locator("#story-chart .period-out").textContent(), before);
  await watchPeriods(p);
  await centreStep(p, 1);
  await p.locator('.step[data-i="1"].active').waitFor();
  await p.waitForTimeout(500);
  const target = await p.locator('.step[data-i="1"] .step-at').textContent();
  assert.deepEqual((await p.evaluate(() => [...new Set(window.__seen)])).filter((x) => x !== before), [target], "jumped");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("Reduce motion: Save-Data starts paused (and can be turned on); hidden when the system asks for reduced motion", async () => {
  {
    const { p, ctx } = await storyPage();
    await p.addInitScript(() => Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true }));
    await p.goto(BASE);
    const btn = p.getByRole("button", { name: "Reduce motion" });
    assert.equal(await btn.getAttribute("aria-pressed"), "true");
    assert.equal(await p.evaluate(() => document.documentElement.dataset.motion), "off");
    await btn.click();
    assert.equal(await p.evaluate(() => document.documentElement.dataset.motion), "on");
    await ctx.close();
  }
  {
    const { p, ctx } = await storyPage({ reducedMotion: "reduce" });
    await p.goto(BASE);
    assert.equal(await p.locator("#motion-toggle").isHidden(), true);
    assert.equal(await p.evaluate(() => document.documentElement.dataset.motion), "off");
    await ctx.close();
  }
});

test("Reduce motion fits the header at 390 with a visible icon and a constant accessible name", async () => {
  const { p, ctx } = await storyPage({ width: 390 });
  await p.goto(BASE);
  const b = await p.locator("#motion-toggle").boundingBox();
  assert.ok(b.x + b.width <= 390 - 8 && b.width >= 36 && b.height >= 36, JSON.stringify(b));
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), 390);
  await p.locator("#motion-toggle").click();
  assert.equal(await p.getByRole("button", { name: "Reduce motion" }).getAttribute("aria-pressed"), "true");
  await ctx.close();
});

// ---- Time machine ----
test("time machine: every story in one year, facts from that year, honest gaps, shareable year", async () => {
  const { STORIES } = await import("../src/stories.js");
  const { yearIndex, yearFact } = await import("../src/timemachine.js");
  const { p, ctx, errors, api } = await storyPage();
  await p.goto(BASE + "#/year/2020");
  await p.locator(".tm-tile .story-thumb svg").first().waitFor({ timeout: 15000 });
  assert.equal(await p.locator("#tm-year").textContent(), "2020");
  assert.equal(await p.locator(".tm-tile").count(), STORIES.length);
  const with2020 = STORIES.filter((s) => yearIndex(JSON.parse(STORY[s.slug]), 2020) >= 0).length;
  assert.equal(await p.locator("#tm-count").textContent(), `${with2020} of 12 stories have 2020 data.`);
  for (const s of STORIES) {
    const d = JSON.parse(STORY[s.slug]), i = yearIndex(d, 2020), li = p.locator(`.tm-tile[data-slug="${s.slug}"]`);
    if (i < 0) { assert.equal(await li.locator(".tm-at").textContent(), "No data for 2020"); continue; }
    assert.equal(await li.locator(".tm-at").textContent(), `Showing ${d.periods[i]}`);
    assert.equal(await li.locator(".tm-fact").textContent(), yearFact(s, d, i));
    assert.equal(await li.locator(".tm-open").getAttribute("href"), `#/story/${s.slug}?at=${encodeURIComponent(d.periods[i])}`);
  }
  // A year before most stories: they say so, with their own span; nothing carried over.
  await p.locator("#tm-range").fill("1985");
  await p.waitForFunction(() => location.hash === "#/year/1985");
  assert.equal(await p.locator("#tm-year").textContent(), "1985");
  const hdb = p.locator('.tm-tile[data-slug="hdb-towns"]');
  assert.equal(await hdb.locator(".tm-at").textContent(), "No data for 1985");
  assert.equal(await hdb.locator(".tm-fact").textContent(), "This story covers 2008–2026.");
  assert.equal(await hdb.locator(".story-thumb").isHidden(), true);
  assert.match(await p.locator("#tm-live").textContent(), /^1985: \d+ of 12 stories have 1985 data\.$/);
  assert.match(await p.locator("#tm-count").textContent(), /^\d+ of 12 stories have 1985 data\.$/);
  // The slider only offers years where at least 4 stories have data.
  assert.equal(await p.locator("#tm-range").getAttribute("min"), "1982");
  assert.equal(await p.locator("#tm-lo").textContent(), "1982");
  // Steps and ends.
  await p.getByRole("button", { name: "Next year" }).click();
  assert.equal(await p.locator("#tm-year").textContent(), "1986");
  await p.locator("#tm-range").fill("2026");
  assert.equal(await p.getByRole("button", { name: "Next year" }).isDisabled(), true);
  // Open at: lands on the story paused at that period.
  await p.locator('.tm-tile[data-slug="coe"] .tm-open').click();
  await p.waitForURL(/#\/story\/coe\?at=Oct%202026/);
  assert.equal(api(), 0, "no API calls");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("time machine: Play through the years advances and stops; Reduce motion stops it; bad years fall back", async () => {
  const { p, ctx, errors } = await storyPage();
  await p.goto(BASE + "#/year/2023");
  await p.locator(".tm-tile .story-thumb svg").first().waitFor({ timeout: 15000 });
  const play = p.locator("#tm-play");
  await play.click();
  assert.equal(await play.getAttribute("aria-pressed"), "true");
  await p.waitForFunction(() => document.querySelector("#tm-year").textContent === "2026", null, { timeout: 8000 });
  await p.waitForFunction(() => document.querySelector("#tm-play").getAttribute("aria-pressed") === "false", null, { timeout: 4000 });
  // From the end it starts again at the first year; Reduce motion stops it.
  await play.click();
  await p.waitForFunction(() => document.querySelector("#tm-year").textContent === "1982");
  await p.getByRole("button", { name: "Reduce motion" }).click();
  assert.equal(await play.getAttribute("aria-pressed"), "false");
  const y = await p.locator("#tm-year").textContent();
  await p.waitForTimeout(1000);
  assert.equal(await p.locator("#tm-year").textContent(), y);
  // A deep link before the offered years snaps to the nearest one and says so.
  await p.goto(BASE + "#/year/1965");
  await p.waitForFunction(() => location.hash === "#/year/1982");
  assert.match(await p.locator("#tm-snap").textContent(), /^1965 isn't offered: the time machine covers 1982–2026, the years in which at least 4 stories have data\. Showing 1982, the nearest\.$/);
  assert.equal(await p.locator("#tm-count").textContent(), "4 of 12 stories have 1982 data.");
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("time machine is reachable from the home shelf and from walk-through moments", async () => {
  const { p, ctx } = await storyPage();
  await p.goto(BASE);
  await p.getByRole("link", { name: /Time machine: every story in one year/ }).click();
  await p.waitForURL(/#\/year\/2025$/);
  await p.goto(BASE + "#/story/visitors-recovery?step=2");
  await p.locator('.step[data-i="1"].active').waitFor();
  await p.locator('.step[data-i="1"] .step-year').click();
  await p.waitForURL(/#\/year\/2020$/);
  await p.locator("#tm-year").filter({ hasText: "2020" }).waitFor();
  await ctx.close();
});

// ---- motion quality ----
/** A mark's centre each animation frame for `ms`. */
const traceMark = (p, finder, ms) => p.evaluate(({ finder, ms }) => new Promise((res) => {
  const find = new Function(`return (${finder})`)();
  const pos = []; const end = performance.now() + ms;
  (function f(now) { const r = find()?.getBoundingClientRect(); pos.push(r ? [r.left + r.width / 2, r.top + r.height / 2, r.width] : null); if (now < end) requestAnimationFrame(f); else res(pos); })(performance.now());
}), { finder, ms });
const jumps = (pos) => pos.slice(1).map((q, i) => (q && pos[i] ? Math.hypot(q[0] - pos[i][0], q[1] - pos[i][1]) + Math.abs(q[2] - pos[i][2]) : 0));

test("motion: a playing bar race glides (small moves every frame, no jumps) at a readable pace", async () => {
  const { p, ctx, errors } = await storyPage({ only: ["visitors-recovery"] });
  await p.goto(BASE + "#/story/visitors-recovery?at=Jan%202019");
  await p.locator(".race-row").first().waitFor({ timeout: 15000 });
  await p.locator("#story-chart .play").click();
  const t0 = await p.evaluate(() => performance.now());
  const d = jumps(await traceMark(p, `() => [...document.querySelectorAll(".race-row")].find((g) => g.querySelector(".race-name")?.textContent === "China")?.querySelector("rect")`, 2500));
  assert.ok(d.length > 60, "traced");
  const moving = d.filter((x) => x > 0.05).length / d.length;
  assert.ok(Math.max(...d) < 10, `largest single-frame move ${Math.max(...d).toFixed(1)}px`);
  assert.ok(moving > 0.5, `moving in ${Math.round(moving * 100)}% of frames`);
  // About one month per 600 ms: after ~2.5 s, a handful of months, not dozens.
  const at = await p.locator("#story-chart .period-out").textContent();
  const { STORIES } = await import("../src/stories.js");
  const d0 = JSON.parse(STORY["visitors-recovery"]), moved = d0.periods.indexOf(at) - d0.periods.indexOf("Jan 2019");
  const secs = ((await p.evaluate(() => performance.now())) - t0) / 1000;
  assert.ok(moved >= 2 && moved <= Math.ceil(secs / 0.6) + 1, `${moved} months in ${secs.toFixed(1)} s`);
  assert.ok(STORIES.length);
  assert.deepEqual(errors, []);
  await ctx.close();
});

test("motion: home thumbnails update their nodes in place every frame, and loops fade back to the start", async () => {
  const { p, ctx, errors } = await storyPage();
  await p.clock.setFixedTime(new Date("2026-12-04T12:00:00Z"));
  await p.goto(BASE);
  const sel = '.story-card[data-slug="ageing"] .story-thumb';
  await p.locator(`${sel} svg rect`).first().waitFor({ timeout: 15000 });
  await p.locator(sel).scrollIntoViewIfNeeded();
  // The same rect element keeps changing (no rebuild).
  await p.evaluate((s) => { window.__r = document.querySelector(`${s} svg rect`); window.__w = []; }, sel);
  // Sample for longer than the rest at the end of a loop (MOTION.thumbHoldMs), so a window that
  // starts in the rest still sees the motion.
  for (let k = 0; k < 45; k++) { await p.evaluate(() => window.__w.push(window.__r.getAttribute("width"))); await p.waitForTimeout(60); }
  assert.equal(await p.evaluate((s) => document.querySelector(`${s} svg rect`) === window.__r, sel), true, "same node");
  assert.ok(new Set(await p.evaluate(() => window.__w)).size >= 5, "it moved between samples");
  // At the end of a loop it rests, then fades (class "rewind") rather than jumping to the start.
  await p.waitForFunction((s) => document.querySelector(s).classList.contains("rewind"), sel, { timeout: 30000 });
  assert.equal(await p.locator(`${sel} svg`).evaluate((el) => getComputedStyle(el).transitionProperty), "opacity");
  assert.deepEqual(errors, []);
  await ctx.close();
});

// ---- phone QA: touch targets ----
test("phones (360/390/430): controls are at least 44×44 on the Time machine and walk-throughs; a tap picks a nearby small bubble", async () => {
  const check = () => {
    const bad = [];
    for (const el of document.querySelectorAll("a[href], button, input, select, summary")) {
      const host = el.tagName === "INPUT" && el.closest("label") ? el.closest("label") : el;
      const r = host.getBoundingClientRect(), cs = getComputedStyle(el);
      if (!r.width || !r.height || cs.visibility === "hidden" || el.closest("[hidden], .sr-only, .skip, footer")) continue;
      if (r.width >= 44 && r.height >= 44) continue;
      const txt = (el.textContent || "").trim(), parent = el.parentElement;
      const inline = el.tagName === "A" && cs.display === "inline" && parent && (parent.textContent || "").trim().length > txt.length + 2;
      if (!inline) bad.push(`${el.tagName} "${(el.getAttribute("aria-label") || txt).slice(0, 30)}" ${Math.round(r.width)}×${Math.round(r.height)}`);
    }
    return bad;
  };
  for (const width of [360, 390, 430]) {
    const ctx = await browser.newContext({ viewport: { width, height: 800 }, hasTouch: true, isMobile: true });
    const p = await ctx.newPage();
    await p.route("**/stories/*.json", (r) => { const s = new URL(r.request().url()).pathname.split("/").pop().replace(/\.json$/, ""); return STORY[s] ? r.fulfill({ contentType: "application/json", body: STORY[s] }) : r.fulfill({ status: 404, body: "" }); });
    await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
    await p.route(/data\.gov\.sg/, (r) => r.fulfill({ status: 404, body: "{}" }));
    for (const [hash, ready] of [["#/year/2020", ".tm-tile svg"], ["#/story/hdb-towns?step=2", '.step[data-i="1"].active'], ["#/story/visitors-recovery?step=2", '.step[data-i="1"].active']]) {
      await p.goto("about:blank"); await p.goto(BASE + hash); await p.locator(ready).first().waitFor({ timeout: 15000 });
      assert.deepEqual(await p.evaluate(check), [], `${width} ${hash}`);
      assert.equal(await p.evaluate(() => document.documentElement.scrollWidth), width, `${width} ${hash}: no sideways scroll`);
    }
    // Touch: tapping 15 px beside a small bubble highlights it (bubbles keep their true size).
    await p.goto("about:blank"); await p.goto(BASE + "#/story/hdb-towns?step=2");
    await p.locator(".bubble-plot circle.bubble").first().waitFor(); await p.locator('.step[data-i="1"].active').waitFor();
    const target = await p.evaluate(() => { const cs = [...document.querySelectorAll(".bubble-plot circle.bubble")].filter((c) => c.getAttribute("visibility") !== "hidden"); cs.sort((a, b) => a.getBoundingClientRect().width - b.getBoundingClientRect().width); const c = cs[0], r = c.getBoundingClientRect(); return { name: c.getAttribute("aria-label").split(",")[0], x: r.left + r.width / 2, y: r.top + r.height / 2, r: r.width / 2 }; });
    await p.locator(".bubble-plot").scrollIntoViewIfNeeded();
    const box = await p.evaluate((t) => { const el = document.elementFromPoint(t.x + t.r + 12, t.y); return el?.tagName; }, target);
    if (box !== "circle") {
      await p.touchscreen.tap(target.x + target.r + 12, target.y);
      await p.waitForFunction((n) => [...document.querySelectorAll(".hl-chip")].some((b) => b.textContent.includes(n)), target.name, { timeout: 3000 });
    }
    await ctx.close();
  }
});
test("phones: swipe rows fade at the edge where more is hidden; bubble names never print over each other or over guide labels", async () => {
  for (const [w, touch] of [[390, true], [1280, false]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 900 }, reducedMotion: "reduce", ...(touch ? { hasTouch: true, isMobile: true } : {}) });
    const p = await ctx.newPage();
    const errors = []; p.on("pageerror", (e) => errors.push(e.message));
    await p.clock.setFixedTime(new Date("2026-12-04T12:00:00Z"));
    await p.route("**/stories/*.json", (r) => { const s = new URL(r.request().url()).pathname.split("/").pop().replace(/\.json$/, ""); return STORY[s] ? r.fulfill({ contentType: "application/json", body: STORY[s] }) : r.fulfill({ status: 404, body: "" }); });
    await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
    await p.route(/data\.gov\.sg/, (r) => r.fulfill({ status: 404, body: "{}" }));
    await p.goto(BASE);
    await p.locator("#poke-chart svg").first().waitFor({ timeout: 15000 });
    const rows = () => p.evaluate(() => [...document.querySelectorAll("#poke-chips, #poke-chart .group-legend")].map((el) => ({ over: el.scrollWidth - el.clientWidth > 2, r: el.classList.contains("cue-r"), l: el.classList.contains("cue-l"), mask: getComputedStyle(el).maskImage || getComputedStyle(el).webkitMaskImage })));
    for (const r of await rows()) {
      assert.equal(r.r, r.over, `${w}: a cue exactly when the row overflows`);
      if (r.over) assert.match(r.mask, /gradient/, "the cue is a visible fade");
      else assert.equal(r.mask, "none");
    }
    if (w < 500) {
      // Scrolled to the end, the right fade goes and a left one appears.
      await p.locator("#poke-chart .group-legend").evaluate((el) => { el.scrollLeft = el.scrollWidth; el.dispatchEvent(new Event("scroll")); });
      await p.waitForFunction(() => document.querySelector("#poke-chart .group-legend").classList.contains("cue-l"));
      assert.equal(await p.locator("#poke-chart .group-legend").evaluate((el) => el.classList.contains("cue-r")), false);
    }
    // Label collisions on the story chart, unpinned and pinned, across periods.
    const d = JSON.parse(STORY["hdb-towns"]);
    for (const hl of ["", "&hl=punggol,bishan"]) for (const at of ["2011 Q2", "2016 Q1", "2021 Q3", d.periods.at(-1)]) {
      await p.goto("about:blank");
      await p.goto(`${BASE}#/story/hdb-towns?at=${encodeURIComponent(at)}${hl}`);
      await p.locator("#story-chart circle.bubble").first().waitFor({ timeout: 15000 });
      await p.waitForTimeout(200);
      const clash = await p.evaluate(() => {
        const bs = [...document.querySelectorAll("#story-chart .bubble-label, #story-chart .guide-label")].filter((t) => t.getAttribute("visibility") !== "hidden" && t.textContent).map((t) => ({ t: t.textContent, b: t.getBBox() }));
        const out = [];
        for (let i = 0; i < bs.length; i++) for (let j = i + 1; j < bs.length; j++) { const a = bs[i].b, b = bs[j].b; if (Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x) > 1 && Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y) > 1) out.push(`${bs[i].t} × ${bs[j].t}`); }
        return out;
      });
      assert.deepEqual(clash, [], `${w} ${at}${hl}`);
      if (hl) assert.ok(await p.locator("#story-chart .bubble-label.dim").count() > 0, "unpinned names are dimmed");
    }
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});
// ---- Compare two moments ----
test("compare (bubbles): pin A, move to B; ghosts at A, links and computed A → B for highlighted towns; Swap eases; clearing removes all; ?a= keeps it", async () => {
  const { p, ctx, errors, api } = await storyPage({ only: ["hdb-towns"] });
  const d = JSON.parse(STORY["hdb-towns"]);
  const { deltaText } = await import("../src/delta.js");
  await p.goto(BASE + "#/story/hdb-towns?at=2011%20Q2&hl=punggol");
  await p.locator("#story-chart circle.bubble").first().waitFor({ timeout: 15000 });
  const api0 = api();
  await p.locator("#story-chart .cmp-set").click();
  assert.match(p.url(), /[?&]a=2011\+Q2/, "A goes in the URL");
  await p.locator("#story-chart .cmp-a").waitFor();
  assert.match(await p.locator("#story-chart .cmp-a").textContent(), /2011 Q2/);
  const at = d.periods.indexOf("2011 Q2");
  assert.equal(await p.locator("#story-chart .bubble-ghost").count(), d.entities.filter((e) => e.values[at]).length, "one outline per town with a figure at A");
  assert.match(await p.locator("#story-chart .cmp-delta").textContent(), /move the timeline to compare/);
  // Move to B (the slider eases there).
  const b = d.periods.length - 1;
  await p.locator("#story-chart input[type=range]").evaluate((r, v) => { r.value = String(v); r.dispatchEvent(new Event("input", { bubbles: true })); }, b);
  await p.waitForFunction((l) => document.querySelector("#story-chart .period-out").textContent === l, d.periods[b]);
  const pg = d.entities.find((e) => e.id === "PUNGGOL"), money = (v) => `S$${v.toLocaleString("en-US")}`;
  const want = deltaText(pg.values[at][0], pg.values[b][0], "S$", money);
  await p.waitForFunction((w) => document.querySelector("#story-chart .cmp-delta").textContent.includes(w), want);
  assert.match(await p.locator("#story-chart .cmp-delta").textContent(), new RegExp(`2011 Q2 → ${d.periods[b]}`));
  assert.equal(await p.locator("#story-chart .cmp-link").count(), 1, "a link from A to now for the highlighted town");
  assert.equal(await p.locator("#story-chart .bubble-ghost.on").count(), 1);
  // The A tick sits on the slider at A's place.
  const tick = await p.evaluate(() => { const m = document.querySelector("#story-chart .cmp-mark"), s = document.querySelector("#story-chart input[type=range]"); const a = m.getBoundingClientRect(), r = s.getBoundingClientRect(); return (a.left + a.width / 2 - r.left) / r.width; });
  assert.ok(Math.abs(tick - at / (d.periods.length - 1)) < 0.04, `A tick at ${tick.toFixed(3)}`);
  // Swap: the chart eases back to A, and the old B becomes A.
  await p.evaluate(() => { window.__seen = []; const out = document.querySelector("#story-chart .period-out"); new MutationObserver(() => window.__seen.push(out.textContent)).observe(out, { childList: true, characterData: true, subtree: true }); });
  await p.locator("#story-chart .cmp-swap").click();
  await p.waitForFunction(() => document.querySelector("#story-chart .period-out").textContent === "2011 Q2");
  assert.ok((await p.evaluate(() => new Set(window.__seen).size)) >= 5, "eased through the periods between");
  assert.match(await p.locator("#story-chart .cmp-a").textContent(), new RegExp(d.periods[b]));
  assert.match(p.url(), new RegExp(`a=${d.periods[b].replace(" ", "\\+")}`));
  // Reload keeps the comparison.
  await p.goto("about:blank");
  await p.goto(BASE + `#/story/hdb-towns?at=2011%20Q2&a=${encodeURIComponent(d.periods[b])}`);
  await p.locator("#story-chart .bubble-ghost").first().waitFor({ state: "attached", timeout: 15000 });
  assert.match(await p.locator("#story-chart .cmp-delta").textContent(), new RegExp(`${d.periods[b]} → 2011 Q2`));
  assert.match(await p.locator("#story-chart .cmp-delta").textContent(), /Tap one to see its change/);
  // Clear.
  await p.locator("#story-chart .cmp-a").click();
  assert.equal(await p.locator("#story-chart .bubble-ghost").count(), 0);
  assert.equal(await p.locator("#story-chart .cmp-delta").isHidden(), true);
  assert.doesNotMatch(p.url(), /[?&]a=/);
  assert.equal(await p.locator("#story-chart .cmp-set").count(), 1);
  assert.equal(api(), api0, "no API calls");
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("compare (bar race, pyramid, lines): outlines at A, computed A → B; reduced motion Swap jumps; heatmaps have no Compare", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce", only: ["visitors-recovery", "ageing", "coe", "climate"] });
  const v = JSON.parse(STORY["visitors-recovery"]);
  const { deltaText } = await import("../src/delta.js");
  const { formatNumber } = await import("../src/parse.js");
  await p.goto(BASE + "#/story/visitors-recovery?at=Apr%202023&a=Apr%202020");
  await p.locator("#story-chart .race-row").first().waitFor({ state: "attached", timeout: 15000 });
  assert.ok(await p.locator("#story-chart .race-ghost[visibility=visible]").count() >= 10, "dashed outlines at A on the visible bars");
  await p.locator("#story-chart .race-row").filter({ hasText: "Malaysia" }).first().dispatchEvent("click");
  const my = v.entities.find((e) => e.label === "Malaysia"), ia = v.periods.indexOf("Apr 2020"), ib = v.periods.indexOf("Apr 2023");
  const want = `Malaysia ${deltaText(my.values[ia], my.values[ib], "", (x) => formatNumber(Math.round(x), "compact"))}`;
  await p.waitForFunction((w) => document.querySelector("#story-chart .cmp-delta").textContent.includes(w), want);
  await p.locator("#story-chart .cmp-swap").click();
  assert.equal(await p.locator("#story-chart .period-out").textContent(), "Apr 2020", "reduced motion: Swap jumps");
  // Pyramid: the outline is moment A, and the line gives the headline measures.
  await p.goto("about:blank");
  await p.goto(BASE + "#/story/ageing?at=2025&a=2005");
  await p.locator("#story-chart .pyr-ghost").first().waitFor({ state: "attached", timeout: 15000 });
  assert.equal(await p.locator("#story-chart .pyramid-svg .guide-label").textContent(), "Outline: moment A, 2005");
  assert.match(await p.locator("#story-chart .cmp-delta").textContent(), /^2005 → 2025: median age [\d.]+ → [\d.]+ \(\+[\d.]+ years\) · aged 65\+ [\d.]+% → [\d.]+% \(\+[\d.]+ points\) · residents [\d,]+ → [\d,]+ \([+−]\d+%\)$/);
  await p.locator("#story-chart .cmp-a").click();
  assert.equal(await p.locator("#story-chart .pyramid-svg .guide-label").textContent(), "Outline: 1990", "back to the first year");
  // Lines: a marker and a ring per series at A.
  await p.goto("about:blank");
  await p.goto(BASE + "#/story/coe?at=Jan%202024&a=Jan%202014");
  await p.locator("#story-chart .cmp-marker[visibility=visible]").first().waitFor({ state: "attached", timeout: 15000 });
  const c = JSON.parse(STORY.coe);
  assert.equal(await p.locator("#story-chart .cmp-ring[visibility=visible]").count(), c.panels.reduce((n, pn) => n + pn.series.filter((s) => s.values[c.periods.indexOf("Jan 2014")] != null).length, 0));
  assert.match(await p.locator("#story-chart .cmp-delta").textContent(), /^Jan 2014 → Jan 2024: Cat A S\$[\d,]+ → S\$[\d,]+ \(/);
  // Heatmap: no Compare.
  await p.goto("about:blank");
  await p.goto(BASE + "#/story/climate");
  await p.locator("#story-chart svg").first().waitFor({ timeout: 15000 });
  assert.equal(await p.locator("#story-chart .cmp-set").count(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("compare on phones (360/390/430): controls are 44×44, nothing overflows, the readout fits", async () => {
  for (const w of [360, 390, 430]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    const p = await ctx.newPage();
    await p.route("**/stories/*.json", (r) => { const s = new URL(r.request().url()).pathname.split("/").pop().replace(/\.json$/, ""); return STORY[s] ? r.fulfill({ contentType: "application/json", body: STORY[s] }) : r.fulfill({ status: 404, body: "" }); });
    await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
    await p.route(/data\.gov\.sg/, (r) => r.fulfill({ status: 404, body: "{}" }));
    for (const hash of ["#/story/hdb-towns?at=2026%20Q2&a=2011%20Q2&hl=punggol,bishan", "#/story/visitors-recovery?at=Apr%202023&a=Apr%202020", "#/story/ageing?at=2025&a=2005"]) {
      await p.goto("about:blank");
      await p.goto(BASE + hash);
      await p.locator("#story-chart .cmp-a").waitFor({ timeout: 15000 });
      const m = await p.evaluate(() => ({
        over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        small: [...document.querySelectorAll("#story-chart .cmp-ctl button")].map((b) => b.getBoundingClientRect()).filter((r) => r.width < 44 || r.height < 44).length,
        fits: document.querySelector("#story-chart .cmp-delta").getBoundingClientRect().right <= document.documentElement.clientWidth + 1,
      }));
      assert.equal(m.over, 0, `${w} ${hash}: no sideways scroll`);
      assert.equal(m.small, 0, `${w} ${hash}: compare buttons ≥44`);
      assert.ok(m.fits, `${w} ${hash}: readout fits`);
    }
    await ctx.close();
  }
});
// ---- Guess first ----
test("guess first: off by default; on hides the story, keyboard guess, eased reveal with a computed result, story returns at that period; counted in the thread; remembered on this device", async () => {
  const { p, ctx, errors, api } = await storyPage({ only: ["coe"] });
  const { guessSeries, guessResult } = await import("../src/guess.js");
  const { STORIES: SS } = await import("../src/stories.js");
  const g = guessSeries(SS.find((s) => s.slug === "coe"), JSON.parse(STORY.coe));
  await p.goto(BASE + "#/story/coe");
  await p.locator("#story-chart svg").first().waitFor({ timeout: 15000 });
  assert.equal(await p.locator("#guess-toggle").getAttribute("aria-pressed"), "false", "off by default");
  assert.equal(await p.locator("#story-guess").isHidden(), true);
  const api0 = api();
  await p.locator("#guess-toggle").click();
  assert.equal(await p.locator("#guess-toggle").getAttribute("aria-pressed"), "true");
  for (const sel of ["#story-narrative", "#story-scrolly", ".story-notes"]) assert.equal(await p.locator(sel).isHidden(), true, `${sel} hidden while guessing`);
  assert.match(await p.locator(".guess-q").textContent(), new RegExp(`where was it in ${g.periods.at(-1)}\\?`));
  assert.equal(await p.locator(".guess-reveal").isDisabled(), true, "Reveal waits for a guess");
  // Keyboard: the marker is a slider.
  const h = p.locator(".guess-handle");
  assert.equal(await h.getAttribute("role"), "slider");
  const before = Number(await h.getAttribute("aria-valuenow"));
  await h.focus();
  for (let k = 0; k < 10; k++) await p.keyboard.press("ArrowUp");
  const guess = Number(await h.getAttribute("aria-valuenow"));
  assert.ok(guess > before, "arrow keys raise the guess");
  assert.match(await h.getAttribute("aria-valuetext"), /^S\$[\d,]+$/);
  assert.equal(await p.locator(".guess-reveal").isDisabled(), false);
  // Reveal: the true segment draws in over several frames.
  await p.evaluate(() => { window.__ys = []; const tick = () => { const t = document.querySelector(".guess-truth"); if (t && t.getAttribute("visibility") === "visible") window.__ys.push(+t.getAttribute("x2")); if (!document.querySelector(".guess-card.revealed")) requestAnimationFrame(tick); }; requestAnimationFrame(tick); });
  await p.locator(".guess-reveal").click();
  await p.locator(".guess-result:not([hidden])").waitFor();
  assert.ok((await p.evaluate(() => new Set(window.__ys).size)) >= 5, "eased in, not a jump");
  const want = guessResult(guess, g.values.at(-1), g.unit);
  assert.equal(await p.locator(".guess-result").textContent(), `It was ${want.text.match(/^It was ([^.]+(?:\.\d+)?[^.]*)\./)[1]} in ${g.periods.at(-1)}. You guessed ${want.text.split("You guessed ")[1].split(":")[0]}: ${want.verdict}.`);
  // The story comes back at the guessed period, and the thread counts the guess.
  for (const sel of ["#story-narrative", "#story-scrolly"]) assert.equal(await p.locator(sel).isHidden(), false);
  assert.equal(await p.locator("#story-chart .period-out").textContent(), g.periods.at(-1));
  assert.match(await p.locator("#thread-story").textContent(), /guessed 1/);
  assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem("sgraphs.guessed"))), ["coe"]);
  // Remembered: a reload opens in guess mode again; turning it off restores the story and forgets the preference.
  await p.goto("about:blank");
  await p.goto(BASE + "#/story/coe");
  await p.locator(".guess-svg").waitFor({ timeout: 15000 });
  assert.equal(await p.locator("#story-scrolly").isHidden(), true);
  await p.locator("#guess-toggle").click();
  assert.equal(await p.locator("#story-guess").isHidden(), true);
  assert.equal(await p.locator("#story-scrolly").isHidden(), false);
  assert.equal(await p.evaluate(() => localStorage.getItem("sgraphs.guessmode")), null);
  assert.equal(api(), api0, "no API calls");
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("guess first: Skip shows the answer without counting a guess; reduced motion reveals at once; dragging places the guess; every story has a question", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce" });
  await p.goto(BASE + "#/story/ageing?guess=1");
  await p.locator(".guess-svg").waitFor({ timeout: 15000 });
  await p.locator(".guess-skip").click();
  assert.match(await p.locator(".guess-result").textContent(), /^It was [\d.]+% of residents in \d{4}\.$/);
  assert.equal(await p.evaluate(() => localStorage.getItem("sgraphs.guessed")), null, "a skip is not a guess");
  assert.equal(await p.locator(".guess-marker").getAttribute("visibility"), "hidden");
  // Drag the marker (pointer), then reveal: no animation frames needed under reduced motion.
  await p.goto("about:blank");
  await p.goto(BASE + "#/story/hdb-towns?guess=1");
  await p.locator(".guess-svg").waitFor({ timeout: 15000 });
  const b = await p.locator(".guess-handle").boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await p.mouse.down();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2 - 60, { steps: 5 }); await p.mouse.up();
  assert.match(await p.locator(".guess-label").textContent(), /^Your guess: S\$[\d,]+$/);
  await p.locator(".guess-reveal").click();
  assert.equal(await p.locator(".guess-result").isHidden(), false, "at once");
  assert.match(await p.locator(".guess-result").textContent(), /You guessed S\$[\d,]+: (\d+(\.\d)?% (high|low)|within 2%, spot on)\.$/);
  assert.equal(await p.locator(".guess-truth").getAttribute("visibility"), "visible");
  // Every story with data offers the toggle.
  for (const slug of Object.keys(STORY)) {
    await p.goto("about:blank");
    await p.goto(BASE + `#/story/${slug}`);
    await p.locator("#story-chart svg").first().waitFor({ timeout: 15000 });
    assert.equal(await p.locator("#guess-bar").isHidden(), false, `${slug} offers Guess first`);
  }
  assert.deepEqual(errors, []);
  await ctx.close();
});
test("guess first on phones (360/390/430): no overflow, the marker and buttons are 44×44, labels stay on screen", async () => {
  for (const w of [360, 390, 430]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    const p = await ctx.newPage();
    await p.route("**/stories/*.json", (r) => { const s = new URL(r.request().url()).pathname.split("/").pop().replace(/\.json$/, ""); return STORY[s] ? r.fulfill({ contentType: "application/json", body: STORY[s] }) : r.fulfill({ status: 404, body: "" }); });
    await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
    await p.route(/data\.gov\.sg/, (r) => r.fulfill({ status: 404, body: "{}" }));
    for (const slug of ["coe", "visitors-recovery", "throughput"]) {
      await p.goto("about:blank");
      await p.goto(BASE + `#/story/${slug}?guess=1`);
      await p.locator(".guess-svg").waitFor({ timeout: 15000 });
      const h = await p.locator(".guess-handle").boundingBox();
      await p.locator(".guess-handle").focus();
      for (let k = 0; k < 30; k++) await p.keyboard.press("ArrowUp");
      await p.locator(".guess-reveal").click();
      const m = await p.evaluate(() => ({
        over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        small: [...document.querySelectorAll("#guess-toggle, .guess-actions button:not([hidden])")].map((b) => b.getBoundingClientRect()).filter((r) => r.width && (r.width < 44 || r.height < 44)).length,
        labels: [...document.querySelectorAll(".guess-label, .guess-truth-label")].map((t) => t.getBoundingClientRect()).every((r) => r.right <= document.documentElement.clientWidth + 1),
      }));
      assert.ok(h.width >= 44 && h.height >= 44, `${w} ${slug}: marker target ${Math.round(h.width)}×${Math.round(h.height)}`);
      assert.equal(m.over, 0, `${w} ${slug}: no sideways scroll`);
      assert.equal(m.small, 0, `${w} ${slug}: buttons ≥44`);
      assert.ok(m.labels, `${w} ${slug}: labels on screen`);
    }
    await ctx.close();
  }
});
test("guess first: the hidden story stays laid out at full width (no rebuild on reveal), is inert, and nothing in it paints", async () => {
  for (const w of [390, 1280]) {
    const { p, ctx, errors } = await storyPage({ width: w, reducedMotion: "reduce", only: ["coe"] });
    await p.goto(BASE + "#/story/coe?guess=1");
    await p.locator(".guess-svg").waitFor({ timeout: 15000 });
    const m = await p.evaluate(() => {
      const parts = [...document.querySelectorAll(".story-narrative, .scrolly, .story-notes")];
      const svg = document.querySelector("#story-chart svg");
      window.__chartSvg = svg;
      return {
        inert: parts.every((el) => el.inert),
        height: parts.map((el) => el.getBoundingClientRect().height),
        painted: parts.flatMap((el) => [...el.querySelectorAll("*")]).filter((x) => getComputedStyle(x).visibility !== "hidden").length,
        plotW: document.querySelector("#story-chart .story-plot").clientWidth,
      };
    });
    assert.equal(m.inert, true, `${w}: inert while guessing`);
    assert.deepEqual(m.height, [0, 0, 0], `${w}: collapsed`);
    assert.equal(m.painted, 0, `${w}: nothing inside paints`);
    assert.ok(m.plotW > 200, `${w}: the chart is laid out at its real width (${m.plotW}px)`);
    await p.locator(".guess-skip").click();
    await p.waitForFunction(() => !document.querySelector(".story").classList.contains("guessing"));
    assert.equal(await p.evaluate(() => document.querySelector("#story-chart svg") === window.__chartSvg), true, `${w}: the chart was not rebuilt on reveal`);
    assert.equal(await p.evaluate(() => [...document.querySelectorAll(".story-narrative, .scrolly, .story-notes")].some((el) => el.inert)), false);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
});
// ---- Data freshness ----
test("story pages show a quiet 'Data as of <latest period> · <source>' line under the chart", async () => {
  const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce" });
  const { STORIES: SS } = await import("../src/stories.js");
  for (const slug of Object.keys(STORY)) {
    const d = JSON.parse(STORY[slug]), s = SS.find((x) => x.slug === slug);
    const srcs = [...s.sources, ...(d.sources || [])].filter((x, i, a) => x?.id && a.findIndex((y) => y.id === x.id) === i);
    await p.goto("about:blank");
    await p.goto(BASE + `#/story/${slug}`);
    await p.locator("#story-asof:not([hidden])").waitFor({ timeout: 15000 });
    const want = `Data as of ${d.periods.at(-1)}${srcs.length ? ` · ${srcs[0].name}${srcs.length > 1 ? ` and ${srcs.length - 1} more` : ""}` : ""}`;
    assert.equal(await p.locator("#story-asof").textContent(), want, slug);
  }
  // A built story carries asOf from the build (its sources' catalogue names): that is what shows.
  const coe = JSON.parse(STORY.coe);
  await p.route("**/stories/coe.json", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ...coe, asOf: { period: coe.periods.at(-1), status: "ok", limit: "2026-10-31", sources: [{ id: "d_x", name: "COE Bidding Results / Prices" }] } }) }));
  await p.goto("about:blank");
  await p.goto(BASE + "#/story/coe");
  await p.locator("#story-asof:not([hidden])").waitFor({ timeout: 15000 });
  assert.equal(await p.locator("#story-asof").textContent(), `Data as of ${coe.periods.at(-1)} · COE Bidding Results / Prices`);
  assert.deepEqual(errors, []);
  await ctx.close();
});
// ---- Guided "Try" prompts ----
test("try prompts: each pins its answer (if any), sets Compare's A and eases to now; keyboard works; reduced motion jumps; phones fit", async () => {
  const { storyPrompts } = await import("../src/prompts.js");
  const { STORIES: SS, momentsFor: mf } = await import("../src/stories.js");
  {
    const { p, ctx, errors, api } = await storyPage({ only: ["hdb-towns"] });
    const d = JSON.parse(STORY["hdb-towns"]), list = storyPrompts(d, mf(SS.find((x) => x.slug === "hdb-towns"), d));
    await p.goto(BASE + "#/story/hdb-towns?at=2011%20Q2");
    await p.locator("#story-try:not([hidden])").waitFor({ timeout: 15000 });
    assert.deepEqual(await p.locator("#story-try .try-chip").allTextContents(), list.map((x) => x.label));
    const api0 = api();
    // "Who changed most": pins the answer, A at its start, the chart eases to the latest period.
    const most = list.find((x) => x.id === "most");
    await p.evaluate(() => { window.__seen = []; const out = document.querySelector("#story-chart .period-out"); new MutationObserver(() => window.__seen.push(out.textContent)).observe(out, { childList: true, characterData: true, subtree: true }); });
    await p.locator(`#story-try .try-chip[data-id="most"]`).click();
    await p.waitForFunction((l) => document.querySelector("#story-chart .period-out").textContent === l, d.periods.at(-1));
    assert.ok((await p.evaluate(() => new Set(window.__seen).size)) >= 5, "eased, not a jump");
    assert.match(await p.locator("#story-chart .cmp-a").textContent(), new RegExp(d.periods[most.a].replace(" ", "\\s")));
    assert.equal(await p.locator(`#story-chart .hl-chip[data-id="${most.pin[0]}"]`).count(), 1, "the answer is pinned");
    assert.match(await p.locator("#story-chart .cmp-delta").textContent(), new RegExp(`${d.periods[most.a]} → ${d.periods.at(-1)}: ${d.entities.find((e) => e.id === most.pin[0]).label}`));
    assert.equal(await p.locator(`#story-try .try-chip[data-id="most"]`).getAttribute("aria-pressed"), "true");
    // Keyboard: Tab to a prompt and press Enter; focus stays on the prompt.
    await p.locator(`#story-try .try-chip[data-id="year"]`).focus();
    await p.keyboard.press("Enter");
    await p.waitForFunction((l) => document.querySelector("#story-chart .cmp-a")?.textContent.includes(l), d.periods[list.find((x) => x.id === "year").a]);
    assert.equal(await p.evaluate(() => document.activeElement.dataset.id), "year");
    assert.equal(api(), api0, "no API calls");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  {
    // Reduced motion: the chart jumps straight there. Bar race prompts pin bars.
    const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce", only: ["visitors-recovery", "climate"] });
    const d = JSON.parse(STORY["visitors-recovery"]);
    await p.goto(BASE + "#/story/visitors-recovery?at=Jan%202015");
    await p.locator("#story-try:not([hidden])").waitFor({ timeout: 15000 });
    await p.locator(`#story-try .try-chip[data-id="most"]`).click();
    assert.equal(await p.locator("#story-chart .period-out").textContent(), d.periods.at(-1), "at once");
    assert.equal(await p.locator("#story-chart .race-row.pinned").count(), 1);
    // The calendar heatmap has no Compare, so no prompts.
    await p.goto("about:blank");
    await p.goto(BASE + "#/story/climate");
    await p.locator("#story-chart svg").first().waitFor({ timeout: 15000 });
    assert.equal(await p.locator("#story-try").isHidden(), true);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  for (const w of [360, 390, 430]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    const p = await ctx.newPage();
    await p.route("**/stories/*.json", (r) => { const s = new URL(r.request().url()).pathname.split("/").pop().replace(/\.json$/, ""); return STORY[s] ? r.fulfill({ contentType: "application/json", body: STORY[s] }) : r.fulfill({ status: 404, body: "" }); });
    await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
    await p.route(/data\.gov\.sg/, (r) => r.fulfill({ status: 404, body: "{}" }));
    await p.goto(BASE + "#/story/coe");
    await p.locator("#story-try:not([hidden])").waitFor({ timeout: 15000 });
    const m = await p.evaluate(() => ({
      over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: [...document.querySelectorAll("#story-try .try-chip")].map((b) => b.getBoundingClientRect()).filter((r) => r.height < 44).length,
      row: (() => { const el = document.querySelector("#story-try"); return { scrolls: el.scrollWidth > el.clientWidth, cue: el.classList.contains("cue-r") }; })(),
    }));
    assert.equal(m.over, 0, `${w}: no sideways scroll`);
    assert.equal(m.small, 0, `${w}: prompts are 44 px tall`);
    if (m.row.scrolls) assert.equal(m.row.cue, true, `${w}: the swipe row fades at the edge`);
    await ctx.close();
  }
});

test("story: find your cohort on the pyramids (birth year stays on the device)", async () => {
  const { cohortText } = await import("../src/cohort.js");
  const d = JSON.parse(STORY.ageing);
  {
    const { p, ctx, errors, api } = await storyPage({ reducedMotion: "reduce", only: ["ageing", "women-at-work"] });
    await p.goto(BASE + "#/story/ageing?at=2025");
    await p.locator(".cohort-year").waitFor({ timeout: 15000 });
    assert.equal(await p.locator(".pyr-bar.cohort").count(), 0, "nothing highlighted until asked");
    // A bad year is refused with a message; nothing is stored.
    await p.fill(".cohort-year", "3000");
    await p.keyboard.press("Enter");
    assert.match(await p.locator(".cohort-out").textContent(), /^Enter a year from 1890 to 2025\.$/);
    assert.equal(await p.locator(".cohort-year").getAttribute("aria-invalid"), "true");
    assert.equal(await p.evaluate(() => localStorage.getItem("sgraphs.birthyear")), null);
    // Keyboard: type a year and press Enter.
    await p.fill(".cohort-year", "1990");
    await p.keyboard.press("Enter");
    const i2025 = d.periods.indexOf("2025");
    await p.waitForFunction((t) => document.querySelector(".cohort-out").textContent === t, cohortText(d, i2025, 1990));
    assert.equal(await p.locator(".pyr-bar.cohort").count(), 2, "men's and women's bar for the band");
    assert.equal(await p.locator(".tick.age.cohort").textContent(), "35–39");
    assert.equal(await p.evaluate(() => localStorage.getItem("sgraphs.birthyear")), "1990");
    assert.ok(!p.url().includes("1990"), "never in the URL");
    // The highlight follows the timeline: Home jumps to 1990, when this person was 0.
    await p.locator("#story-chart .story-plot").focus();
    await p.keyboard.press("Home");
    await p.waitForFunction(() => document.querySelector(".tick.age.cohort")?.textContent === "0–4");
    assert.match(await p.locator(".cohort-out").textContent(), /^Born 1990: in 1990 you were about 0, ages 0–4/);
    // Born later than the year shown: no band.
    await p.fill(".cohort-year", "1995");
    await p.keyboard.press("Enter");
    await p.waitForFunction(() => document.querySelector(".cohort-out").textContent === "Born 1995: not born yet in 1990.");
    assert.equal(await p.locator(".pyr-bar.cohort").count(), 0);
    // It's remembered on this device, for the other pyramid too; Forget clears it.
    await p.goto("about:blank");
    await p.goto(BASE + "#/story/women-at-work?at=2025");
    await p.locator(".cohort-year").waitFor({ timeout: 15000 });
    assert.equal(await p.locator(".cohort-year").inputValue(), "1995");
    await p.waitForFunction(() => /^Born 1995: in 2025 you were about 30, ages 30–34\. Labour-force participation rate: men [\d.]+%, women [\d.]+%\.$/.test(document.querySelector(".cohort-out").textContent));
    assert.equal(await p.locator(".pyr-bar.cohort").count(), 2);
    await p.locator(".cohort-forget").click();
    assert.equal(await p.locator(".pyr-bar.cohort").count(), 0);
    assert.equal(await p.locator(".cohort-out").textContent(), "");
    assert.equal(await p.evaluate(() => localStorage.getItem("sgraphs.birthyear")), null);
    assert.equal(await p.locator(".cohort-forget").isHidden(), true);
    assert.equal(api(), 0, "no API calls");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  {
    // While playing, the live region is quiet and the highlight climbs the bands.
    const { p, ctx, errors } = await storyPage({ only: ["ageing"] });
    await p.goto(BASE + "#/story/ageing?at=1990");
    await p.locator(".cohort-year").waitFor({ timeout: 15000 });
    await p.fill(".cohort-year", "1980");
    await p.keyboard.press("Enter");
    await p.evaluate(() => { window.__bands = []; new MutationObserver(() => { const t = document.querySelector(".tick.age.cohort")?.textContent; if (t && window.__bands.at(-1) !== t) window.__bands.push(t); }).observe(document.querySelector("#story-chart"), { subtree: true, attributes: true, attributeFilter: ["class"] }); });
    await p.locator("#story-chart .play").click();
    await p.waitForFunction(() => window.__bands.length >= 3, null, { timeout: 20000 });
    assert.equal(await p.locator(".cohort-out").getAttribute("aria-live"), "off");
    const bands = await p.evaluate(() => window.__bands);
    const lo = (b) => Number(b.match(/^\d+/)[0]);
    assert.ok(bands.every((b, k) => k === 0 || lo(b) > lo(bands[k - 1])), `climbs: ${bands.join(" → ")}`);
    await p.locator("#story-chart .play").click();
    assert.equal(await p.locator(".cohort-out").getAttribute("aria-live"), "polite");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  for (const w of [360, 390, 430]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    const p = await ctx.newPage();
    await p.route("**/stories/*.json", (r) => { const s = new URL(r.request().url()).pathname.split("/").pop().replace(/\.json$/, ""); return STORY[s] ? r.fulfill({ contentType: "application/json", body: STORY[s] }) : r.fulfill({ status: 404, body: "" }); });
    await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
    await p.route(/data\.gov\.sg/, (r) => r.fulfill({ status: 404, body: "{}" }));
    await p.goto(BASE + "#/story/ageing?at=2025");
    await p.locator(".cohort-year").waitFor({ timeout: 15000 });
    await p.locator(".cohort-year").tap();
    await p.fill(".cohort-year", "1990");
    await p.locator(".cohort-go").tap();
    await p.locator(".pyr-bar.cohort").first().waitFor();
    const m = await p.evaluate(() => ({
      over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: [...document.querySelectorAll(".cohort-form input, .cohort-form button:not([hidden])")].map((b) => b.getBoundingClientRect()).filter((r) => r.height < 44).length,
      font: parseFloat(getComputedStyle(document.querySelector(".cohort-year")).fontSize),
    }));
    assert.equal(m.over, 0, `${w}: no sideways scroll`);
    assert.equal(m.small, 0, `${w}: 44 px targets`);
    assert.ok(m.font >= 16, `${w}: 16 px input, so phones don't zoom`);
    await ctx.close();
  }
});

test("story: Hear it plays a series as notes while the chart follows", async () => {
  const { soundTracks, legendText } = await import("../src/sonify.js");
  {
    const { p, ctx, errors, api } = await storyPage({ only: ["ageing", "women-at-work", "hdb-towns"] });
    const d = JSON.parse(STORY.ageing);
    await p.goto(BASE + "#/story/ageing?at=1990");
    await p.locator("#story-hear:not([hidden])").waitFor({ timeout: 15000 });
    assert.equal(await p.locator(".hear-legend").textContent(), legendText(soundTracks(d)[0], d.periods));
    assert.equal(await p.locator(".hear-select").count(), 0, "one track: no picker");
    // Keyboard: Enter on the button starts it; the chart steps through the years with the notes.
    await p.locator(".hear-btn").focus();
    await p.keyboard.press("Enter");
    assert.equal(await p.locator(".hear-btn").getAttribute("data-playing"), "true");
    assert.match(await p.locator(".hear-btn").textContent(), /Stop$/);
    await p.waitForFunction(() => Number(document.querySelector("#story-chart .period-out").textContent) >= 1995, null, { timeout: 5000 });
    // It ends on its own at the last year and resets.
    await p.waitForFunction(() => document.querySelector(".hear-btn").dataset.playing === "false", null, { timeout: 15000 });
    assert.equal(await p.locator("#story-chart .period-out").textContent(), d.periods.at(-1));
    // Rate pyramids have nothing to play.
    await p.goto("about:blank");
    await p.goto(BASE + "#/story/women-at-work");
    await p.locator("#story-chart svg").first().waitFor({ timeout: 15000 });
    assert.equal(await p.locator("#story-hear").isHidden(), true);
    assert.equal(api(), 0, "no API calls");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  {
    // Many entities: a picker, the highlighted one first; Stop stops; changing track stops too.
    // (Phone width: there the walkthrough doesn't move the chart when the page scrolls.)
    const { p, ctx, errors, api } = await storyPage({ width: 390, only: ["hdb-towns"] });
    const h = JSON.parse(STORY["hdb-towns"]);
    await p.goto(BASE + `#/story/hdb-towns?at=${encodeURIComponent(h.periods[0])}&hl=PUNGGOL`);
    await p.locator("#story-hear:not([hidden])").waitFor({ timeout: 15000 });
    assert.equal(await p.locator(".hear-select").inputValue(), "PUNGGOL");
    assert.equal(await p.locator(".hear-select option").count(), h.entities.length);
    await p.locator(".hear-btn").click();
    await p.waitForFunction((l) => document.querySelector("#story-chart .period-out").textContent !== l, h.periods[0]);
    await p.locator(".hear-btn").click();
    assert.equal(await p.locator(".hear-btn").getAttribute("data-playing"), "false");
    const stoppedAt = await p.locator("#story-chart .period-out").textContent();
    await p.waitForTimeout(600);
    assert.equal(await p.locator("#story-chart .period-out").textContent(), stoppedAt, "stays where it stopped");
    await p.locator(".hear-btn").click();
    await p.locator(".hear-select").selectOption("BISHAN");
    assert.equal(await p.locator(".hear-btn").getAttribute("data-playing"), "false");
    assert.match(await p.locator(".hear-legend").textContent(), /^Bishan: /);
    assert.equal(api(), 0, "no API calls");
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  for (const w of [360, 390, 430]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    const p = await ctx.newPage();
    await p.route("**/stories/*.json", (r) => { const s = new URL(r.request().url()).pathname.split("/").pop().replace(/\.json$/, ""); return STORY[s] ? r.fulfill({ contentType: "application/json", body: STORY[s] }) : r.fulfill({ status: 404, body: "" }); });
    await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
    await p.route(/data\.gov\.sg/, (r) => r.fulfill({ status: 404, body: "{}" }));
    await p.goto(BASE + "#/story/coe");
    await p.locator("#story-hear:not([hidden])").waitFor({ timeout: 15000 });
    const m = await p.evaluate(() => ({
      over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: [...document.querySelectorAll(".hear-btn, .hear-select")].map((b) => b.getBoundingClientRect()).filter((r) => r.height < 44).length,
    }));
    assert.equal(m.over, 0, `${w}: no sideways scroll`);
    assert.equal(m.small, 0, `${w}: 44 px targets`);
    await ctx.close();
  }
});

test("home: Higher or lower? (computed rounds, streak on the device, link to the moment)", async () => {
  const { holMeasure } = await import("../src/higherlower.js");
  const { STORIES: SS } = await import("../src/stories.js");
  /** The right answer for the round on screen, worked out from the story data. */
  const answer = async (p) => {
    const [q, meta] = await Promise.all([p.locator(".hol-q").textContent(), p.locator(".hol-m").textContent()]);
    const title = meta.split(" · ").pop(), slug = SS.find((x) => x.title === title).slug, d = JSON.parse(STORY[slug]);
    const i = d.periods.indexOf(q.match(/^In (.+), which was higher\?$/)[1]), m = holMeasure(d);
    const names = await p.locator(".hol-opt .hol-name").allTextContents();
    const v = names.map((n) => m.get(d.entities.find((e) => e.label === n), i));
    return { right: v[0] > v[1] ? 0 : 1, slug, d };
  };
  {
    const { p, ctx, errors } = await storyPage({ reducedMotion: "reduce" });
    await p.goto(BASE);
    await p.locator("#hol .hol-card").scrollIntoViewIfNeeded();
    await p.locator("#hol .hol-opt").first().waitFor({ timeout: 15000 });
    assert.equal(await p.locator(".hol-score").textContent(), "Streak 0 · best 0");
    // Right answer: "Right", streak 1, both figures and bars shown, focus on Next.
    let a = await answer(p);
    await p.locator(".hol-opt").nth(a.right).click();
    assert.match(await p.locator(".hol-result").textContent(), /^Right: .+ (is [\d.,]+× |is [\d.]+ points above |was higher).+ in .+\. Streak 1 · best 1\.$/);
    assert.equal(await p.locator(".hol-score").textContent(), "Streak 1 · best 1");
    assert.equal(await p.locator(".hol-opt .hol-val").evaluateAll((xs) => xs.filter((x) => x.textContent).length), 2);
    assert.equal(await p.evaluate(() => document.activeElement.classList.contains("hol-next")), true);
    assert.equal(await p.locator(".hol-opt.higher").getAttribute("data-side"), a.right === 0 ? "a" : "b");
    assert.deepEqual(JSON.parse(await p.evaluate(() => localStorage.getItem("sgraphs.hol"))), { streak: 1, best: 1, played: 1 });
    // A second click doesn't score again.
    await p.locator(".hol-opt").nth(1 - a.right).dispatchEvent("click");
    assert.equal(await p.locator(".hol-score").textContent(), "Streak 1 · best 1");
    // Keyboard: Enter on Next deals a new round and focuses its first option; Enter picks it.
    await p.keyboard.press("Enter");
    await p.waitForFunction(() => document.activeElement?.classList.contains("hol-opt") && !document.querySelector(".hol-card.revealed"));
    a = await answer(p);
    await p.locator(".hol-opt").nth(1 - a.right).focus();
    await p.keyboard.press("Enter");
    assert.match(await p.locator(".hol-result").textContent(), /^Not this time: /);
    assert.equal(await p.locator(".hol-score").textContent(), "Streak 0 · best 1");
    // The link opens that moment in the story with both answers marked.
    const href = await p.locator(".hol-link").getAttribute("href");
    assert.ok(href.startsWith(`#/story/${a.slug}?at=`), href);
    await p.locator(".hol-link").click();
    await p.locator("#story-chart svg").first().waitFor({ timeout: 15000 });
    await p.waitForFunction((at) => document.querySelector("#story-chart .period-out")?.textContent === at, decodeURIComponent(href.match(/at=([^&]+)/)[1]), { timeout: 5000 });
    assert.equal(await p.locator(a.d.kind === "barrace" ? "#story-chart .race-row.pinned" : "#story-chart .hl-chip").count(), 2);
    // Remembered on this device; searching hides the game.
    await p.goto(BASE);
    await p.locator("#hol .hol-card").scrollIntoViewIfNeeded();
    await p.locator("#hol .hol-opt").first().waitFor({ timeout: 15000 });
    assert.equal(await p.locator(".hol-score").textContent(), "Streak 0 · best 1");
    await p.fill("#q", "rain");
    await p.waitForFunction(() => document.querySelector("#hol").hidden);
    assert.deepEqual(errors, []);
    await ctx.close();
  }
  for (const w of [360, 390, 430]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: 800 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    const p = await ctx.newPage();
    await p.route("**/stories/*.json", (r) => { const s = new URL(r.request().url()).pathname.split("/").pop().replace(/\.json$/, ""); return STORY[s] ? r.fulfill({ contentType: "application/json", body: STORY[s] }) : r.fulfill({ status: 404, body: "" }); });
    await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
    await p.route("**/featured.json", (r) => r.fulfill({ contentType: "application/json", body: '{"cards":{}}' }));
    await p.route(/data\.gov\.sg/, (r) => r.fulfill({ status: 404, body: "{}" }));
    await p.goto(BASE);
    await p.locator("#hol .hol-card").scrollIntoViewIfNeeded();
    await p.locator("#hol .hol-opt").first().waitFor({ timeout: 15000 });
    await p.locator(".hol-opt").first().tap();
    await p.locator(".hol-next").waitFor();
    const m = await p.evaluate(() => ({
      over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      small: [...document.querySelectorAll(".hol-opt, .hol-next")].map((b) => b.getBoundingClientRect()).filter((r) => r.height < 44).length,
      instant: getComputedStyle(document.querySelector(".hol-bar i")).transitionDuration === "0s",
    }));
    assert.equal(m.over, 0, `${w}: no sideways scroll`);
    assert.equal(m.small, 0, `${w}: 44 px targets`);
    assert.equal(m.instant, true, `${w}: reduced motion: bars don't animate`);
    await ctx.close();
  }
});

test("accessibility at 375 px: Try, cohort, Hear it and Higher or lower (keyboard, focus, contrast, live regions, motion, targets)", async () => {
  const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  const p = await ctx.newPage();
  const errors = []; p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/stories/*.json", (r) => { const s = new URL(r.request().url()).pathname.split("/").pop().replace(/\.json$/, ""); return STORY[s] ? r.fulfill({ contentType: "application/json", body: STORY[s] }) : r.fulfill({ status: 404, body: "" }); });
  await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
  await p.route("**/featured.json", (r) => r.fulfill({ contentType: "application/json", body: '{"cards":{}}' }));
  await p.route(/data\.gov\.sg/, (r) => r.fulfill({ status: 404, body: "{}" }));
  /** WCAG contrast of every visible text element under sel against its effective background: failures only. */
  const lowContrast = (sel) => p.evaluate((sel) => {
  const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return { r, g, b, a }; };
  const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
  const blend = (fg, bg) => ({ r: fg.r * fg.a + bg.r * (1 - fg.a), g: fg.g * fg.a + bg.g * (1 - fg.a), b: fg.b * fg.a + bg.b * (1 - fg.a), a: 1 });
  const bgOf = (el) => { const stack = []; for (let n = el; n; n = n.parentElement) { const c = parse(getComputedStyle(n).backgroundColor); if (c && c.a > 0) { stack.push(c); if (c.a >= 1) break; } } let bg = { r: 255, g: 255, b: 255, a: 1 }; for (const c of stack.reverse()) bg = blend(c, bg); return bg; };
  const out = [];
  for (const root of document.querySelectorAll(sel)) for (const el of [root, ...root.querySelectorAll("*")]) {
    if (![...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())) continue;
    const cs = getComputedStyle(el); if (cs.visibility === "hidden" || cs.display === "none" || !el.getClientRects().length) continue;
    const fg0 = parse(cs.color), bg = bgOf(el), fg = blend({ ...fg0, a: fg0.a * Number(cs.opacity) }, bg);
    const L1 = lum(fg), L2 = lum(bg), ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05);
    const large = parseFloat(cs.fontSize) >= 24 || (parseFloat(cs.fontSize) >= 18.66 && Number(cs.fontWeight) >= 700);
    out.push({ t: `${el.tagName.toLowerCase()}.${[...el.classList].join(".")} "${el.textContent.trim().slice(0, 24)}"`, ratio: Math.round(ratio * 100) / 100, need: large ? 3 : 4.5 });
  }
  return out.filter((x) => x.ratio < x.need + 0.0001).map((x) => `${x.t} ${x.ratio}/${x.need}`);
}, sel);
  /** Tab from the top of the page until sel has focus: { k, ring } or null. */
  const tabTo = async (sel, max = 600) => {
    await p.evaluate(() => { document.activeElement?.blur?.(); window.scrollTo(0, 0); });
    for (let k = 1; k <= max; k++) {
      await p.keyboard.press("Tab");
      const hit = await p.evaluate((sel) => { const a = document.activeElement; if (!a?.matches(sel)) return null; const cs = getComputedStyle(a); return { fv: a.matches(":focus-visible"), ring: cs.outlineStyle !== "none" && parseFloat(cs.outlineWidth) >= 2 }; }, sel);
      if (hit) return { k, ...hit };
    }
    return null;
  };
  const small = (sel) => p.evaluate((sel) => [...document.querySelectorAll(sel)].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden").map((e) => [e.className, Math.round(e.getBoundingClientRect().height)]).filter(([, h]) => h < 44), sel);
  const over = () => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  const still = (sels) => p.evaluate((sels) => sels.filter((s) => { const e = document.querySelector(s); return e && getComputedStyle(e).transitionDuration.split(",").some((d) => parseFloat(d) > 0); }), sels);

  // Story: Try prompts and Hear it.
  await p.goto(BASE + "#/story/hdb-towns");
  await p.locator("#story-try:not([hidden])").waitFor({ timeout: 15000 });
  await p.locator("#story-hear:not([hidden])").waitFor({ timeout: 15000 });
  for (const sel of [".try-chip", ".hear-btn", ".hear-select"]) {
    const t = await tabTo(sel);
    assert.ok(t, `${sel} is reachable with Tab`);
    assert.ok(t.fv && t.ring, `${sel} shows a visible focus ring`);
  }
  await p.locator(".try-chip").first().click();
  await p.locator(".hear-btn").click();
  assert.equal(await p.locator(".hear-btn").getAttribute("aria-pressed"), null, "label changes (Hear it/Stop), so not a pressed toggle");
  assert.match(await p.locator(".hear-btn").textContent(), /Stop$/);
  assert.deepEqual(await lowContrast("#story-try, #story-hear"), [], "text contrast, pressed states");
  await p.locator(".hear-btn").click();
  assert.deepEqual(await still([".try-chip", ".hear-btn"]), [], "reduced motion: no transitions");
  assert.deepEqual(await small("#story-try button, #story-hear button, #story-hear select, .skip"), []);
  assert.equal(await over(), 0);

  // Pyramid: Find your cohort.
  await p.goto("about:blank");
  await p.goto(BASE + "#/story/ageing?at=2025");
  await p.locator(".cohort-year").waitFor({ timeout: 15000 });
  const t = await tabTo(".cohort-year");
  assert.ok(t?.fv && t.ring, "cohort input: reachable with a visible ring");
  assert.equal(await p.evaluate(() => document.getElementById(document.querySelector(".cohort-year").getAttribute("aria-describedby"))?.textContent), "Stays on this device.");
  await p.keyboard.type("1990");
  await p.keyboard.press("Enter");
  assert.equal(await p.locator(".cohort-out").getAttribute("aria-live"), "polite");
  assert.match(await p.locator(".cohort-out").textContent(), /^Born 1990: /);
  for (const sel of [".cohort-go", ".cohort-forget"]) { const x = await tabTo(sel); assert.ok(x?.fv && x.ring, `${sel}: reachable with a visible ring`); }
  assert.deepEqual(await lowContrast(".cohort-form, .pyramid-readout"), []);
  assert.deepEqual(await small(".cohort-form input, .cohort-form button"), []);
  assert.equal(await over(), 0);

  // Home: Higher or lower?
  await p.goto("about:blank");
  await p.goto(BASE);
  await p.locator("#hol .hol-card").scrollIntoViewIfNeeded();
  await p.locator("#hol .hol-opt").first().waitFor({ timeout: 15000 });
  const h = await tabTo(".hol-opt");
  assert.ok(h?.fv && h.ring, "game options: reachable with a visible ring");
  await p.keyboard.press("Enter");
  assert.equal(await p.locator(".hol-result").getAttribute("aria-live"), "polite");
  assert.match(await p.locator(".hol-result .sr-only").textContent(), /^ Streak \d+ · best \d+\.$/, "the streak is announced with the result");
  assert.equal(await p.evaluate(() => document.activeElement.classList.contains("hol-next")), true);
  assert.deepEqual(await lowContrast("#hol"), [], "text contrast, revealed state");
  assert.deepEqual(await still([".hol-bar i", ".hol-opt"]), []);
  assert.deepEqual(await small("#hol button, #hol a"), []);
  assert.equal(await over(), 0);
  assert.deepEqual(errors, []);
  await ctx.close();
});

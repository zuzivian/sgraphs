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
const PORT = 4791;
const BASE = `http://localhost:${PORT}/`;
let server, browser, chromium;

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
  const errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
  await p.route("https://api-production.data.gov.sg/**", (r) => {
    const n = new URL(r.request().url()).searchParams.get("page") || "1";
    r.fulfill({ contentType: "application/json", body: fx(`catalog-page-${n}.json`), headers: { "access-control-allow-origin": "*" } });
  });
  await p.route("https://data.gov.sg/api/action/**", (r) => {
    const id = new URL(r.request().url()).searchParams.get("resource_id");
    const f = `rows-${id}.json`;
    if (failRows || !existsSync(new URL(`./fixtures/${f}`, import.meta.url))) return r.fulfill({ status: 404, body: "{}", headers: { "access-control-allow-origin": "*" } });
    r.fulfill({ contentType: "application/json", body: fx(f), headers: { "access-control-allow-origin": "*" } });
  });
  return { p, ctx, errors };
}
const shot = async (p, name) => { if (process.env.SCREENSHOTS) await p.screenshot({ path: `${process.env.SCREENSHOTS}/${name}.png`, fullPage: false }); };

test("home lists datasets, search filters, dataset renders a line chart", async () => {
  const { p, ctx, errors } = await page(1280);
  await p.goto(BASE);
  await p.getByText(/chartable datasets from/).waitFor({ timeout: 15000 });
  assert.equal(await p.locator(".results .card").count(), 9, "non-CSV filtered out");
  await shot(p, "after-home-1280");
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
  await shot(p, "after-home-390");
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

test("footer carries the licence notice", async () => {
  const { p, ctx } = await page(1280);
  await p.goto(BASE);
  assert.match(await p.locator("footer").textContent(), /Unofficial\. Data from data\.gov\.sg under the Singapore Open Data Licence v1\.0/);
  await ctx.close();
});

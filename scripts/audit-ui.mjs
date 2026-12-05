// UI audit (local, not part of CI): every story and main page at 390 and 1280 px. Reports page
// overflow, clipped SVG text, unnamed controls, small tap targets and console errors.
// Usage: node scripts/audit-ui.mjs   (stories)   |   PAGES=1 node scripts/audit-ui.mjs   (pages)
// Polish audit: every story at 390 and 1280. Reports page overflow, clipped SVG text, unnamed
// controls, tiny tap targets, console errors and time to first chart mark.
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const ROOT = new URL("..", import.meta.url).pathname.replace(/\/$/, "");
const { storyFixtures } = await import(`${ROOT}/tests/fixtures/stories-json.mjs`);
const STORY = storyFixtures();
const PORT = 4799;
const server = spawn(process.execPath, [`${ROOT}/scripts/serve.mjs`, ROOT, String(PORT)], { stdio: "pipe" });
await new Promise((r) => server.stdout.once("data", r));
const browser = await chromium.launch();
const out = [];
const PAGES = process.env.PAGES ? ["#/", "#/explore", "#/topics", "#/topic/economy", "#/d/d_fx_resale_monthly", "#/d/d_fx_directory", "#/d/d_fx_bus_stops"] : null;
for (const width of [390, 1280]) for (const slug of PAGES || Object.keys(STORY)) {
  const ctx = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
  const p = await ctx.newPage();
  const errors = []; p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); // 404s are the mocks
  await p.route("**/stories/*.json", (r) => { const s = new URL(r.request().url()).pathname.split("/").pop().replace(".json", ""); return STORY[s] ? r.fulfill({ contentType: "application/json", body: STORY[s] }) : r.fulfill({ status: 404, body: "" }); });
  const fx = (f) => require("node:fs").readFileSync(`${ROOT}/tests/fixtures/${f}`, "utf8");
  await p.route("**/catalog.json", (r) => r.fulfill({ status: 404, body: "" }));
  await p.route("https://api-production.data.gov.sg/**", (r) => r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: fx(`catalog-page-${new URL(r.request().url()).searchParams.get("page") || 1}.json`) }));
  await p.route("https://data.gov.sg/api/action/**", (r) => { const id = new URL(r.request().url()).searchParams.get("resource_id"); try { r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: fx(`rows-${id}.json`) }); } catch { r.fulfill({ status: 404, body: "{}" }); } });
  const t0 = Date.now();
  await p.goto(`http://localhost:${PORT}/${PAGES ? slug : `#/story/${slug}`}`);
  if (PAGES) await p.waitForTimeout(2500);
  else { await p.locator("#story-chart svg").first().waitFor({ timeout: 15000 }); }
  const tChart = Date.now() - t0;
  if (!PAGES) { await p.locator(".story-plot, .bubble-plot").first().focus(); await p.keyboard.press("End"); await p.waitForTimeout(400); }
  const r = await p.evaluate(() => {
    const issues = [];
    const de = document.documentElement;
    if (de.scrollWidth > de.clientWidth + 1) issues.push(`page overflows horizontally by ${de.scrollWidth - de.clientWidth}px`);
    for (const svg of document.querySelectorAll("#story-chart svg, #chart svg, main svg")) {
      const sb = svg.getBoundingClientRect();
      for (const t of svg.querySelectorAll("text")) {
        if (t.closest("[visibility=hidden]") || getComputedStyle(t).visibility === "hidden" || !t.textContent.trim()) continue;
        const b = t.getBoundingClientRect();
        if (!b.width) continue;
        if (b.left < sb.left - 2 || b.right > sb.right + 2) issues.push(`text clipped (${Math.round(Math.max(sb.left - b.left, b.right - sb.right))}px): "${t.textContent.trim().slice(0, 40)}"`);
      }
    }
    for (const el of document.querySelectorAll("button, input, select, a[href]")) {
      if (el.type === "hidden" || el.closest("[hidden]") || !el.getClientRects().length) continue;
      const name = el.getAttribute("aria-label") || el.textContent.trim() || (el.id && document.querySelector(`label[for="${el.id}"]`)?.textContent.trim()) || el.closest("label")?.textContent.trim() || el.getAttribute("title") || el.getAttribute("placeholder");
      if (!name) issues.push(`unnamed ${el.tagName.toLowerCase()}${el.type ? `[${el.type}]` : ""} ${el.className}`);
      const b = el.getBoundingClientRect();
      if ((el.tagName === "BUTTON" || el.tagName === "SELECT") && (b.height < 24 || b.width < 24)) issues.push(`small target ${el.tagName.toLowerCase()} ${Math.round(b.width)}x${Math.round(b.height)} "${(el.textContent || "").trim().slice(0, 20)}"`);
    }
    return issues;
  });
  out.push({ width, slug, tChart, issues: [...new Set(r)], errors });
  await ctx.close();
}
await browser.close(); server.kill();
for (const o of out) console.log(`${o.width} ${o.slug} chart=${o.tChart}ms ${o.issues.length || o.errors.length ? "" : "OK"}${o.issues.map((x) => `\n   - ${x}`).join("")}${o.errors.map((x) => `\n   ! ${x}`).join("")}`);

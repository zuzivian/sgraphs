// Static build: copies the site into dist/ and (best effort) snapshots the dataset catalogue
// to dist/catalog.json so visitors don't each page through the API. No dependencies.
//   SKIP_SNAPSHOT=1 npm run build   -> skip the network step
import { rmSync, mkdirSync, cpSync, writeFileSync } from "node:fs";
import { parseCatalogPage } from "../src/parse.js";
import { UPSTREAM } from "../src/config.js";
const CONFIG = { ...UPSTREAM, minIntervalMs: 2200 };

const out = new URL("../dist/", import.meta.url);
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
for (const f of ["index.html", "favicon.svg"]) cpSync(new URL(`../${f}`, import.meta.url), new URL(f, out));
cpSync(new URL("../src/", import.meta.url), new URL("src/", out), { recursive: true });
console.log("copied site -> dist/");

if (process.env.SKIP_SNAPSHOT) { console.log("SKIP_SNAPSHOT set; no catalogue snapshot"); process.exit(0); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function get(url) {
  for (let i = 0; i < 4; i++) {
    const res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(20000) });
    if (res.status === 429 || res.status >= 500) {
      const ra = Number(res.headers.get("Retry-After"));
      await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(60, ra) * 1000 : 11000 * (i + 1));
      continue;
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return res.json();
  }
  throw new Error(`gave up on ${url}`);
}
try {
  const deadline = Date.now() + 6 * 60 * 1000;
  const first = parseCatalogPage(await get(`${CONFIG.catalogBase}/datasets?page=1`));
  const all = [...first.datasets];
  for (let p = 2; p <= first.pages; p++) {
    if (Date.now() > deadline) throw new Error("snapshot took too long");
    await sleep(CONFIG.minIntervalMs);
    const page = parseCatalogPage(await get(`${CONFIG.catalogBase}/datasets?page=${p}`));
    if (!page.datasets.length) break;
    all.push(...page.datasets);
    process.stdout.write(`\rcatalogue page ${p}/${first.pages}`);
  }
  const datasets = [...new Map(all.map((d) => [d.id, d])).values()];
  writeFileSync(new URL("catalog.json", out), JSON.stringify({ fetchedAt: new Date().toISOString(), datasets }));
  console.log(`\nwrote dist/catalog.json (${datasets.length} datasets)`);
} catch (e) {
  console.warn(`\ncatalogue snapshot skipped (${e.message}); the site will fetch it at runtime`);
}

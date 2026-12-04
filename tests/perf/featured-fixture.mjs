// Writes <dir>/featured.json from fixtures, as a production build would from live data.
//   node tests/perf/featured-fixture.mjs <repoDir> <outDir>
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
const [repo, out] = process.argv.slice(2).map((p) => resolve(p));
const imp = (p) => import(pathToFileURL(`${repo}/${p}`).href);
const { FEATURED } = await imp("src/featured.js");
const { summarize, caption } = await imp("src/insights.js");
const { parseRows } = await imp("src/parse.js");
const CYCLE = ["rows-d_fx_cpi_wide.json", "rows-d_fx_resale_monthly.json", "rows-d_fx_bus_stops.json"];
const cards = {};
const prebake = process.argv.includes("--prebake") && existsSync(`${repo}/src/config.js`);
FEATURED.forEach((f, i) => {
  const rows = parseRows(JSON.parse(readFileSync(new URL(`../fixtures/${CYCLE[i % 3]}`, import.meta.url))));
  const s = summarize(rows, { prefer: f.prefer, unit: f.unit });
  cards[f.id] = s ? { ...s, captionText: (caption(s, f.caption) || caption(s, "auto"))?.text } : null;
  if (prebake) {
    mkdirSync(`${out}/data`, { recursive: true });
    writeFileSync(`${out}/data/${f.id}.json`, JSON.stringify({ builtAt: "fixture", fields: rows.fields, records: rows.records, total: rows.total, window: "all" }));
  }
});
writeFileSync(`${out}/featured.json`, JSON.stringify({ builtAt: new Date().toISOString(), cards }));
console.log("featured.json written");

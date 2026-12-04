// One-off: count HDB resale transactions per town per month for 2008-2016 from data.gov.sg's
// three frozen historical resale tables, for bubble size in the "HDB towns" story.
//
// The tables are found by TITLE in the catalogue snapshot (never a guessed id) and must each
// match exactly once; each table's months are checked against the range its title promises.
// Every month is taken from one table only, so overlaps can't double-count; quarters that are
// partial or mix approval-date and registration-date months are reported.
//
// scripts/build.mjs runs this automatically when data/frozen/resale-counts-2008-2016.json is
// missing (and prints the result to the log for committing). To run it by hand after a build:
//   node scripts/freeze-resale-history.mjs   (reads dist/catalog.json, writes the frozen file)
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { findHistorical, countByMonth, mergeMonths, freezeToJson, frozenComplete, FROZEN_RANGE } from "../src/resalecounts.js";

export const FROZEN_FILE = new URL("../data/frozen/resale-counts-2008-2016.json", import.meta.url);

/** Fetch and count. `fetchTable(id)` -> { records, fields, total }. Returns the frozen JSON object. */
export async function freezeResaleHistory({ datasets, fetchTable, log = console.log }) {
  const tables = findHistorical(datasets);
  const sources = [];
  for (const t of tables) {
    log(`freeze: ${t.key} -> ${t.id} "${t.name}"`);
    const rows = await fetchTable(t.id);
    if (rows.total && rows.records.length < rows.total) throw new Error(`${t.id}: only ${rows.records.length} of ${rows.total} rows fetched`);
    const { months, rows: n } = countByMonth(rows);
    const ks = [...months.keys()].sort();
    const first = ks[0], last = ks.at(-1);
    log(`freeze:   ${n} rows, months ${first}..${last} (title promises ${t.expect[0]}..${t.expect[1]})`);
    if (first !== t.expect[0] || last !== t.expect[1])
      log(`freeze:   WARN month range differs from the title`);
    sources.push({ ...t, rows: n, first, last, months });
  }
  // Newest-basis tables first so a month present in two tables is taken from the registration-date one.
  const order = [...sources].sort((a, b) => (a.basis === b.basis ? 0 : a.basis === "registration" ? -1 : 1));
  const merged = mergeMonths(order, FROZEN_RANGE);
  for (const o of merged.overlaps) log(`freeze: overlap ${o.month}: kept ${o.kept}, skipped ${o.skipped}`);
  const c = frozenComplete(merged.months);
  if (!c.ok) throw new Error(`frozen months incomplete, missing: ${c.missing.join(", ")}`);
  for (const mk of ["2012-02", "2012-03", "2014-12", "2015-01", "2016-12"]) log(`freeze: boundary ${mk} from ${merged.monthSource.get(mk)}`);
  return freezeToJson({ sources, ...merged }, new Date().toISOString());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { fetchTable } = await import("./net.mjs");
  const cat = JSON.parse(readFileSync(new URL("../dist/catalog.json", import.meta.url), "utf8"));
  const frozen = await freezeResaleHistory({ datasets: cat.datasets, fetchTable });
  mkdirSync(new URL("./", FROZEN_FILE), { recursive: true });
  writeFileSync(FROZEN_FILE, JSON.stringify(frozen) + "\n");
  console.log(`wrote ${fileURLToPath(FROZEN_FILE)}`);
}

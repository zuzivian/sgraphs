// Polite data.gov.sg client for build-time scripts: one request every 2.2 s (under the
// unauthenticated limit), retries on 429/5xx with Retry-After, and full-table paging.
import { UPSTREAM } from "../src/config.js";
import { parseRows } from "../src/parse.js";

const INTERVAL_MS = 2200;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;
export let requests = 0;
export async function get(url) {
  for (let i = 0; i < 6; i++) {
    const wait = last + INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    requests++;
    let res;
    try { res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(30000) }); }
    catch (e) { if (i < 5) { await sleep(5000); continue; } throw e; }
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

/** Every row of a datastore table, 2,500 per request, up to `max` rows. */
export async function fetchTable(id, { max = Infinity, onPage } = {}) {
  const records = []; let fields = [], total = 0;
  for (let offset = 0; offset < max; offset += 2500) {
    const page = parseRows(await get(`${UPSTREAM.datastoreBase}/datastore_search?resource_id=${encodeURIComponent(id)}&limit=2500&offset=${offset}`));
    if (!fields.length) fields = page.fields;
    total = page.total;
    records.push(...page.records);
    onPage?.(records.length, total);
    if (page.records.length < 2500 || records.length >= total) break;
  }
  return { records, fields, total };
}

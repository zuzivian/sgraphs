// Polite data.gov.sg client for build-time scripts: one request every 2.2 s (under the
// unauthenticated limit), retries on 429/5xx with Retry-After, and full-table paging.
// It also degrades so a build always finishes with a valid dist/:
//   - BUILD_MAX_MINUTES: a time budget from process start; once spent, every request fails at once
//     (the rest of the build falls back to the previous site's files) and 429 waits never run past it.
//   - after 3 requests in a row fail with network errors (DNS, refused, proxy, reset), upstream is
//     treated as down and later requests fail at once instead of retrying for minutes each.
// NET_INTERVAL_MS / NET_RETRY_WAIT_MS shorten the pacing (tests only; keep the defaults for real builds).
import { UPSTREAM } from "../src/config.js";
import { parseRows } from "../src/parse.js";

const INTERVAL_MS = process.env.NET_INTERVAL_MS != null ? Number(process.env.NET_INTERVAL_MS) : 2200;
const RETRY_WAIT_MS = process.env.NET_RETRY_WAIT_MS != null ? Number(process.env.NET_RETRY_WAIT_MS) : 5000;
const DEADLINE = process.env.BUILD_MAX_MINUTES ? Date.now() + Number(process.env.BUILD_MAX_MINUTES) * 60000 : Infinity;
const DOWN_AFTER = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0, netFailsInARow = 0;
export let requests = 0;
/** { down, budgetSpent } for the build log. */
export const netState = () => ({ down: netFailsInARow >= DOWN_AFTER, budgetSpent: Date.now() > DEADLINE });
const budgetLeft = () => DEADLINE - Date.now();

/** GET JSON. With { only429: true }, a network error or 5xx fails at once (no retries); 429s still wait. */
export async function get(url, { only429 = false } = {}) {
  for (let i = 0; i < 6; i++) {
    if (netFailsInARow >= DOWN_AFTER) throw new Error("upstream unreachable (3 requests in a row failed); skipped");
    if (budgetLeft() <= 0) throw new Error("build time budget (BUILD_MAX_MINUTES) spent; skipped");
    const wait = last + INTERVAL_MS - Date.now();
    if (wait > 0) await sleep(wait);
    last = Date.now();
    requests++;
    let res;
    try { res = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(Math.max(1000, Math.min(30000, budgetLeft()))) }); }
    catch (e) {
      if (i < 5 && !only429) { await sleep(Math.min(RETRY_WAIT_MS, Math.max(0, budgetLeft()))); continue; }
      netFailsInARow++;
      throw e;
    }
    netFailsInARow = 0;
    if (only429 && res.status >= 500) throw new Error(`HTTP ${res.status} for ${url}`);
    if (res.status === 429 || res.status >= 500) {
      const ra = Number(res.headers.get("Retry-After"));
      const pause = Number.isFinite(ra) && ra > 0 ? Math.min(60, ra) * 1000 : (RETRY_WAIT_MS * 2.2) * (i + 1);
      if (pause >= budgetLeft()) throw new Error(`HTTP ${res.status} and no time budget left to wait; skipped`);
      await sleep(pause);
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

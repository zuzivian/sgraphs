import { CONFIG } from "./config.js";
import { parseCatalogPage, parseRows, parseDatasetMeta } from "./parse.js";

// ---------- small cache: memory first, then Web Storage (best effort) ----------
// Catalogue -> localStorage with a TTL; rows -> sessionStorage (cleared with the tab).
const mem = new Map();
const PREFIX = "sgraphs:v1:";
const store = (kind) => { try { return kind === "session" ? sessionStorage : localStorage; } catch { return null; } };

/** Drop all cached data (memory and Web Storage). */
export function clearCache() {
  mem.clear();
  for (const kind of ["local", "session"]) {
    try { const st = store(kind); if (st) for (const k of Object.keys(st)) if (k.startsWith(PREFIX)) st.removeItem(k); } catch {}
  }
}
function cacheGet(key, { kind = "local", ttl = Infinity } = {}) {
  if (mem.has(key)) return mem.get(key);
  try {
    const raw = store(kind)?.getItem(PREFIX + key);
    if (!raw) return null;
    const { at, value } = JSON.parse(raw);
    if (Date.now() - at > ttl) return null;
    mem.set(key, value);
    return value;
  } catch { return null; }
}
function cacheSet(key, value, { kind = "local", maxBytes = 2_000_000 } = {}) {
  mem.set(key, value);
  try {
    const raw = JSON.stringify({ at: Date.now(), value });
    if (raw.length < maxBytes) store(kind)?.setItem(PREFIX + key, raw);
  } catch { /* quota or private mode: memory cache is enough */ }
}

// ---------- one polite request queue ----------
// ---------- one polite, rate-limited queue ----------
// data.gov.sg resets its unauthenticated limits every 10 s; the strictest published figure we know
// (datastore search, no key) is 4 calls per 10 s. Instead of spacing every call 2.2 s apart, allow up
// to CONFIG.ratePerWindow starts per CONFIG.rateWindowMs (sliding window): the first few requests of
// a page view go out at once, and the long-run rate is no higher than before. A 429 pauses the
// whole queue until Retry-After has passed. Requests a person is waiting on go before "low" ones.
const pending = [];
const starts = [];
let pausedUntil = 0;
let pumping = false;
let wake = null; // resolves the pump's current nap early when new work arrives
const nap = (ms) => new Promise((res) => { const t = setTimeout(res, ms); wake = () => { clearTimeout(t); res(); }; });
const sleep = (ms, signal) => new Promise((res, rej) => {
  const t = setTimeout(res, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); rej(new DOMException("Aborted", "AbortError")); }, { once: true });
});
function slotWait(now = Date.now()) {
  while (starts.length && now - starts[0] >= CONFIG.rateWindowMs) starts.shift();
  const pause = pausedUntil - now;
  const full = starts.length >= CONFIG.ratePerWindow ? starts[0] + CONFIG.rateWindowMs - now : 0;
  return Math.max(pause, full, 0);
}
async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    while (pending.length) {
      for (let i = pending.length - 1; i >= 0; i--) if (pending[i].signal?.aborted) pending.splice(i, 1)[0].reject(new DOMException("Aborted", "AbortError"));
      if (!pending.length) break;
      const wait = slotWait();
      if (wait > 0) { await nap(Math.min(wait, 250)); continue; } // re-check often so aborts drop quickly
      let i = pending.findIndex((t) => !t.low);
      if (i < 0) {
        // Only low-priority work waiting: keep CONFIG.reservedSlots free for whatever a person
        // does next (open a dataset, load more), so background cards never make them wait.
        const cap = Math.max(1, CONFIG.ratePerWindow - CONFIG.reservedSlots); // always at least one slot
        if (starts.length >= cap) { await nap(Math.max(10, Math.min(starts[0] + CONFIG.rateWindowMs - Date.now(), 250))); continue; }
        i = 0;
      }
      const t = pending.splice(i, 1)[0];
      starts.push(Date.now());
      t.resolve();
    }
  } finally { pumping = false; }
}
/** Wait for a request slot. */
function acquire({ signal, low = false } = {}) {
  if (signal?.aborted) return Promise.reject(new DOMException("Aborted", "AbortError"));
  return new Promise((resolve, reject) => { pending.push({ resolve, reject, signal, low }); wake?.(); pump(); });
}
/** Request slots free right now in the rate window (prefetch uses this to stay out of the way). */
export function freeSlots() { slotWait(); return Date.now() < pausedUntil ? 0 : Math.max(0, CONFIG.ratePerWindow - starts.length - pending.length); }
/** Test hook: forget rate-limit state. */
export function resetQueue() { starts.length = 0; pausedUntil = 0; }

export class ApiError extends Error {
  constructor(message, { status, kind } = {}) { super(message); this.status = status; this.kind = kind; }
}

/** Fetch JSON through the shared limiter, retrying 429/5xx with backoff. */
export async function getJSON(url, { signal, retries = 3, low = false } = {}) {
  for (let attempt = 0; ; attempt++) {
    await acquire({ signal, low });
    let res;
    try {
      res = await fetch(url, { signal, headers: { Accept: "application/json" }, credentials: "omit" });
    } catch (e) {
      if (e.name === "AbortError") throw e;
      if (attempt < 1) { await sleep(1500, signal); continue; }
      throw new ApiError("Couldn't reach data.gov.sg. Check your connection and try again.", { kind: "network" });
    }
    if (res.status === 429 || res.status >= 500) {
      if (attempt < retries) {
        const wait = retryAfterMs(res.headers.get("Retry-After"), attempt);
        if (res.status === 429) pausedUntil = Math.max(pausedUntil, Date.now() + wait);
        await sleep(wait, signal);
        continue;
      }
      throw new ApiError(
        res.status === 429 ? "data.gov.sg is rate-limiting requests right now. Wait a few seconds and retry." : `data.gov.sg returned an error (${res.status}).`,
        { status: res.status, kind: res.status === 429 ? "rate" : "server" }
      );
    }
    if (!res.ok) throw new ApiError(`Request failed (${res.status}).`, { status: res.status, kind: "http" });
    return res.json();
  }
}

/** Honour Retry-After (seconds or HTTP date, capped at 60 s); else back off from the 10 s window. */
export function retryAfterMs(header, attempt = 0, now = Date.now()) {
  if (header) {
    const secs = Number(header);
    if (Number.isFinite(secs) && secs >= 0) return Math.min(60_000, secs * 1000);
    const at = Date.parse(header);
    if (!Number.isNaN(at)) return Math.min(60_000, Math.max(0, at - now));
  }
  return 10_000 * (attempt + 1);
}

// ---------- catalogue ----------

/**
 * Load the dataset catalogue WITHOUT crawling it. Order:
 *   1. memory/localStorage cache (24 h)
 *   2. the build-time snapshot ./catalog.json (complete or partial)
 *   3. only the first `CONFIG.initialPages` live pages
 * Returns { datasets, source, fetchedAt, pages, nextPage } where nextPage is the next live page
 * to fetch with loadMoreCatalog(), or null when the catalogue is complete.
 */
export async function loadCatalog({ signal, onProgress } = {}) {
  const cached = cacheGet("catalog", { ttl: CONFIG.catalogTtlMs });
  if (cached?.datasets?.length) return { ...cached, source: "cache" };

  try {
    const res = await fetch(CONFIG.snapshotUrl, { signal });
    if (res.ok) {
      const snap = await res.json();
      if (Array.isArray(snap.datasets) && snap.datasets.length) {
        const value = {
          datasets: snap.datasets,
          fetchedAt: snap.fetchedAt,
          pages: snap.pages ?? null,
          nextPage: snap.complete === false && snap.pagesFetched ? snap.pagesFetched + 1 : null,
        };
        cacheSet("catalog", value, { maxBytes: 4_000_000 });
        return { ...value, source: "snapshot" };
      }
    }
  } catch (e) { if (e.name === "AbortError") throw e; }

  const value = await fetchCatalogPages({ datasets: [], nextPage: 1 }, CONFIG.initialPages, { signal, onProgress });
  return { ...value, source: "live" };
}

/** Fetch `count` more live pages onto a partial catalogue; returns the updated catalogue. */
export async function loadMoreCatalog(current, { signal, onProgress, count = CONFIG.morePages } = {}) {
  if (!current.nextPage) return current;
  return fetchCatalogPages(current, count, { signal, onProgress });
}

async function fetchCatalogPages(current, count, { signal, onProgress }) {
  const all = current.datasets.slice();
  let pages = current.pages ?? null;
  let page = current.nextPage;
  const stop = page + count;
  for (; page < stop && (pages == null || page <= pages); page++) {
    const next = parseCatalogPage(await getJSON(`${CONFIG.catalogBase}/datasets?page=${page}`, { signal }));
    pages = next.pages;
    if (!next.datasets.length) { pages = page - 1; break; }
    all.push(...next.datasets);
    onProgress?.({ datasets: dedupe(all), page, pages });
  }
  const value = { datasets: dedupe(all), fetchedAt: new Date().toISOString(), pages, nextPage: pages != null && page <= pages ? page : null };
  cacheSet("catalog", value, { maxBytes: 4_000_000 });
  return value;
}

/** Look up one dataset by id (for deep links to datasets not in the loaded catalogue). */
export async function loadDatasetMeta(id, { signal, low = false } = {}) {
  const key = "meta:" + id;
  const cached = cacheGet(key, { kind: "session" });
  if (cached) return cached;
  const meta = parseDatasetMeta(await getJSON(`${CONFIG.catalogBase}/datasets/${encodeURIComponent(id)}/metadata`, { signal, low }), id);
  if (meta) cacheSet(key, meta, { kind: "session" });
  return meta;
}
const dedupe = (list) => [...new Map(list.map((d) => [d.id, d])).values()];

// ---------- rows ----------

/**
 * Load up to CONFIG.maxRows rows of one dataset.
 *  1. memory / sessionStorage cache (1 h)
 *  2. a pre-baked static file written by the build for featured datasets (./data/<id>.json)
 *  3. datastore_search, newest rows first (sort=_id desc): the first page is handed to
 *     onPartial() at once so the page can draw, then the remaining pages are fetched in parallel
 *     (within the rate limiter) and the full result is returned.
 * If the API rejects the sort, fall back to its default order and say so (window: "first").
 */
const inflight = new Map(); // id -> promise of an un-cancellable (prefetch) load
export async function loadRows(id, opts = {}) {
  // A prefetch for this dataset is already running: wait for it instead of fetching twice.
  if (inflight.has(id) && !opts.max) {
    const v = await inflight.get(id).catch(() => null);
    if (v) return v;
  }
  return loadRowsNow(id, opts);
}
async function loadRowsNow(id, { signal, onProgress, onPartial, low = false, max = CONFIG.maxRows } = {}) {
  // max > CONFIG.maxRows: "count all" for record tables; cached under its own key, never pre-baked.
  const key = max === CONFIG.maxRows ? "rows:" + id : `rows:${id}:${max}`;
  const cached = cacheGet(key, { kind: "session", ttl: CONFIG.rowsTtlMs });
  if (cached) return cached;

  if (max === CONFIG.maxRows) try {
    const res = await fetch(CONFIG.prebakedUrl(id), { signal });
    if (res.ok) {
      const v = await res.json();
      if (Array.isArray(v.records) && Array.isArray(v.fields)) {
        const value = { records: v.records, fields: v.fields, total: v.total, truncated: v.total > v.records.length, window: v.window || "all", prebaked: true, builtAt: v.builtAt };
        cacheSet(key, value, { kind: "session", maxBytes: 1_500_000 });
        return value;
      }
    }
  } catch (e) { if (e.name === "AbortError") throw e; }

  let sorted = true;
  const url = (offset) => `${CONFIG.datastoreBase}/datastore_search?resource_id=${encodeURIComponent(id)}&limit=${CONFIG.rowsPageSize}&offset=${offset}${sorted ? "&sort=" + encodeURIComponent("_id desc") : ""}`;
  let first;
  try {
    first = parseRows(await getJSON(url(0), { signal, low }));
  } catch (e) {
    if (e.name === "AbortError" || !(e.kind === "http" || /Data error|Unexpected/.test(e.message))) throw e;
    sorted = false;
    first = parseRows(await getJSON(url(0), { signal, low }));
  }
  const total = first.total;
  const want = Math.min(total, max);
  const records = first.records.slice();
  const windowOf = (n) => (total > n ? (sorted ? "latest" : "first") : "all");
  onProgress?.({ loaded: records.length, total });
  if (records.length < want && first.records.length === CONFIG.rowsPageSize) {
    onPartial?.({ records: records.slice(), fields: first.fields, total, truncated: true, window: windowOf(records.length), partial: true });
    const offsets = [];
    for (let o = CONFIG.rowsPageSize; o < want; o += CONFIG.rowsPageSize) offsets.push(o);
    let loaded = records.length;
    const pages = await Promise.all(offsets.map((o) => getJSON(url(o), { signal, low }).then((j) => {
      const p = parseRows(j);
      loaded += p.records.length;
      onProgress?.({ loaded, total });
      return p.records;
    })));
    for (const p of pages) records.push(...p);
  }
  const value = { records, fields: first.fields, total, truncated: total > records.length, window: windowOf(records.length) };
  cacheSet(key, value, { kind: "session", maxBytes: 1_500_000 });
  return value;
}

/**
 * Warm the cache for a dataset a person is about to open (hover/focus).
 * Featured datasets: fetch the static pre-baked file (free). Others: load rows at low priority,
 * and only when the rate window is mostly free, so a prefetch never delays a real click.
 * A click while the prefetch runs reuses it (see loadRows).
 */
export function prefetchRows(id, { prebakedOnly = false } = {}) {
  if (inflight.has(id) || mem.has("rows:" + id) || cacheGet("rows:" + id, { kind: "session", ttl: CONFIG.rowsTtlMs })) return;
  if (!prebakedOnly && freeSlots() < 3) return;
  const p = prebakedOnly
    ? fetch(CONFIG.prebakedUrl(id)).then((r) => (r.ok ? r.json() : null)).then((v) => {
        if (!v || !Array.isArray(v.records)) return null;
        const value = { records: v.records, fields: v.fields, total: v.total, truncated: v.total > v.records.length, window: v.window || "all", prebaked: true };
        cacheSet("rows:" + id, value, { kind: "session", maxBytes: 1_500_000 });
        return value;
      })
    : loadRowsNow(id, { low: true });
  inflight.set(id, p);
  p.catch(() => null).finally(() => inflight.delete(id));
}

// ---------- featured cards ----------

let featuredSnap;
/** Precomputed card summaries written by the build (dist/featured.json); {} if absent. */
export async function loadFeaturedSnapshot({ signal } = {}) {
  if (featuredSnap) return featuredSnap;
  try {
    const res = await fetch(CONFIG.featuredUrl, { signal });
    featuredSnap = res.ok ? (await res.json()).cards || {} : {};
  } catch (e) { if (e.name === "AbortError") throw e; featuredSnap = {}; }
  return featuredSnap;
}

/**
 * One featured card: precomputed summary, else cache, else ONE queued row request.
 * Resolves to a summary object or null (card should be hidden).
 */
export async function loadCard(id, summarizeFn, { signal } = {}) {
  const snap = await loadFeaturedSnapshot({ signal });
  if (id in snap) return snap[id];
  const key = "card:" + id;
  const cached = cacheGet(key, { ttl: CONFIG.catalogTtlMs });
  if (cached) return cached.summary;
  let summary = null;
  try {
    const url = `${CONFIG.datastoreBase}/datastore_search?resource_id=${encodeURIComponent(id)}&limit=${CONFIG.rowsPageSize}`;
    summary = summarizeFn(parseRows(await getJSON(url, { signal, retries: 1, low: true })));
  } catch (e) {
    if (e.name === "AbortError") throw e;
    return null; // don't cache failures: may be transient
  }
  cacheSet(key, { summary }, { maxBytes: 200_000 });
  return summary;
}

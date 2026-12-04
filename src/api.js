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
let last = 0;
// One queue, one request at a time. "low" priority work (featured cards) always yields to
// anything a person is waiting on (catalogue pages, dataset rows, metadata).
const pending = [];
let pumping = false;
async function pump() {
  if (pumping) return;
  pumping = true;
  while (pending.length) {
    let i = pending.findIndex((t) => !t.low);
    if (i < 0) i = 0;
    const t = pending.splice(i, 1)[0];
    try { t.resolve(await t.run()); } catch (e) { t.reject(e); }
  }
  pumping = false;
}
const sleep = (ms, signal) => new Promise((res, rej) => {
  const t = setTimeout(res, ms);
  signal?.addEventListener("abort", () => { clearTimeout(t); rej(new DOMException("Aborted", "AbortError")); }, { once: true });
});

export class ApiError extends Error {
  constructor(message, { status, kind } = {}) { super(message); this.status = status; this.kind = kind; }
}

/** Fetch JSON through a single spaced-out queue, retrying 429/5xx with backoff. */
export function getJSON(url, { signal, retries = 3, low = false } = {}) {
  const run = async () => {
    for (let attempt = 0; ; attempt++) {
      const wait = last + CONFIG.minIntervalMs - Date.now();
      if (wait > 0) await sleep(wait, signal);
      last = Date.now();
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
          await sleep(retryAfterMs(res.headers.get("Retry-After"), attempt), signal);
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
  };
  return new Promise((resolve, reject) => {
    pending.push({ run: () => (signal?.aborted ? Promise.reject(new DOMException("Aborted", "AbortError")) : run()), resolve, reject, low });
    pump();
  });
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

/** Load up to CONFIG.maxRows rows of one dataset via datastore_search. */
export async function loadRows(id, { signal, onProgress } = {}) {
  const key = "rows:" + id;
  const cached = cacheGet(key, { kind: "session" });
  if (cached) return cached;
  // Ask for the newest records first (sort=_id desc). Small tables arrive whole either way, and
  // big ones (e.g. 246k resale transactions) then show their latest rows, not their oldest.
  // If the API rejects the sort, fall back to its default order and say so.
  let sorted = true;
  const url = (offset) => `${CONFIG.datastoreBase}/datastore_search?resource_id=${encodeURIComponent(id)}&limit=${CONFIG.rowsPageSize}&offset=${offset}${sorted ? "&sort=" + encodeURIComponent("_id desc") : ""}`;
  const records = [];
  let fields = [], total = 0;
  for (let offset = 0; offset < CONFIG.maxRows; offset += CONFIG.rowsPageSize) {
    let page;
    try {
      page = parseRows(await getJSON(url(offset), { signal }));
    } catch (e) {
      if (e.name === "AbortError" || !sorted || offset > 0 || !(e.kind === "http" || /Data error|Unexpected/.test(e.message))) throw e;
      sorted = false; // retry this first page unsorted
      page = parseRows(await getJSON(url(offset), { signal }));
    }
    if (!fields.length) fields = page.fields;
    total = page.total;
    records.push(...page.records);
    onProgress?.({ loaded: records.length, total });
    if (page.records.length < CONFIG.rowsPageSize || records.length >= total) break;
  }
  const truncated = total > records.length;
  // "latest": the newest records by insertion order; "first": the API's default (oldest) order.
  const value = { records, fields, total, truncated, window: truncated ? (sorted ? "latest" : "first") : "all" };
  cacheSet(key, value, { kind: "session", maxBytes: 1_500_000 });
  return value;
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

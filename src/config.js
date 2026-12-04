// API endpoints. Documented at https://guide.data.gov.sg/developer-guide/dataset-apis
//
// Upstreams the app needs (the build-time snapshot always calls these directly):
//   GET https://api-production.data.gov.sg/v2/public/api/datasets?page=N
//   GET https://api-production.data.gov.sg/v2/public/api/datasets/<id>/metadata
//   GET https://data.gov.sg/api/action/datastore_search?resource_id=<id>&limit=<n>&offset=<n>
//
// On the production host the browser calls same-origin proxy paths instead, which a
// host rewrite must map 1:1 onto those upstreams:
//   /api/dgs/catalog/:path*  ->  https://api-production.data.gov.sg/v2/public/api/:path*
//   /api/dgs/action/:path*   ->  https://data.gov.sg/api/action/:path*
export const UPSTREAM = {
  catalogBase: "https://api-production.data.gov.sg/v2/public/api",
  datastoreBase: "https://data.gov.sg/api/action",
};
export const PROXIED_HOSTS = ["sggraphs.natwong.dev"];
export const PROXY = { catalogBase: "/api/dgs/catalog", datastoreBase: "/api/dgs/action" };

const host = typeof location !== "undefined" ? location.hostname : "";
const useProxy = PROXIED_HOSTS.includes(host);

export const CONFIG = {
  ...(useProxy ? PROXY : UPSTREAM),
  // Public dataset page (has the official CSV download button).
  datasetPage: (id) => `https://data.gov.sg/datasets/${encodeURIComponent(id)}/view`,
  // Pre-built catalogue snapshot written by `npm run build` (primary source).
  snapshotUrl: "./catalog.json",
  // Precomputed featured-card summaries written by `npm run build`.
  featuredUrl: "./featured.json",
  // Chart-ready rows for featured datasets, pre-baked by `npm run build`.
  prebakedUrl: (id) => `./data/${encodeURIComponent(id)}.json`,

  // Unauthenticated limits are small and reset every 10 s (HTTP 429 when exceeded). The strictest
  // published figure (datastore search, no key) is 4 calls / 10 s, so allow at most 4 request
  // starts in any 10.5 s window (sliding): no faster in the long run than the old 2.2 s spacing,
  // but no stall on the first requests of a page.
  ratePerWindow: 4,
  rateWindowMs: 10500,
  // Background (low-priority) requests may not use the last slots of a window.
  reservedSlots: 2,
  rowsPageSize: 2500,
  maxRows: 10000,
  catalogTtlMs: 24 * 60 * 60 * 1000,
  rowsTtlMs: 60 * 60 * 1000,
  // Without a snapshot, never crawl the catalogue: load this many pages, then "Load more".
  initialPages: 3,
  morePages: 3,
};

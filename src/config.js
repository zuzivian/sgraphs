// API endpoints. Documented at https://guide.data.gov.sg/developer-guide/dataset-apis
// If browsers are ever blocked by CORS, point these at a same-origin proxy instead.
export const CONFIG = {
  // GET {catalogBase}/datasets?page=N  -> list all datasets
  catalogBase: "https://api-production.data.gov.sg/v2/public/api",
  // GET {datastoreBase}/datastore_search?resource_id=d_...&limit=&offset=  -> rows
  datastoreBase: "https://data.gov.sg/api/action",
  // Public dataset page (has the official CSV download button).
  datasetPage: (id) => `https://data.gov.sg/datasets/${encodeURIComponent(id)}/view`,
  // Optional pre-built catalogue snapshot written by `npm run build`.
  snapshotUrl: "./catalog.json",

  // Unauthenticated limits are small and reset every 10 s (HTTP 429 when exceeded),
  // so all requests go through one queue spaced this far apart.
  minIntervalMs: 2200,
  rowsPageSize: 2500,
  maxRows: 10000,
  catalogTtlMs: 24 * 60 * 60 * 1000,
  rowsTtlMs: 6 * 60 * 60 * 1000,
};

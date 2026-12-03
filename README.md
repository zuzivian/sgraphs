# SGraphs

An unofficial, independent explorer that charts Singapore's open data. Search the
[data.gov.sg](https://data.gov.sg) catalogue by dataset or agency, open one, and get
a readable chart with a shareable link.

> Unofficial. Data from data.gov.sg under the Singapore Open Data Licence v1.0.
> Not affiliated with or endorsed by any government agency.

## Run it

Needs Node 20+. There are no dependencies to install.

```sh
npm run dev        # http://localhost:5173, serves the repo as-is (no build step)
npm test           # unit tests for the data parsing (node:test)
npm run test:e2e   # Playwright smoke test against recorded-shape fixtures
npm run build      # static site -> dist/
npm run preview    # serve dist/ on http://localhost:4173
```

`npm run test:e2e` needs Playwright with Chromium installed (`npm i -D playwright &&
npx playwright install chromium`, or a global install). It never calls the live API:
every data.gov.sg request is answered from `tests/fixtures/`.

## Deploying

`npm run build` writes a self-contained static site to **`dist/`**. Host that folder
anywhere static. There's no server code, no environment variables and no secrets.

During the build, `scripts/build.mjs` also tries to snapshot the dataset catalogue
into `dist/catalog.json`, so visitors don't each page through the catalogue API. If the
API is unreachable the build still succeeds and the site fetches the catalogue at
runtime. Set `SKIP_SNAPSHOT=1` to skip that step.

## How it works

| File | What it does |
| --- | --- |
| `src/config.js` | API endpoints, request spacing, cache TTLs |
| `src/api.js` | One throttled request queue, 429/5xx retry with backoff, memory + localStorage cache |
| `src/parse.js` | Pure parsing: catalogue/rows normalisation, period parsing, column inference, aggregation, search |
| `src/chart.js` | Dependency-free SVG line, column and bar charts with keyboard-readable tooltips |
| `src/app.js` | Hash routing, search UI, dataset view |

**APIs used** (see the [data.gov.sg developer guide](https://guide.data.gov.sg/developer-guide/dataset-apis)):

- `GET https://api-production.data.gov.sg/v2/public/api/datasets?page=N`: list all datasets
- `GET https://data.gov.sg/api/action/datastore_search?resource_id=<datasetId>&limit=2500&offset=<n>`: rows (at most 4 pages, i.e. 10,000 rows)
- The CSV link goes to the dataset's official page (`https://data.gov.sg/datasets/<id>/view`),
  because the download API returns signed URLs that expire after an hour.

**Rate limits and keys.** The APIs work without a key. Unauthenticated limits are low and
reset every 10 seconds, with HTTP 429 when exceeded. So the build-time catalogue snapshot
is the primary path. At runtime, requests go one at a time through a single queue
spaced 2.2 s apart, never in parallel. A 429 or 5xx waits for `Retry-After` (capped at
60 s), or else backs off, and retries. The catalogue is cached in localStorage for 24 h,
and rows in sessionStorage for the tab's lifetime. No API key is used or stored. If
you ever add one, keep it server-side, never in this repo.

**Same-origin proxy (production).** When the page is served from `sggraphs.natwong.dev`,
the browser calls same-origin paths instead of data.gov.sg directly (see `PROXIED_HOSTS`
in `src/config.js`). The host **must** rewrite them 1:1, preserving the query string:

| Browser calls | Rewrite to |
| --- | --- |
| `/api/dgs/catalog/:path*` | `https://api-production.data.gov.sg/v2/public/api/:path*` |
| `/api/dgs/action/:path*` | `https://data.gov.sg/api/action/:path*` |

Only these two upstream requests are made: `…/v2/public/api/datasets?page=N` and
`…/api/action/datastore_search?resource_id=…&limit=…&offset=…`. Everywhere else
(local dev, previews), the browser calls the upstreams directly. The build-time snapshot
always calls the upstreams directly from Node.

**Shareable URLs.** `#/d/<datasetId>?y=<column>&x=<column>&s=<split>&agg=sum|mean|count&type=line|bar`.
Search is shareable too: `#/?q=rainfall&agency=...`.

**Charts.** The column choice is automatic and can be overridden. A period column (year, month,
quarter, …) becomes a line chart over time, split by a low-cardinality column when there is one.
Tables with periods as columns (common in statistics tables) are reshaped first. Data
without a time column becomes a sorted horizontal bar chart. Each chart has an accessible table view.
If a dataset has nothing numeric to plot, the page says so plainly, links to it on data.gov.sg
and shows a sample of the rows instead of a broken chart.

## Fixtures

`tests/fixtures/` holds **synthetic** responses shaped like the documented API
(`npm run fixtures` regenerates them). The values are invented; don't read anything into them.

## Licence

Code: MIT (see `LICENSE`). Data: [Singapore Open Data Licence v1.0](https://data.gov.sg/open-data-licence).

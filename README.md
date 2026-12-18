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
Production deploys are Vercel git builds configured by `vercel.json`; see [DEPLOY.md](DEPLOY.md).

The build does three network steps, and none of them fails the build:

1. **Catalogue snapshot.** It pages through the whole catalogue (561 pages as of Dec 2026,
   one request every 2.2 s, about 21 min) into `dist/catalog.json`. This is the site's primary
   catalogue source. If it hits the time cap or an error, it writes a **partial** snapshot
   (`complete: false`, `pagesFetched`), and the site resumes from there on demand.
2. **Smoke fetch.** It fetches the metadata and the first 50 rows for 3 real datasets, then
   logs the raw response keys, what the parsers made of them and the chart they would draw.
   Read the build log to confirm the live response shapes.
3. **Featured cards.** It fetches one request per featured dataset and writes `dist/featured.json`.
   It logs `OK`, `HIDE` (not chartable or too big for a card) or `SKIP` (fetch failed; that card
   then loads in the browser), and gives up after 3 failures in a row.

**Reproducing the deploy build locally.** `npm run build:local` runs the same `scripts/build.mjs`
the deploy ran, with any of the variables below passed through. It first checks Node (20 or later)
and that the data hosts answer, and stops at once (exit 2) naming any that are blocked, instead of
logging retries for 40 minutes. It runs `npm test` first, as the deploy did (exit 4 on failure; `--no-test`
skips it). Then it checks `dist/` has every file a deploy needs (exit 3 if not)
and keeps the full log in `build.log`. Behind an HTTPS proxy it sets `NODE_USE_ENV_PROXY=1` so
Node's `fetch` uses `HTTPS_PROXY`. `npm run build:local -- --offline` is the copy-only build.

| Host | Needed for |
| --- | --- |
| `api-production.data.gov.sg` | required: catalogue snapshot and dataset metadata |
| `data.gov.sg` | required: table rows for featured cards, sparklines and stories |
| `api-open.data.gov.sg` | optional: planning-area boundaries (map outline, area-ageing story) |
| `sggraphs.natwong.dev` | optional: the live site's previous files (sparkline cache, freshness before/after) |

| Variable | Default | Effect |
| --- | --- | --- |
| `SKIP_SNAPSHOT=1` | unset | Skip both network steps (offline build) |
| `SNAPSHOT_MAX_MINUTES` | `40` | Time cap for the snapshot |
| `SMOKE_IDS` | two HDB datasets + one from the snapshot | Comma-separated dataset ids to smoke-fetch |
| `SKIP_SMOKE=1` | unset | Skip the smoke fetch |
| `SKIP_FEATURED=1` | unset | Skip precomputing `dist/featured.json` |
| `BUILD_MAX_MINUTES` | unset | Budget for all data.gov.sg requests; once spent, later requests are skipped |
| `PREVIOUS_SITE_URL` | the live site | Where failed steps carry `catalog.json`, `sparks.json` and stories over from (`none` = never) |

**A build never fails over data.gov.sg.** When it's down, rate-limiting or over budget, failed steps
keep the previous deployment's files (logged as `CARRIED`), and after 3 requests in a row fail with
network errors, later requests are skipped instead of retried. Only the freshness gate fails a build.

**At runtime the site never crawls the catalogue.** It uses, in order: the cached catalogue, then
`catalog.json`, then only the first 3 live pages. When the catalogue is partial, the page says
how much is loaded and offers **Load more datasets** (3 pages per click). Search covers only
what's loaded. A shared link to a dataset that isn't loaded looks it up by id
(`/datasets/<id>/metadata`).

## Featured shelves

The home page opens on topic shelves (Housing, Climate, Transport, People, Economy) of mini-chart
cards. The list lives in `src/featured.js` and is maintained by hand. Every id was checked against
its data.gov.sg page.

- Each card's caption is **computed from the plotted numbers** by `src/insights.js`: change since the
  first point, the peak, the low, the latest value, or the highest category. It's unit-tested in
  `tests/insights.test.mjs`.
- When a dataset has several series, the caption names the one it describes: a "Total"/"All" row
  if there is one, otherwise the first.
- No caption is drawn from partial data. A card whose dataset is larger than one request (2,500
  rows), fails to load or can't be charted is hidden.
- `npm run build` precomputes every card into `dist/featured.json` and logs one line per card, so
  with a good build the home page costs **zero** row requests. Without it, cards load lazily as they
  scroll into view: one low-priority queued request each, cached in localStorage for 24 h. Anything a
  person is waiting on (catalogue pages, dataset rows) always goes ahead of card requests.
- **Surprise me** opens a random featured dataset whose card loaded. **Browse all datasets** shows
  the full list, and search works as before.

**Live response notes** (from the Dec 2026 deploy log): `datastore_search` field types can say
`numeric` while the values are strings (`"24.3"`, even `"1990-Q1"`), so every value is coerced.
Dataset metadata includes `managedBy`, `coverageStart`, `coverageEnd`, `datasetSize` and
`isDeprecated`. Deprecated datasets are left out of featured cards and default search; a
"Show them" link brings them back, and their pages carry a note.

**Tables that stack measures.** Many statistics tables put several different measures in one
column, for example `year | level_1 | value` with live-births, crude birth rate and fertility rate
together. Adding them up would be meaningless, so a column is treated as a **measure** column when
there are several rows per period and any of these holds:
- its name is a SingStat-style label column (`level_1`, `DataSeries`, …);
- its labels carry different units;
- its categories' typical values differ by 5× or more.

Charts and cards then show one measure at a time. The dataset page gets a **Measure** selector
(saved in the URL as `m0=`), and each featured card names the measure it describes.
`prefer` hints in `src/featured.js` pick the intended one (e.g. live-births).

**Seasonal captions.** For monthly or quarterly data, "change" compares the averages of the first and
last complete calendar years, not one month against another.

## For researchers

Every dataset page shows:

- **Provenance:** agency, last updated, dataset id, coverage, row count (and which rows are loaded),
  size, deprecation status, official page and licence.
- **Cite this:** APA style, with the date accessed.
- **Use the API:** the exact `datastore_search` URL, with curl and Python (standard library) snippets.
- **Download:** the chart as SVG or PNG (title and source line included, colours baked in), the
  plotted table as CSV, and the loaded raw rows as CSV. All are generated in the browser.
- **Compare:** overlay a second numeric column (`cmp=`), or index series to 100 (`idx=1`).
  Comparing two columns always indexes them, so different units never share an axis.

## How it works

| File | What it does |
| --- | --- |
| `src/config.js` | API endpoints, request spacing, cache TTLs |
| `src/api.js` | One throttled request queue, 429/5xx retry with backoff, memory + localStorage cache |
| `src/parse.js` | Pure parsing: catalogue/rows normalisation, period parsing, column inference, aggregation, search |
| `src/chart.js` | Dependency-free SVG line, column and bar charts with keyboard-readable tooltips |
| `src/app.js` | Hash routing, search UI, dataset view |
| `src/featured.js` | Hand-maintained featured datasets and topics |
| `src/insights.js` | Card summaries and computed captions (pure, tested) |
| `src/cards.js` | Topic shelves, lazy mini-chart cards |
| `src/research.js` | Citation, API snippets, CSV, index-to-100, SVG/PNG export |

**APIs used** (see the [data.gov.sg developer guide](https://guide.data.gov.sg/developer-guide/dataset-apis)):

- `GET https://api-production.data.gov.sg/v2/public/api/datasets?page=N`: list all datasets
- `GET https://api-production.data.gov.sg/v2/public/api/datasets/<id>/metadata`: one dataset, for deep links
- `GET https://data.gov.sg/api/action/datastore_search?resource_id=<datasetId>&limit=2500&offset=<n>&sort=_id%20desc`: rows,
  newest records first (at most 4 pages, i.e. 10,000 rows). Big tables such as HDB resale
  transactions (246k rows) therefore show their **most recently added** rows, and the page says so.
  If the API rejects `sort`, the app falls back to the default (oldest-first) order and labels that too.
- The CSV link goes to the dataset's official page (`https://data.gov.sg/datasets/<id>/view`),
  because the download API returns signed URLs that expire after an hour.

**Measuring load time.** `node tests/perf/measure.mjs <siteDir>` serves a built site, stubs every
data.gov.sg call with 300–800 ms latency (full-size catalogue, a 246k-row table) and prints the
time to first chart on the home page, a featured page, a small page and a big page.
`node tests/perf/featured-fixture.mjs . dist --prebake` fills in `featured.json` and `data/` from
fixtures, the way a live build does.

**Rate limits and keys.** The APIs work without a key. Unauthenticated limits are low and
reset every 10 seconds, with HTTP 429 when exceeded. So the build-time catalogue snapshot
is the primary path. At runtime, requests go one at a time through a single queue
spaced 2.2 s apart, never in parallel. A 429 or 5xx waits for `Retry-After` (capped at
60 s), or else backs off, and retries. The catalogue is cached in localStorage for 24 h,
and rows in sessionStorage for 1 h. Featured datasets are pre-baked at build time into
`dist/data/<id>.json` (newest 10,000 rows), so their pages make no row requests. Other datasets
draw from their first page at once and refine as the remaining pages arrive in parallel. No API key is used or stored. If
you ever add one, keep it server-side, never in this repo.

**Same-origin proxy (production).** When the page is served from `sggraphs.natwong.dev`,
the browser calls same-origin paths instead of data.gov.sg directly (see `PROXIED_HOSTS`
in `src/config.js`). The host **must** rewrite them 1:1, preserving the query string:

| Browser calls | Rewrite to |
| --- | --- |
| `/api/dgs/catalog/:path*` | `https://api-production.data.gov.sg/v2/public/api/:path*` |
| `/api/dgs/action/:path*` | `https://data.gov.sg/api/action/:path*` |

Only these upstream requests are made: `…/v2/public/api/datasets?page=N`,
`…/v2/public/api/datasets/<id>/metadata` and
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

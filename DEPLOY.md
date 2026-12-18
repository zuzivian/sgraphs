# Deploying

The site deploys with **Vercel git builds**: every push to `main` builds and publishes
sggraphs.natwong.dev. The build settings live in [`vercel.json`](vercel.json), so the
dashboard needs nothing beyond the checks below. There are no tokens, keys or environment
variables to set, and none belong in this repo.

## Vercel project settings to check

Project **sggraphs**, Settings:

| Setting | Value |
| --- | --- |
| Framework Preset | **Other** (none; `vercel.json` sets `"framework": null`) |
| Root Directory | repository root (blank) |
| Install Command | empty (`vercel.json`: `""`; the build has no npm dependencies) |
| Build Command | from `vercel.json`: `npm test && SNAPSHOT_MAX_MINUTES=15 BUILD_MAX_MINUTES=35 npm run build`. Leave the dashboard override **off** |
| Output Directory | `dist` (from `vercel.json`; override off) |
| Node.js Version | **22.x** |
| Git, Production Branch | `main` |
| Git, connected repository | `zuzivian/sgraphs` |
| Domains | `sggraphs.natwong.dev` assigned to Production |
| Environment Variables | none |

Pull requests from other branches get Vercel preview builds. Each one fetches live data the same
way a production build does.

## What the build does

`npm test` runs first, so a failing test stops the deploy and the live site stays as it is. Then
`npm run build` copies the site into `dist/` and precomputes data from data.gov.sg, one request
every 2.2 s. See the README's Deploying section for the steps.

- `SNAPSHOT_MAX_MINUTES=15` caps the catalogue snapshot. A partial snapshot is fine: the site loads
  the rest in the browser.
- `BUILD_MAX_MINUTES=35` is the budget for all data.gov.sg requests. That keeps the build inside
  Vercel's 45-minute limit. Once the budget runs out, later requests are skipped.

**It never fails over data.gov.sg.** If data.gov.sg is down, rate-limits or runs out the budget,
the build keeps the live site's previous `catalog.json`, `sparks.json` and story files, and logs
`CARRIED` for each one. Featured cards that couldn't be built load in the browser. The log ends
with a `build:` line saying whether anything was carried over.

**One check does fail the build:** the freshness gate. A story whose datasets cover a later
period than the story itself (`FRESHNESS FAILED` in the log) fails the build, so Vercel keeps the
previous deployment.

## Reproduce it locally

`npm run build:local` runs the same steps and first names any data host your network blocks.
`npm run build:local -- --offline` builds without any network access.

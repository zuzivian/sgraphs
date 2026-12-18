// Pure helpers for `npm run build:local`: which hosts the build needs, how to read a reachability
// result, and what a complete dist/ must contain. No I/O here, so it's unit-tested directly.
import { UPSTREAM, PROXIED_HOSTS } from "../src/config.js";
import { STORIES } from "../src/stories.js";

const hostOf = (u) => new URL(u).hostname;

/** Hosts the build talks to. `required`: without it the data steps can't run at all. */
export const BUILD_HOSTS = [
  { host: hostOf(UPSTREAM.catalogBase), required: true, use: "catalogue snapshot, dataset metadata" },
  { host: hostOf(UPSTREAM.datastoreBase), required: true, use: "table rows for featured cards, sparklines and stories" },
  { host: "api-open.data.gov.sg", required: false, use: "planning-area boundaries (map outline, area-ageing story)" },
  { host: PROXIED_HOSTS[0], required: false, use: "the live site's previous sparks.json and stories (caches and before/after only)" },
];

/**
 * Turn one probe into a verdict. `probe` is { status } for any HTTP answer from the host itself,
 * { proxyStatus } when an HTTPS proxy refused the tunnel, or { error } for DNS/timeouts/resets.
 * Any HTTP status from the host (even 404) means it's reachable.
 */
export function classify(probe) {
  if (probe.proxyStatus) return { ok: false, why: `blocked by the network proxy (HTTP ${probe.proxyStatus})` };
  if (probe.status) return { ok: true, why: `reachable (HTTP ${probe.status})` };
  const m = String(probe.error || "no answer");
  if (/403/.test(m) && /proxy|tunnel|CONNECT/i.test(m)) return { ok: false, why: "blocked by the network proxy (HTTP 403)" };
  if (/ENOTFOUND|EAI_AGAIN/.test(m)) return { ok: false, why: "DNS lookup failed" };
  if (/timeout|aborted/i.test(m)) return { ok: false, why: "timed out" };
  return { ok: false, why: m.slice(0, 120) };
}

/** Required hosts that are down: the build would only log failures, so stop before it starts. */
export function blockers(results) {
  return results.filter((r) => r.required && !r.ok);
}

/**
 * What dist/ must hold. `files` is the set of paths relative to dist/ ("stories/coe.json").
 * Offline builds (SKIP_SNAPSHOT) only copy the site and the teaser share pages.
 * Returns { missing: [path], present: n }.
 */
export function expectedFiles({ offline = false, stories = STORIES } = {}) {
  const base = ["index.html", "favicon.svg", "og.png", "src/app.js", "src/config.js", ...stories.map((s) => `s/${s.slug}.html`)];
  if (offline) return base;
  return [...base, "catalog.json", "featured.json", "sparks.json", "freshness.json", ...stories.map((s) => `stories/${s.slug}.json`)];
}

export function verifyDist(files, opts = {}) {
  const have = new Set(files);
  const want = expectedFiles(opts);
  const missing = want.filter((f) => !have.has(f));
  return { missing, present: want.length - missing.length, expected: want.length };
}

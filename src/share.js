// Sharing: per-story share pages (static HTML the build writes to dist/s/<slug>.html, so link
// previews get the story's own title and computed hook; hash routes are invisible to crawlers),
// links to a walk-through moment, and the "Keep exploring" pick. Pure.
import { STORIES, spotlightFor } from "./stories.js";
import { PROXIED_HOSTS } from "./config.js";

export const SITE = `https://${PROXIED_HOSTS[0]}`;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * The link to share for a story (optionally at walk-through moment `step`, 1-based). On the
 * production host it is the story's share page, which link previews can read; elsewhere (local,
 * previews) the in-app hash route, since share pages only exist in a full build.
 */
export function shareUrl({ slug, step = null, host, origin, path = "/" }) {
  const q = step ? `?step=${step}` : "";
  return PROXIED_HOSTS.includes(host) ? `${origin}/s/${slug}.html${q}` : `${origin}${path}#/story/${slug}${q}`;
}

/** Text for a story's link preview: its spotlight hook (computed at build) or its teaser. */
export function shareText(story, data) {
  const sp = data ? spotlightFor(story, data) : null;
  return sp?.hook || story.teaser;
}

/**
 * The static share page for a story: link-preview tags, then straight on to the story (keeping
 * ?step=). Not for indexing: the story itself is the page. `data` may be null (no story data in
 * this build): the teaser is used.
 */
export function sharePage(story, data, { site = SITE } = {}) {
  const title = story.title, desc = shareText(story, data), slug = story.slug;
  const to = `../#/story/${slug}`;
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${esc(title)} · SGraphs</title>
  <meta name="description" content="${esc(desc)}" />
  <meta name="robots" content="noindex" />
  <link rel="canonical" href="${esc(`${site}/#/story/${slug}`)}" />
  <meta property="og:type" content="article" />
  <meta property="og:site_name" content="SGraphs" />
  <meta property="og:title" content="${esc(title)}" />
  <meta property="og:description" content="${esc(desc)}" />
  <meta property="og:url" content="${esc(`${site}/s/${slug}.html`)}" />
  <meta property="og:image" content="${esc(`${site}/og.png`)}" />
  <meta property="og:image:width" content="1200" />
  <meta property="og:image:height" content="630" />
  <meta property="og:image:alt" content="SGraphs: Singapore by the numbers. An unofficial explorer of open data from data.gov.sg." />
  <meta name="twitter:card" content="summary_large_image" />
  <script>var m = /[?&]step=(\\d{1,2})(?:&|$)/.exec(location.search); location.replace(${JSON.stringify(to)} + (m ? "?step=" + m[1] : ""));</script>
  <noscript><meta http-equiv="refresh" content="0; url=${esc(to)}" /></noscript>
</head>
<body>
  <p><a href="${esc(to)}">${esc(title)}</a> on SGraphs.</p>
  <p>Unofficial. Data from data.gov.sg under the Singapore Open Data Licence v1.0.</p>
</body>
</html>
`;
}

/** "Keep exploring": k other stories, same topic first, then the ones after it in the list. */
export function moreStories(slug, stories = STORIES, k = 3) {
  const i = stories.findIndex((s) => s.slug === slug);
  if (i < 0) return stories.slice(0, k);
  const me = stories[i];
  const after = [...stories.slice(i + 1), ...stories.slice(0, i)];
  return [...after.filter((s) => s.topic === me.topic), ...after.filter((s) => s.topic !== me.topic)].slice(0, k);
}

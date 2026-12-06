import { test } from "node:test";
import assert from "node:assert/strict";
import { shareUrl, sharePage, shareText, moreStories, SITE } from "../src/share.js";
import { STORIES, spotlightFor, storyBySlug } from "../src/stories.js";
import { storyFixtures } from "./fixtures/stories-json.mjs";

const DATA = Object.fromEntries(Object.entries(storyFixtures()).map(([k, v]) => [k, JSON.parse(v)]));

test("shareUrl: production links go to the share page (previews can read it); elsewhere to the hash route", () => {
  assert.equal(shareUrl({ slug: "coe", step: 2, host: "sggraphs.natwong.dev", origin: SITE }), `${SITE}/s/coe.html?step=2`);
  assert.equal(shareUrl({ slug: "coe", host: "sggraphs.natwong.dev", origin: SITE }), `${SITE}/s/coe.html`);
  assert.equal(shareUrl({ slug: "coe", step: 3, host: "localhost", origin: "http://localhost:5173", path: "/" }), "http://localhost:5173/#/story/coe?step=3");
});

test("sharePage: preview tags carry the story's title and computed hook; redirects keeping ?step; unofficial; escaped", () => {
  const s = storyBySlug("hdb-towns"), d = DATA["hdb-towns"], html = sharePage(s, d);
  const hook = spotlightFor(s, d).hook;
  assert.equal(shareText(s, d), hook);
  assert.ok(html.includes(`<meta property="og:title" content="${s.title}" />`));
  assert.ok(html.includes(`<meta property="og:description" content="${hook.replace(/'/g, "&#39;")}" />`), "hook in og:description");
  assert.ok(html.includes(`<meta property="og:image" content="${SITE}/og.png" />`));
  assert.ok(html.includes(`<meta property="og:url" content="${SITE}/s/hdb-towns.html" />`));
  assert.ok(html.includes('<meta name="twitter:card" content="summary_large_image" />'));
  assert.ok(html.includes('<meta name="robots" content="noindex" />'));
  assert.ok(html.includes('location.replace("../#/story/hdb-towns" + (m ? "?step=" + m[1] : ""))'));
  assert.ok(html.includes('<noscript><meta http-equiv="refresh" content="0; url=../#/story/hdb-towns" /></noscript>'));
  assert.match(html, /Unofficial\. Data from data\.gov\.sg under the Singapore Open Data Licence v1\.0\./);
  assert.doesNotMatch(html, /gov\.sg logo|coat of arms|Government of Singapore/i);
  // No story data: the teaser; markup in names is escaped.
  const bare = sharePage({ ...s, title: `A <b>"bold"</b> story` }, null);
  assert.ok(bare.includes(`content="${s.teaser}"`));
  assert.ok(bare.includes("A &lt;b&gt;&quot;bold&quot;&lt;/b&gt; story") && !bare.includes("<b>"));
});

test("sharePage: every story gets a page, with the step pattern only accepting small numbers", () => {
  for (const s of STORIES) {
    const html = sharePage(s, DATA[s.slug]);
    assert.ok(html.startsWith("<!doctype html>") && html.includes(`#/story/${s.slug}`), s.slug);
  }
  const re = /[?&]step=(\d{1,2})(?:&|$)/;
  assert.equal(re.exec("?step=3")[1], "3");
  assert.equal(re.exec("?x=1&step=12")[1], "12");
  assert.equal(re.exec("?step=3x"), null);
  assert.equal(re.exec("?step=javascript:alert(1)"), null);
});

test("moreStories: three others, same topic first, then the ones after it", () => {
  const m = moreStories("ageing");
  assert.equal(m.length, 3);
  assert.ok(!m.some((s) => s.slug === "ageing"));
  assert.equal(m[0].slug, "area-ageing", "same topic (population) first");
  const i = STORIES.findIndex((s) => s.slug === "prices");
  const p = moreStories("prices");
  assert.ok(p.every((s) => s.slug !== "prices"));
  assert.ok(p.slice(0, 2).every((s) => s.topic === "economy"), p.map((s) => s.slug).join());
  assert.equal(moreStories("nope").length, 3);
  assert.ok(i >= 0);
});

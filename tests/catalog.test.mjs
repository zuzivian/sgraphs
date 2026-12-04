// Runtime catalogue loading must never crawl: snapshot first, else a fixed number of pages.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { CONFIG } from "../src/config.js";
import { loadCatalog, loadMoreCatalog, loadDatasetMeta, clearCache } from "../src/api.js";
import { parseDatasetMeta } from "../src/parse.js";

CONFIG.rateWindowMs = 0; CONFIG.ratePerWindow = 1e9;
const PAGES = 561;
const page = (n) => ({ code: 0, data: { pages: PAGES, datasets: [0, 1].map((i) => ({ datasetId: `d_p${n}_${i}`, name: `Dataset ${n}.${i}`, managedByAgencyName: "Agency", format: "CSV" })) } });
let calls;
function mockFetch({ snapshot } = {}) {
  calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    if (String(url).endsWith("catalog.json")) return snapshot ? new Response(JSON.stringify(snapshot)) : new Response("", { status: 404 });
    const m = String(url).match(/datasets\?page=(\d+)/);
    if (m) return new Response(JSON.stringify(page(+m[1])));
    if (String(url).includes("/metadata")) return new Response(JSON.stringify({ code: 0, data: { datasetId: "d_x", name: "Found by id", managedByAgencyName: "Agency X", format: "CSV" } }));
    return new Response("", { status: 404 });
  };
}
beforeEach(() => clearCache());

test("no snapshot: loads only CONFIG.initialPages pages, then load-more fetches CONFIG.morePages", async () => {
  mockFetch();
  const c = await loadCatalog();
  const pageCalls = calls.filter((u) => u.includes("page="));
  assert.equal(pageCalls.length, CONFIG.initialPages);
  assert.equal(c.datasets.length, CONFIG.initialPages * 2);
  assert.equal(c.pages, PAGES);
  assert.equal(c.nextPage, CONFIG.initialPages + 1);
  const more = await loadMoreCatalog(c);
  assert.equal(calls.filter((u) => u.includes("page=")).length, CONFIG.initialPages + CONFIG.morePages);
  assert.equal(more.nextPage, CONFIG.initialPages + CONFIG.morePages + 1);
});

test("complete snapshot: zero API calls", async () => {
  mockFetch({ snapshot: { fetchedAt: "x", complete: true, pages: PAGES, pagesFetched: PAGES, datasets: [{ id: "d_1", name: "A", agency: "B", format: "CSV" }] } });
  const c = await loadCatalog();
  assert.equal(c.source, "snapshot");
  assert.equal(c.nextPage, null);
  assert.deepEqual(calls.filter((u) => !u.endsWith("catalog.json")), []);
});

test("partial snapshot: zero API calls on load, resumes from the next page on demand", async () => {
  mockFetch({ snapshot: { fetchedAt: "x", complete: false, pages: PAGES, pagesFetched: 146, datasets: [{ id: "d_1", name: "A", agency: "B", format: "CSV" }] } });
  const c = await loadCatalog();
  assert.equal(c.nextPage, 147);
  assert.deepEqual(calls.filter((u) => !u.endsWith("catalog.json")), []);
  await loadMoreCatalog(c, { count: 1 });
  assert.ok(calls.at(-1).endsWith("datasets?page=147"));
});

test("loadDatasetMeta fetches one dataset by id", async () => {
  mockFetch();
  const m = await loadDatasetMeta("d_x");
  assert.equal(m.name, "Found by id");
  assert.ok(calls[0].endsWith("/datasets/d_x/metadata"));
});

test("parseDatasetMeta is defensive", () => {
  assert.equal(parseDatasetMeta(null, "d"), null);
  assert.equal(parseDatasetMeta({ code: 1 }, "d"), null);
  assert.equal(parseDatasetMeta({ code: 0, data: {} }, "d"), null);
  const m = parseDatasetMeta({ code: 0, data: { name: " X ", managedBy: "Y", lastUpdatedAt: "2026-01-01" } }, "d_q");
  assert.deepEqual([m.id, m.name, m.agency, m.updated], ["d_q", "X", "Y", "2026-01-01"]);
  assert.equal(parseDatasetMeta({ code: 0, data: { title: "T" } }, "d").agency, "Unknown agency");
});

const withWindow = async (per, ms, fn) => {
  const { resetQueue } = await import("../src/api.js");
  const old = [CONFIG.ratePerWindow, CONFIG.rateWindowMs];
  CONFIG.ratePerWindow = per; CONFIG.rateWindowMs = ms; resetQueue();
  try { return await fn(); } finally { [CONFIG.ratePerWindow, CONFIG.rateWindowMs] = old; resetQueue(); }
};
test("queue: a burst of 4 goes out at once; the 5th waits for the window", () => withWindow(4, 400, async () => {
  const { getJSON } = await import("../src/api.js");
  const t0 = Date.now(), at = [];
  globalThis.fetch = async () => { at.push(Date.now() - t0); return new Response("{}"); };
  await Promise.all([1, 2, 3, 4, 5].map((i) => getJSON(`https://x/${i}`)));
  assert.ok(at.slice(0, 4).every((t) => t < 100), at.join(","));
  assert.ok(at[4] >= 380, `5th at ${at[4]}ms`);
}));
test("queue: user requests jump ahead of queued low-priority card requests", () => withWindow(1, 150, async () => {
  const { getJSON } = await import("../src/api.js");
  const order = [];
  globalThis.fetch = async (url) => { order.push(String(url)); return new Response("{}"); };
  const lows = [1, 2, 3].map((i) => getJSON(`https://x/card${i}`, { low: true }));
  const high = getJSON("https://x/rows");
  await Promise.all([...lows, high]);
  assert.equal(order[0], "https://x/card1", "already had the free slot");
  assert.equal(order[1], "https://x/rows", "user request next");
}));
test("queue: aborted requests are dropped without fetching", () => withWindow(1, 150, async () => {
  const { getJSON } = await import("../src/api.js");
  const order = [];
  globalThis.fetch = async (url) => { order.push(String(url)); return new Response("{}"); };
  const ctl = new AbortController();
  const a = getJSON("https://x/a");
  const b = getJSON("https://x/b", { signal: ctl.signal, low: true });
  ctl.abort();
  await a;
  await assert.rejects(b, { name: "AbortError" });
  assert.deepEqual(order, ["https://x/a"]);
}));
test("queue: a 429 pauses every request until Retry-After has passed", () => withWindow(100, 1000, async () => {
  const { getJSON } = await import("../src/api.js");
  const t0 = Date.now(), at = [];
  let first = true;
  globalThis.fetch = async (url) => {
    at.push([String(url), Date.now() - t0]);
    if (first && String(url).endsWith("/a")) { first = false; return new Response("", { status: 429, headers: { "Retry-After": "1" } }); }
    return new Response("{}");
  };
  const a = getJSON("https://x/a");
  await new Promise((r) => setTimeout(r, 50));
  const b = getJSON("https://x/b");
  await Promise.all([a, b]);
  const bAt = at.find(([u]) => u.endsWith("/b"))[1];
  assert.ok(bAt >= 900, `b waited for the pause (${bAt}ms)`);
}));
test("loadRows asks for newest rows first and labels a big table's window as latest", async () => {
  const { loadRows } = await import("../src/api.js");
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    const u = new URL(String(url));
    const offset = Number(u.searchParams.get("offset")), limit = Number(u.searchParams.get("limit"));
    const records = Array.from({ length: limit }, (_, i) => ({ _id: 246305 - offset - i, month: "2026-11", resale_price: "500000" }));
    return new Response(JSON.stringify({ success: true, result: { fields: [{ id: "_id" }, { id: "month" }, { id: "resale_price" }], records, total: 246305 } }));
  };
  const partials = [];
  const d = await loadRows("d_big", { onPartial: (p) => partials.push(p) });
  const api = urls.filter((u) => u.includes("datastore_search"));
  assert.ok(api.every((u) => u.includes("sort=_id%20desc")), api[0]);
  assert.equal(api.length, 4, "4 pages of 2,500");
  assert.equal(partials.length, 1, "first page handed over before the rest");
  assert.equal(partials[0].records.length, 2500);
  assert.equal(partials[0].window, "latest");
  assert.equal(d.records.length, CONFIG.maxRows);
  assert.equal(d.window, "latest");
  assert.equal(d.truncated, true);
});
test("loadRows falls back to default order if the API rejects sort", async () => {
  const { loadRows } = await import("../src/api.js");
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).includes("sort=")) return new Response(JSON.stringify({ success: false, error: { message: "bad sort" } }), { status: 409 });
    return new Response(JSON.stringify({ success: true, result: { fields: [{ id: "a" }], records: Array.from({ length: 2500 }, () => ({ a: "1" })), total: 99999 } }));
  };
  const d = await loadRows("d_nosort");
  assert.equal(d.window, "first");
  const api = urls.filter((u) => u.includes("datastore_search"));
  assert.ok(api[0].includes("sort=") && !api[1].includes("sort="));
});
test("loadRows on a small table: window is all", async () => {
  const { loadRows } = await import("../src/api.js");
  globalThis.fetch = async () => new Response(JSON.stringify({ success: true, result: { fields: [{ id: "a" }], records: [{ a: "1" }, { a: "2" }], total: 2 } }));
  assert.equal((await loadRows("d_small")).window, "all");
});

test("loadRows uses the pre-baked file for featured datasets: no API call", async () => {
  const { loadRows } = await import("../src/api.js");
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).startsWith("./data/")) return new Response(JSON.stringify({ builtAt: "x", records: [{ a: "1" }, { a: "2" }], fields: ["a"], total: 2, window: "all" }));
    throw new Error("should not hit the API");
  };
  const d = await loadRows("d_featured");
  assert.equal(d.prebaked, true);
  assert.deepEqual(urls, ["./data/d_featured.json"]);
  // Second call: served from cache, no fetch at all.
  urls.length = 0;
  await loadRows("d_featured");
  assert.deepEqual(urls, []);
});

test("prefetch: a click during a prefetch reuses it (one set of requests)", async () => {
  const { loadRows, prefetchRows } = await import("../src/api.js");
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    if (String(url).startsWith("./data/")) return new Response("", { status: 404 });
    await new Promise((r) => setTimeout(r, 30));
    return new Response(JSON.stringify({ success: true, result: { fields: [{ id: "a" }], records: [{ a: "1" }, { a: "2" }], total: 2 } }));
  };
  prefetchRows("d_hover");
  const d = await loadRows("d_hover");
  assert.equal(d.records.length, 2);
  assert.equal(urls.filter((u) => u.includes("datastore_search")).length, 1);
});
test("prefetch stays out of the way when the rate window is busy", () => withWindow(4, 10000, async () => {
  const { getJSON, prefetchRows } = await import("../src/api.js");
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(String(url)); return new Response(JSON.stringify({ success: true, result: { fields: [], records: [], total: 0 } })); };
  await Promise.all([1, 2].map((i) => getJSON(`https://x/${i}`)));
  prefetchRows("d_busy");
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(!urls.some((u) => u.includes("d_busy")), "skipped: only 2 of 4 slots free");
}));
test("queue: background requests leave reserved slots free for the next user action", () => withWindow(4, 400, async () => {
  const { getJSON } = await import("../src/api.js");
  const t0 = Date.now(), at = {};
  globalThis.fetch = async (url) => { at[String(url)] = Date.now() - t0; return new Response("{}"); };
  const lows = [1, 2, 3, 4].map((i) => getJSON(`https://x/low${i}`, { low: true }));
  await new Promise((r) => setTimeout(r, 50));
  const high = getJSON("https://x/user");
  await Promise.all([...lows, high]);
  assert.ok(at["https://x/low1"] < 50 && at["https://x/low2"] < 50, "two background requests go at once");
  assert.ok(at["https://x/user"] < 120, `user request not starved (${at["https://x/user"]}ms)`);
  assert.ok(at["https://x/low3"] >= 380, "third background request waited for the window");
}));

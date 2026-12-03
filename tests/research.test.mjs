import { test } from "node:test";
import assert from "node:assert/strict";
import { citeAPA, apiSnippets, toCSV, indexSeries, fileBase } from "../src/research.js";

test("citeAPA formats agency, year, title, access date and URL", () => {
  const c = citeAPA({ id: "d_abc", name: "Rainfall - Monthly Total", agency: "National Environment Agency", updated: "2026-11-28T09:00:00+08:00" }, new Date(2026, 11, 3));
  assert.equal(c, "National Environment Agency. (2026). Rainfall - Monthly Total [Data set]. data.gov.sg. Retrieved December 3, 2026, from https://data.gov.sg/datasets/d_abc/view");
  assert.match(citeAPA({ id: "d_x" }, new Date(2026, 0, 1)), /^data\.gov\.sg\. \(n\.d\.\)\. d_x \[Data set\]/);
});
test("apiSnippets use the documented upstream endpoint", () => {
  const s = apiSnippets("d_abc", 5);
  assert.equal(s.url, "https://data.gov.sg/api/action/datastore_search?resource_id=d_abc&limit=5");
  assert.equal(s.curl, `curl -s "${s.url}"`);
  assert.match(s.python, /urllib\.request\.urlopen\(url\)/);
  assert.match(s.python, /data\["result"\]\["records"\]/);
});
test("toCSV escapes per RFC 4180", () => {
  assert.equal(toCSV(["a", "b"], [["x", 1], ['he said "hi"', "1,2"], [null, " pad"], ["line\nbreak", ""]]),
    'a,b\r\nx,1\r\n"he said ""hi""","1,2"\r\n," pad"\r\n"line\nbreak",\r\n');
});
test("indexSeries rebases to 100 at the first positive value", () => {
  const out = indexSeries([{ y: 0 }, { y: 50 }, { y: 75 }, { y: 25 }]);
  assert.deepEqual(out.map((p) => p.y), [0, 100, 150, 50]);
  assert.equal(indexSeries([{ y: 0 }, { y: -2 }]), null);
});
test("fileBase", () => {
  assert.equal(fileBase("Births & Fertility Rates, Annual", "d_1"), "births-fertility-rates-annual-d_1");
  assert.equal(fileBase("", "d_1"), "d_1");
});

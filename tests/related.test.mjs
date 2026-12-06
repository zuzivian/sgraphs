import { test } from "node:test";
import assert from "node:assert/strict";
import { titleWords, relatedDatasets, storiesOnTopic, EXAMPLE_QUERIES } from "../src/related.js";
import { annotate } from "../src/discover.js";

const ds = (id, name, agency, extra = {}) => ({ id, name, agency, format: "CSV", coverageStart: "2000-01-01", coverageEnd: "2024-12-31", ...extra });
const LIST = annotate([
  ds("a", "Median Resale Prices for Registered Applications by Town and Flat Type", "Housing & Development Board"),
  ds("b", "Resale Flat Prices Based on Registration Date", "Housing & Development Board"),
  ds("c", "Median Rent by Town and Flat Type", "Housing & Development Board"),
  ds("d", "Private Residential Property Price Index", "Urban Redevelopment Authority"),
  ds("e", "Monthly Rainfall", "National Environment Agency"),
  ds("f", "HDB Resale Flat Prices (old)", "Housing & Development Board", { deprecated: true }),
  ds("g", "Number of Resale Applications Registered", "Housing & Development Board"),
  ds("h", "Median Resale Prices for Registered Applications by Town and Flat Type", "Housing & Development Board"),
]);
const at = (id) => LIST.find((d) => d.id === id);

test("titleWords: drops stop words and short words, folds plurals", () => {
  assert.deepEqual([...titleWords("Median Resale Prices for Registered Applications by Town and Flat Type")], ["resale", "registered", "application", "town", "flat"]);
  assert.deepEqual([...titleWords("Total Number of Births, Annual")], ["birth"]);
});

test("relatedDatasets: same topic and shared words rank first; no self, deprecated, duplicates or unrelated", () => {
  const r = relatedDatasets(at("a"), LIST).map((d) => d.id);
  assert.ok(!r.includes("a") && !r.includes("f") && !r.includes("h") && !r.includes("e"), r.join());
  assert.equal(r.length, 3);
  assert.ok(r.includes("d"), "same topic, other agency");
  // At most two from one agency.
  assert.equal(r.filter((id) => at(id).agency === "Housing & Development Board").length, 2);
  // Proven-to-chart breaks a near tie.
  assert.equal(relatedDatasets(at("a"), LIST, { proven: new Set(["g"]) })[0].id, "g");
  assert.deepEqual(relatedDatasets(null, LIST), []);
  assert.deepEqual(relatedDatasets(at("e"), LIST), []);
});

test("storiesOnTopic and example queries", () => {
  assert.ok(storiesOnTopic("housing").some((s) => s.slug === "hdb-towns"));
  assert.deepEqual(storiesOnTopic("other"), []);
  assert.ok(EXAMPLE_QUERIES.length >= 5 && EXAMPLE_QUERIES.every((q) => q.length > 2));
});

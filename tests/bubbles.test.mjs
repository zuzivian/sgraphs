import { test } from "node:test";
import assert from "node:assert/strict";
globalThis.matchMedia ??= () => ({ matches: false });
const { placeLabels, decodeHighlight, encodeHighlight } = await import("../src/bubble.js");
import { REGIONS, TOWN_REGION, regionId, areasFromGeoJson, mapTownRegions } from "../src/regions.js";
import { buildHdbTowns, buildVisitors, townKey } from "../src/storydata.js";
import { hdbTownTables } from "./fixtures/hdb-towns-tables.mjs";
import { visitorTable } from "./fixtures/story-tables.mjs";

test("placeLabels: no overlaps; bigger bubbles win; forced labels always stay; cap on phones", () => {
  const items = [
    { id: "big", x: 100, y: 100, r: 20, w: 60, h: 12, priority: 50 },
    { id: "small", x: 112, y: 102, r: 5, w: 200, h: 12, priority: 5 }, // right clashes with big's label; left leaves the plot
    { id: "far", x: 400, y: 300, r: 8, w: 40, h: 12, priority: 1 },
  ];
  const B = { bounds: { x0: 0, x1: 600, y0: 0, y1: 400 } };
  const p = placeLabels(items, B);
  assert.ok(p.has("big") && p.has("far"));
  assert.equal(p.has("small"), false, "loser of an overlap is hidden");
  const boxes = [...p].map(([id, v]) => { const it = items.find((i) => i.id === id); return v.anchor === "start" ? [v.x, v.x + it.w, it.y - 6, it.y + 6] : [v.x - it.w, v.x, it.y - 6, it.y + 6]; });
  for (let a = 0; a < boxes.length; a++) for (let b = a + 1; b < boxes.length; b++) {
    const [A, B] = [boxes[a], boxes[b]];
    assert.ok(!(A[0] < B[1] && A[1] > B[0] && A[2] < B[3] && A[3] > B[2]), "placed labels never overlap");
  }
  const forced = placeLabels(items.map((i) => (i.id === "small" ? { ...i, force: true } : i)), B);
  assert.ok(forced.has("small"), "a highlighted label is always shown");
  assert.equal(placeLabels(items, { max: 1 }).size, 1, "phone cap");
  const edge = placeLabels([{ id: "e", x: 590, y: 50, r: 5, w: 50, h: 12, priority: 1 }], { bounds: { x0: 0, x1: 600, y0: 0, y1: 400 } });
  assert.equal(edge.get("e").anchor, "end", "flips left at the right edge");
});
test("highlight state round-trips through the URL and ignores unknown ids", () => {
  const data = { entities: [{ id: "PUNGGOL" }, { id: "BISHAN" }, { id: "KALLANGWHAMPOA" }, { id: "BEDOK" }], groups: { items: [{ id: "east" }, { id: "central" }] } };
  const p = encodeHighlight(new URLSearchParams("x=1"), { hl: ["PUNGGOL", "KALLANGWHAMPOA"], groups: ["east"] });
  assert.equal(p.toString(), "x=1&hl=punggol%2Ckallangwhampoa&group=east");
  assert.deepEqual(decodeHighlight(p, data), { hl: ["PUNGGOL", "KALLANGWHAMPOA"], groups: ["east"] });
  assert.deepEqual(decodeHighlight(new URLSearchParams("hl=nowhere,bishan,bedok,punggol,bishan&group=mars"), data), { hl: ["BISHAN", "BEDOK", "PUNGGOL"], groups: [] }, "max 3, deduped, unknown dropped");
  assert.equal(encodeHighlight(p, { hl: [], groups: [] }).toString(), "x=1");
});
test("regions: URA names normalise; GeoJSON read from properties or the HTML Description", () => {
  assert.equal(regionId("NORTH-EAST REGION"), "north-east");
  assert.equal(regionId("Central Region"), "central");
  assert.equal(regionId("Atlantis"), null);
  const geo = { features: [
    { properties: { PLN_AREA_N: "ANG MO KIO", REGION_N: "NORTH-EAST REGION" } },
    { properties: { Description: "<center><table><tr><th>PLN_AREA_N</th> <td>KALLANG</td></tr><tr><th>REGION_N</th> <td>CENTRAL REGION</td></tr></table></center>" } },
  ] };
  const areas = areasFromGeoJson(geo);
  assert.equal(areas.get("ANGMOKIO"), "north-east");
  assert.equal(areas.get("KALLANG"), "central");
});
test("regions: every HDB town is mapped, by URA where it can be, with exceptions logged", () => {
  const towns = Object.keys(TOWN_REGION);
  const areas = new Map(towns.filter((k) => k !== "CENTRAL" && k !== "KALLANGWHAMPOA").map((k) => [k, TOWN_REGION[k]]));
  areas.set("KALLANG", "central");
  const { map, log } = mapTownRegions([...towns, "ATLANTIS"], areas);
  for (const k of towns) assert.ok(REGIONS.some((r) => r.id === map.get(k)), `${k} mapped`);
  assert.equal(log.find((x) => x.town === "KALLANGWHAMPOA").note, "via planning area KALLANG");
  assert.equal(log.find((x) => x.town === "CENTRAL").source, "table");
  assert.equal(log.find((x) => x.town === "ATLANTIS").source, "unmapped");
  const offline = mapTownRegions(towns);
  assert.ok(offline.log.every((x) => x.source === "table" && x.note === "URA dataset not available"));
  // Every town in the HDB fixture tables has a region.
  const t = hdbTownTables();
  const keys = [...new Set(t.resale.records.map((r) => townKey(r.town)))];
  assert.ok(keys.every((k) => mapTownRegions(keys).map.has(k)), "fixture towns all mapped");
});
test("HDB story carries only the groups it draws; visitors grouped by their region rows", () => {
  const t = hdbTownTables();
  const keys = [...new Set(t.resale.records.map((r) => townKey(r.town)))];
  const s = buildHdbTowns(t.resale, t.rent, { groups: { label: "URA planning region", items: REGIONS, of: mapTownRegions(keys).map } });
  assert.ok(s.entities.every((e) => e.group));
  assert.deepEqual(s.groups.items.map((g) => g.id), REGIONS.map((r) => r.id).filter((id) => s.entities.some((e) => e.group === id)));
  assert.equal(buildHdbTowns(t.resale, t.rent).groups, null, "no mapping -> one colour");
  const v = buildVisitors(visitorTable());
  assert.equal(v.entities.find((e) => e.label === "Japan").group, "north-asia");
  assert.equal(v.entities.find((e) => e.label === "Australia").group, "oceania");
  assert.ok(v.groups.items.length <= 8);
});
test("placeLabels: highlighted bubbles are obstacles for other labels", () => {
  const p = placeLabels([{ id: "a", x: 100, y: 100, r: 5, w: 40, h: 12, priority: 1 }], { obstacles: [{ x0: 105, x1: 160, y0: 90, y1: 110 }] });
  assert.equal(p.get("a").anchor, "end", "moves to the free side");
  assert.equal(placeLabels([{ id: "a", x: 100, y: 100, r: 5, w: 40, h: 12, priority: 1 }], { obstacles: [{ x0: 0, x1: 200, y0: 90, y1: 110 }] }).size, 0);
});

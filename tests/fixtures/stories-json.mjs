// Story JSON built from SYNTHETIC tables with the real build-time builders, for e2e tests,
// screenshots and local preview. Nothing here is real data.
import { hdbTownTables } from "./hdb-towns-tables.mjs";
import { visitorTable, residentTable, climateTables } from "./story-tables.mjs";
import { buildHdbTowns, buildVisitors, buildPyramid, buildClimate, townKey } from "../../src/storydata.js";
import { REGIONS, mapTownRegions } from "../../src/regions.js";

const builtAt = "2026-12-04T00:00:00Z";
const src = (id, name, agency) => ({ id, name, agency });
export function storyFixtures({ sized = true } = {}) {
  const t = hdbTownTables();
  let counts = null;
  if (sized) {
    counts = new Map();
    const towns = [...new Set(t.resale.records.map((r) => townKey(r.town)))];
    for (let y = 2006; y <= 2026; y++) for (let q = 0; q < 4; q++)
      counts.set(Date.UTC(y, q * 3, 1), new Map(towns.map((k, i) => [k, k === "PUNGGOL" ? 40 + (y - 2006) * 30 : 60 + ((i * 37 + y) % 140)])));
  }
  const keys = [...new Set(t.resale.records.map((r) => townKey(r.town)))];
  const hdb = buildHdbTowns(t.resale, t.rent, { counts, groups: { label: "URA planning region", items: REGIONS, of: mapTownRegions(keys).map } });
  const v = buildVisitors(visitorTable()); v.sources = [src("d_d51bb6d1c330bf86d65de412a1daf86a", "Visitor arrivals by place of residence (fixture)", "Singapore Tourism Board")];
  const a = buildPyramid(residentTable()); a.sources = [src("d_fx_residents", "Singapore Residents by Age Group, Ethnic Group and Sex (fixture)", "Singapore Department of Statistics")];
  const c = climateTables(); const cl = buildClimate(c.temp, c.rain); cl.sources = [src("d_fx_temp", "Surface Air Temperature - Monthly Mean (fixture)", "National Environment Agency"), src("d_fx_rain", "Rainfall - Monthly Total (fixture)", "National Environment Agency")];
  return Object.fromEntries([hdb, v, a, cl].map((s) => [s.slug, JSON.stringify({ ...s, builtAt })]));
}

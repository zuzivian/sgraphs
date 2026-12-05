// Story JSON built from SYNTHETIC tables with the real build-time builders, for e2e tests,
// screenshots and local preview. Nothing here is real data.
import { hdbTownTables } from "./hdb-towns-tables.mjs";
import { visitorTable, residentTable, climateTables, coeTable, throughputTables, lfprTable, incomeTables, tradeTables, industryTable, areaAgeTable, cpiTable } from "./story-tables.mjs";
import { buildHdbTowns, buildVisitors, buildPyramid, buildClimate, townKey, buildCoe, buildThroughput, buildLfpr, buildIncome, buildTrade, buildIndustry, buildAreaAgeing, buildPrices } from "../../src/storydata.js";
import { REGIONS, TOWN_REGION, mapTownRegions } from "../../src/regions.js";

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
  const coe = buildCoe(coeTable()); coe.sources = [src("d_fx_coe", "COE Bidding Results (fixture)", "Land Transport Authority")];
  const tt = throughputTables(); const tp = buildThroughput(tt.port, tt.air); tp.sources = [src("d_fx_port", "Container Throughput, Monthly (fixture)", "Maritime and Port Authority of Singapore"), src("d_fx_air", "Changi Airport passengers, Monthly (fixture)", "Civil Aviation Authority of Singapore")];
  const lf = buildLfpr(lfprTable()); lf.sources = [src("d_fx_lfpr", "Resident Labour Force Participation Rate by Age and Sex (fixture)", "Ministry of Manpower")];
  const it = incomeTables({ skipYears: [2004] });
  const inc = buildIncome({ rows: it.income, title: "Average Monthly Household Income From Work (Including Employer CPF Contributions) Among Resident Employed Households by Deciles (fixture)" }, { rows: it.gini, title: "Gini Coefficient Among Resident Employed Households (fixture)" });
  inc.sources = [src("d_fx_income", "Average Monthly Household Income From Work Among Resident Employed Households by Deciles (fixture)", "Singapore Department of Statistics"), { ...src("d_fx_gini", "Gini Coefficient Among Resident Employed Households (fixture)", "Singapore Department of Statistics"), role: "Gini coefficient" }];
  inc.facts.realChangeTables = 0;
  const trT = tradeTables();
  const tr = buildTrade({ rows: trT.exports, title: "Merchandise Exports By Region/Market, Annual (fixture)" }, { rows: trT.imports, title: "Merchandise Imports By Region/Market, Annual (fixture)" });
  tr.sources = [src("d_fx_exports", "Merchandise Exports By Region/Market, Annual (fixture)", "Singapore Department of Statistics"), src("d_fx_imports", "Merchandise Imports By Region/Market, Annual (fixture)", "Singapore Department of Statistics")];
  const ind = buildIndustry({ rows: industryTable(), title: "Gross Domestic Product At Current Prices, By Industry, Annual (fixture)" });
  ind.sources = [src("d_fx_gdp_industry", "Gross Domestic Product At Current Prices, By Industry, Annual (fixture)", "Singapore Department of Statistics")];
  const ag = buildAreaAgeing(areaAgeTable(), { regionOf: (k) => TOWN_REGION[k] || null, regions: REGIONS });
  ag.sources = [src("d_fx_area_age", "Resident Population by Planning Area, Age Group and Sex (fixture)", "Singapore Department of Statistics")];
  const pr = buildPrices({ rows: cpiTable(), title: "Consumer Price Index (CPI), 2024 As Base Year, Annual (fixture)" });
  pr.sources = [src("d_fx_cpi_annual", "Consumer Price Index (CPI), 2024 As Base Year, Annual (fixture)", "Singapore Department of Statistics")];
  return Object.fromEntries([hdb, v, a, cl, coe, tp, lf, inc, tr, ind, ag, pr].map((s) => [s.slug, JSON.stringify({ ...s, builtAt })]));
}

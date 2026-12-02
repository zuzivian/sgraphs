// Generates SYNTHETIC fixtures shaped like the documented data.gov.sg responses.
// Values are invented; they exist only so tests and screenshots run offline.
import { writeFileSync, mkdirSync } from "node:fs";
const dir = new URL("../tests/fixtures/", import.meta.url);
mkdirSync(dir, { recursive: true });
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const agencies = ["Housing & Development Board", "Singapore Department of Statistics", "Land Transport Authority", "National Environment Agency", "Ministry of Manpower", "Urban Redevelopment Authority"];
const names = [
  ["d_fx_resale_monthly", "Resale flat prices by flat type (monthly, fixture)", 0],
  ["d_fx_cpi_wide", "Consumer price index, quarterly (fixture)", 1],
  ["d_fx_rail_ridership", "Average daily rail ridership by line (fixture)", 2],
  ["d_fx_rainfall", "Monthly total rainfall (fixture)", 3],
  ["d_fx_employment", "Employment change by industry (fixture)", 4],
  ["d_fx_private_rents", "Private residential rental index (fixture)", 5],
  ["d_fx_bus_stops", "Bus stops by planning area (fixture)", 2],
  ["d_fx_recycling", "Waste recycled by material type (fixture)", 3],
  ["d_fx_directory", "Community centre directory (fixture)", 5],
];
const ds = (i) => ({ datasetId: names[i][0], name: names[i][1], managedByAgencyName: agencies[names[i][2]], format: "CSV", status: "active",
  createdAt: "2023-01-01T00:00:00+08:00", lastUpdatedAt: `2026-11-${String(28 - i).padStart(2, "0")}T09:00:00+08:00`, coverageStart: "2017-01-01", coverageEnd: "2026-10-31" });
const page = (idx, pages) => ({ code: 0, data: { datasets: idx.map(ds), pages, rowCount: names.length + 1 }, errorMsg: "" });
writeFileSync(new URL("catalog-page-1.json", dir), JSON.stringify(page([0, 1, 2, 3, 4], 2), null, 1));
const p2 = page([5, 6, 7, 8], 2); p2.data.datasets.push({ datasetId: "d_fx_geojson", name: "Park connector network (fixture, GeoJSON)", managedByAgencyName: agencies[5], format: "GEOJSON", lastUpdatedAt: "2026-10-01T00:00:00+08:00" });
writeFileSync(new URL("catalog-page-2.json", dir), JSON.stringify(p2, null, 1));

const ckan = (records, fields) => ({ help: "datastore_search", success: true, result: { resource_id: "x", fields: [{ type: "int4", id: "_id" }, ...fields.map((id) => ({ type: "text", id }))], records: records.map((r, i) => ({ _id: i + 1, ...r })), total: records.length, limit: 2500, offset: 0 } });

// long: month x flat_type -> resale_price (several rows per month)
const types = ["3 ROOM", "4 ROOM", "5 ROOM", "EXECUTIVE"]; const base = { "3 ROOM": 330000, "4 ROOM": 470000, "5 ROOM": 560000, EXECUTIVE: 660000 };
const long = [];
for (let y = 2019; y <= 2026; y++) for (let m = 1; m <= 12; m++) { if (y === 2026 && m > 10) break;
  const k = (y - 2019) * 12 + m; for (const t of types) for (let j = 0; j < 3; j++)
    long.push({ month: `${y}-${String(m).padStart(2, "0")}`, town: ["ANG MO KIO", "BEDOK", "TAMPINES", "WOODLANDS", "QUEENSTOWN", "PUNGGOL", "JURONG WEST", "SENGKANG", "YISHUN"][Math.floor(rnd() * 9)], flat_type: t,
      floor_area_sqm: String(Math.round(60 + types.indexOf(t) * 22 + rnd() * 8)), resale_price: String(Math.round(base[t] * (1 + k * 0.0045) * (0.93 + rnd() * 0.14) / 1000) * 1000) }); }
writeFileSync(new URL("rows-d_fx_resale_monthly.json", dir), JSON.stringify(ckan(long, ["month", "town", "flat_type", "floor_area_sqm", "resale_price"])));

// wide: DataSeries x quarters
const qs = []; for (let y = 2018; y <= 2026; y++) for (let q = 1; q <= 4; q++) if (!(y === 2026 && q > 3)) qs.push(`${y}Q${q}`);
const series = ["All Items", "Food", "Housing & Utilities", "Transport"]; const wide = series.map((s, si) => {
  const r = { DataSeries: s }; let v = 95 + si * 2; for (const q of qs.slice().reverse()) { r[q] = v.toFixed(3); v -= 0.4 + rnd() * 0.6 - si * 0.05; } return r; });
writeFileSync(new URL("rows-d_fx_cpi_wide.json", dir), JSON.stringify(ckan(wide, ["DataSeries", ...qs.slice().reverse()])));

// category, no time
const areas = ["Bedok", "Tampines", "Jurong West", "Woodlands", "Hougang", "Yishun", "Ang Mo Kio", "Sengkang", "Choa Chu Kang", "Bukit Merah", "Pasir Ris", "Queenstown", "Toa Payoh", "Punggol", "Clementi"];
writeFileSync(new URL("rows-d_fx_bus_stops.json", dir), JSON.stringify(ckan(areas.map((a) => ({ planning_area: a, region: "R", number_of_bus_stops: String(Math.round(60 + rnd() * 180)) })), ["planning_area", "region", "number_of_bus_stops"])));
// text-only: nothing numeric to chart
writeFileSync(new URL("rows-d_fx_directory.json", dir), JSON.stringify(ckan(areas.map((a) => ({ name: `${a} Community Club`, planning_area: a, postal_code: "S" + String(100000 + Math.round(rnd() * 800000)) })), ["name", "planning_area", "postal_code"])));
console.log("fixtures written");

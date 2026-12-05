// SYNTHETIC tables shaped like data.gov.sg's SingStat / MSS tables, for tests and screenshots
// only. Every value is invented; shapes (wide DataSeries rows, month columns, "na") are real.
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/** Visitor arrivals by place of residence, monthly, wide: DataSeries | 2026Jun | ... | 2008Jan */
export function visitorTable({ from = 2008, to = 2026, toMonth = 5, totalName = "Total International Visitor Arrivals By Inbound Tourism Markets" } = {}) {
  const markets = [
    ["Southeast Asia", null], ["Indonesia", 250000, "Southeast Asia", 0.5], ["Malaysia", 100000, "Southeast Asia", 0.45], ["Philippines", 60000, "Southeast Asia", 0.6], ["Thailand", 45000, "Southeast Asia", 0.55], ["Vietnam", 40000, "Southeast Asia", 0.65], ["Other Markets In Southeast Asia", 20000, "Southeast Asia", 0.6],
    ["Greater China", null], ["China", 300000, "Greater China", 1.4], ["Hong Kong SAR", 40000, "Greater China", 0.9], ["Taiwan", 35000, "Greater China", 1.0],
    ["North Asia", null], ["Japan", 75000, "North Asia", 1.0], ["South Korea", 55000, "North Asia", 0.8],
    ["South Asia", null], ["India", 120000, "South Asia", 0.5],
    ["Americas", null], ["USA", 50000, "Americas", 0.6],
    ["Europe", null], ["United Kingdom", 50000, "Europe", 0.55], ["Germany", 30000, "Europe", 0.7],
    ["Oceania", null], ["Australia", 90000, "Oceania", 0.3],
  ];
  const cols = [];
  for (let y = to; y >= from; y--) for (let m = 11; m >= 0; m--) { if (y === to && m > toMonth) continue; cols.push([y, m]); }
  const val = (base, rec, y, m) => {
    const season = 1 + 0.15 * Math.sin((m / 12) * 2 * Math.PI);
    const growth = 0.6 + Math.min(1, (y - 2008) / 11) * 0.4;
    const idx = (y - 2020) * 12 + m; // months since Jan 2020
    let k = 1;
    if (idx >= 2 && idx < 24) k = idx === 2 ? 0.4 : 0.01 + Math.max(0, idx - 18) * 0.02;
    else if (idx >= 24) k = Math.min(1.02, 0.15 + (idx - 24) * 0.06 / rec);
    return Math.round(base * season * growth * k * (0.97 + rnd() * 0.06));
  };
  const rows = new Map();
  for (const [name, base, , rec] of markets) if (base) rows.set(name, cols.map(([y, m]) => val(base, rec, y, m)));
  for (const [name, base] of markets) if (!base) rows.set(name, cols.map((_, i) => markets.filter((x) => x[2] === name).reduce((a, x) => a + rows.get(x[0])[i], 0)));
  const regionNames = markets.filter((x) => !x[1]).map((x) => x[0]);
  rows.set(totalName, cols.map((_, i) => regionNames.reduce((a, r) => a + rows.get(r)[i], 0)));
  const fields = ["DataSeries", ...cols.map(([y, m]) => `${y}${MON[m]}`)];
  const order = [totalName, ...markets.map((x) => x[0])];
  const records = order.map((name, i) => ({ _id: i + 1, DataSeries: name, ...Object.fromEntries(cols.map(([y, m], k) => [`${y}${MON[m]}`, String(rows.get(name)[k])])) }));
  records.find((r) => r.DataSeries === "Vietnam")["2008Jan"] = "na";
  return { records, fields: ["_id", ...fields] };
}

/** Residents by age group and sex, annual, wide: DataSeries | 2025 | ... | 1990 */
export function residentTable({ from = 1990, to = 2025, topCodeBefore = 2000, sectioned = false } = {}) {
  const years = []; for (let y = to; y >= from; y--) years.push(y);
  const bands = Array.from({ length: 18 }, (_, i) => [i * 5, i * 5 + 4]);
  const size = (lo, y, sex) => {
    const age = lo + 2.5, shift = (y - 1990) * 0.9; // the bulge moves up the pyramid as years pass
    const bulge = Math.exp(-(((age - 25 - shift) / 14) ** 2));
    const base = Math.max(0.02, 1 - age / 95);
    return Math.round((60000 * base + 90000 * bulge) * (sex === "F" ? (age > 60 ? 1.15 : 0.98) : 1));
  };
  const records = [];
  let id = 1;
  const row = (label, f) => records.push({ _id: id++, DataSeries: label, ...Object.fromEntries(years.map((y) => [String(y), f(y)])) });
  if (sectioned) {
    // Like the live SingStat table: section headers, then bare age rows repeated per section.
    const ages = (f) => { for (const [lo, hi] of bands.slice(0, 18)) row(lo === 85 ? "85 Years & Over" : `${lo} - ${hi} Years`, (y) => String(f(lo))); };
    row("Total Residents", () => "na"); ages((lo) => 1);
    for (const [sx, word] of [["M", "Male"], ["F", "Female"]]) {
      row(`Total ${word} Residents`, () => "na");
      for (const [lo, hi] of bands.slice(0, 18)) row(lo === 85 ? "85 Years & Over" : `${lo} - ${hi} Years`, (y) => String(lo === 85 ? size(85, y, sx) + size(90, y, sx) : size(lo, y, sx)));
    }
    row("Total Chinese", () => "na"); ages(() => 5);
    return { records: records.slice().reverse(), fields: ["_id", "DataSeries", ...years.map(String)] };
  }
  row("Total Residents", (y) => "na");
  for (const [sx, word] of [["M", "Male"], ["F", "Female"]]) {
    row(`Total ${word} Residents`, () => "na");
    for (const [lo, hi] of bands.slice(0, 17)) row(`Total ${word} Residents ${lo} - ${hi} Years`, (y) => String(size(lo, y, sx)));
    // "85 & over" only from topCodeBefore; finer 85-89 / 90 & over afterwards (like real tables).
    row(`Total ${word} Residents 85 Years & Over`, (y) => (y < topCodeBefore ? String(size(85, y, sx) + size(90, y, sx)) : "na"));
    row(`Total ${word} Residents 85 - 89 Years`, (y) => (y >= topCodeBefore ? String(size(85, y, sx)) : "na"));
    row(`Total ${word} Residents 90 Years & Over`, (y) => (y >= topCodeBefore ? String(size(90, y, sx)) : "na"));
    row(`Total Chinese ${word} Residents 0 - 4 Years`, (y) => String(size(0, y, sx) * 0.7));
  }
  return { records, fields: ["_id", "DataSeries", ...years.map(String)] };
}

/** MSS-style monthly tables: month | mean_temp, month | total_rainfall */
export function climateTables({ from = 1982, to = 2026, toMonth = 9 } = {}) {
  const temp = [], rain = [];
  for (let y = from; y <= to; y++) for (let m = 0; m < 12; m++) {
    if (y === to && m > toMonth) break;
    const month = `${y}-${String(m + 1).padStart(2, "0")}`;
    temp.push({ _id: temp.length + 1, month, mean_temp: (26.6 + 0.9 * Math.sin(((m - 2) / 12) * 2 * Math.PI) + (y - 1982) * 0.025 + (rnd() - 0.5) * 0.6).toFixed(1) });
    rain.push({ _id: rain.length + 1, month, total_rainfall: (Math.max(5, 160 + 110 * Math.cos(((m - 11) / 12) * 2 * Math.PI) + (rnd() - 0.5) * 180)).toFixed(1) });
  }
  return { temp: { records: temp, fields: ["_id", "month", "mean_temp"] }, rain: { records: rain, fields: ["_id", "month", "total_rainfall"] } };
}

/** LTA-style COE bidding results: month | bidding_no | vehicle_class | quota | bids_received | premium */
export function coeTable({ from = 2002, to = 2026, toMonth = 9 } = {}) {
  const records = []; let id = 1;
  for (let y = from; y <= to; y++) for (let m = 0; m < 12; m++) {
    if (y === to && m > toMonth) break;
    const k = (y - from) * 12 + m;
    for (const b of [1, 2]) for (const [i, c] of ["Category A", "Category B", "Category C", "Category D", "Category E"].entries()) {
      const cycle = 1 + 0.6 * Math.sin(k / 30) + Math.max(0, (y - 2020)) * 0.25;
      const prem = Math.round((20000 + i * 9000) * cycle * (c === "Category D" ? 0.12 : 1) * (0.95 + rnd() * 0.1));
      records.push({ _id: id++, month: `${y}-${String(m + 1).padStart(2, "0")}`, bidding_no: String(b), vehicle_class: c, quota: String(Math.round(1200 - i * 150 + 400 * Math.cos(k / 40))), bids_received: "2000", premium: String(prem) });
    }
  }
  return { records, fields: ["_id", "month", "bidding_no", "vehicle_class", "quota", "bids_success", "bids_received", "premium"] };
}
/** SingStat-style monthly wide tables for container throughput and Changi passengers. */
export function throughputTables({ from = 1995, to = 2026, toMonth = 8, portLabel = "Total Container Throughput (Thousand Twenty-Foot Equivalent Units)" } = {}) {
  const cols = [];
  for (let y = to; y >= from; y--) for (let m = 11; m >= 0; m--) { if (y === to && m > toMonth) continue; cols.push([y, m]); }
  const covid = (y, m) => { const k = (y - 2020) * 12 + m; return k >= 2 && k < 30 ? (k < 4 ? 0.3 : 0.02 + Math.max(0, k - 18) * 0.06) : 1; };
  const port = { _id: 1, DataSeries: portLabel, ...Object.fromEntries(cols.map(([y, m]) => [`${y}${MON[m]}`, String(Math.round(1000 + (y - 1995) * 70 + rnd() * 80))])) };
  const pax = { _id: 1, DataSeries: "Total Passengers (Number)", ...Object.fromEntries(cols.map(([y, m]) => [`${y}${MON[m]}`, String(Math.round((1.8e6 + (y - 1995) * 1.4e5) * covid(y, m) * (0.95 + rnd() * 0.1)))])) };
  const arr = { _id: 2, DataSeries: "Aircraft Arrivals (Number)", ...Object.fromEntries(cols.map(([y, m]) => [`${y}${MON[m]}`, "9000"])) };
  const f = ["_id", "DataSeries", ...cols.map(([y, m]) => `${y}${MON[m]}`)];
  return { port: { records: [port], fields: f }, air: { records: [arr, pax], fields: f } };
}
/** MOM-style long table: year | sex | age | lfpr */
export function lfprTable({ from = 1991, to = 2025, overallAge = "15 & Over", skipYears = [] } = {}) {
  const bands = ["15 - 19", "20 - 24", "25 - 29", "30 - 34", "35 - 39", "40 - 44", "45 - 49", "50 - 54", "55 - 59", "60 - 64", "65 - 69", "70 & Over"];
  const records = []; let id = 1;
  for (let y = from; y <= to; y++) for (const sex of ["Male", "Female"]) {
    if (skipYears.includes(y)) continue;
    for (const [k, b] of bands.entries()) {
      const age = 17 + k * 5, t = (y - from) / (to - from);
      const men = Math.max(5, 95 - Math.abs(age - 40) * 1.2 - (age > 60 ? (age - 60) * 3 : 0) - (age < 25 ? 40 : 0) + t * 5);
      const women = Math.max(3, men * (0.45 + t * 0.4) - (age > 30 && age < 45 ? (1 - t) * 15 : 0));
      records.push({ _id: id++, year: String(y), sex, age: b, lfpr: (sex === "Male" ? men : women).toFixed(1) });
    }
    records.push({ _id: id++, year: String(y), sex, age: overallAge, lfpr: (sex === "Male" ? 76 : 50 + (y - from) * 0.3).toFixed(1) });
  }
  return { records, fields: ["_id", "year", "sex", "age", "lfpr"] };
}

/**
 * Household income from work by decile, annual, wide: a section header row per CPF basis, then
 * its ten deciles ("1st" .. "10th", or percentile ranges). Gini: a few series, one OECD-scale.
 */
export function incomeTables({ from = 2000, to = 2025, skipYears = [], decileLabel = (d) => `${d}${d === 1 ? "st" : d === 2 ? "nd" : d === 3 ? "rd" : "th"}`, giniScale = 1, giniFrom = 1998 } = {}) {
  const years = []; for (let y = to; y >= from; y--) if (!skipYears.includes(y)) years.push(y);
  const f = ["_id", "DataSeries", ...years.map(String)];
  const records = []; let id = 1;
  for (const [sec, k] of [["Including Employer CPF Contributions", 1], ["Excluding Employer CPF Contributions", 0.88]]) {
    records.push({ _id: id++, DataSeries: sec, ...Object.fromEntries(years.map((y) => [String(y), "na"])) });
    for (let d = 1; d <= 10; d++) {
      const base = [1500, 3000, 4300, 5500, 6900, 8400, 10300, 12800, 16800, 30000][d - 1];
      const g = 1.03 + d * 0.0012;
      records.push({ _id: id++, DataSeries: decileLabel(d), ...Object.fromEntries(years.map((y) => [String(y), String(Math.round(base * k * g ** (y - from) * (y === 2020 ? 0.97 : 1)))])) });
    }
  }
  const gy = []; for (let y = to; y >= giniFrom; y--) gy.push(y);
  const gf = ["_id", "DataSeries", ...gy.map(String)];
  const peak = 2007;
  const g = (y, off) => ((0.47 - Math.abs(y - peak) * 0.0035 + off) * giniScale).toFixed(3);
  const gini = { fields: gf, records: [
    { _id: 1, DataSeries: "Based On Household Income From Work Per Household Member Including Employer CPF Contributions", ...Object.fromEntries(gy.map((y) => [String(y), g(y, 0)])) },
    { _id: 2, DataSeries: "After Accounting For Government Transfers And Taxes Per Household Member", ...Object.fromEntries(gy.map((y) => [String(y), g(y, -0.04)])) },
    { _id: 3, DataSeries: "Based On Modified OECD Equivalence Scale", ...Object.fromEntries(gy.map((y) => [String(y), g(y, -0.02)])) },
  ] };
  return { income: { records, fields: f }, gini };
}

/** Merchandise exports/imports by market, annual, wide (Thousand Dollars), region rows then countries. */
export function tradeTables({ from = 1976, to = 2025 } = {}) {
  const years = []; for (let y = to; y >= from; y--) years.push(y);
  const markets = [
    ["Total All Markets", null], ["America", "r"], ["United States", 1.0], ["Canada", 0.08], ["Brazil", 0.06], ["Mexico", 0.05],
    ["Asia", "r"], ["China", 0.2], ["Malaysia", 1.1], ["Indonesia", 0.6], ["Hong Kong", 0.7], ["Japan", 0.9], ["Korea, Republic Of", 0.4], ["Taiwan", 0.5], ["Thailand", 0.45], ["India", 0.3], ["Vietnam", 0.08], ["Philippines", 0.25],
    ["Europe", "r"], ["Germany", 0.35], ["France", 0.25], ["United Kingdom", 0.4], ["Netherlands", 0.3], ["Switzerland", 0.2],
    ["Oceania", "r"], ["Australia", 0.45], ["New Zealand", 0.06], ["Africa", "r"], ["South Africa", 0.05], ["Others", 0.1],
  ];
  const grow = (name, y) => { const t = y - from; const g = name === "China" ? 1.13 : name === "Vietnam" ? 1.12 : name === "Japan" ? 1.03 : 1.07; return g ** t; };
  const mk = (side) => {
    const recs = []; let id = 1;
    for (const [name, w] of markets) {
      const row = { _id: id++, DataSeries: name };
      for (const y of years) {
        let v;
        if (w === null) v = markets.filter(([, x]) => typeof x === "number").reduce((a, [n, x]) => a + x * grow(n, y), 0);
        else if (w === "r") { const i = markets.findIndex(([n]) => n === name); let j = i + 1, s = 0; while (j < markets.length && markets[j][1] !== "r" && markets[j][0] !== "Others") { s += markets[j][1] * grow(markets[j][0], y); j++; } v = s; }
        else v = w * grow(name, y) * (side === "imp" ? (name === "United States" ? 1.3 : name === "Malaysia" ? 0.85 : 1.05) : 1);
        row[String(y)] = String(Math.round(v * 1e6)); // thousand dollars
      }
      recs.push(row);
    }
    return { records: recs, fields: ["_id", "DataSeries", ...years.map(String)] };
  };
  return { exports: mk("exp"), imports: mk("imp") };
}
/** GDP at current prices by industry, annual, wide (Million Dollars). */
export function industryTable({ from = 1960, to = 2025 } = {}) {
  const years = []; for (let y = to; y >= from; y--) years.push(y);
  const rows = [
    ["Gross Domestic Product At Current Market Prices", null], ["Goods Producing Industries", "agg"], ["Manufacturing", [300, 1.085]], ["Construction", [100, 1.07]], ["Utilities", [30, 1.07]], ["Other Goods Industries", [40, 1.02]],
    ["Services Producing Industries", "agg"], ["Wholesale & Retail Trade", [500, 1.07]], ["Transportation & Storage", [200, 1.08]], ["Accommodation & Food Services", [80, 1.07]], ["Information & Communications", [30, 1.11]],
    ["Finance & Insurance", [60, 1.11]], ["Real Estate", [90, 1.08]], ["Professional Services", [40, 1.1]], ["Administrative & Support Services", [30, 1.1]], ["Other Services Industries", [150, 1.06]],
    ["Ownership Of Dwellings", [80, 1.07]], ["Gross Value Added At Basic Prices", null], ["Add: Taxes On Products", [60, 1.07]],
  ];
  const v = (spec, y) => spec[0] * spec[1] ** (y - from) * (y === 2009 && spec[0] === 300 ? 0.85 : 1);
  const recs = rows.map(([name, spec], i) => {
    const r = { _id: i + 1, DataSeries: name };
    for (const y of years) {
      let x;
      if (Array.isArray(spec)) x = v(spec, y);
      else if (spec === "agg") { const goods = name.startsWith("Goods"); x = rows.filter(([n, sp]) => Array.isArray(sp) && n !== "Add: Taxes On Products" && n !== "Ownership Of Dwellings" && /Manufactur|Construction|Utilities|Other Goods/.test(n) === goods).reduce((a, [, sp]) => a + v(sp, y), 0); }
      else x = rows.filter(([n, sp]) => Array.isArray(sp) && (name.startsWith("Gross Domestic") || n !== "Add: Taxes On Products")).reduce((a, [, sp]) => a + v(sp, y), 0);
      r[String(y)] = x.toFixed(1);
    }
    return r;
  });
  return { records: recs, fields: ["_id", "DataSeries", ...years.map(String)] };
}

/** Residents by planning area, age group and sex, annual, long (with "Total" sex rows). */
export function areaAgeTable({ from = 2011, to = 2025 } = {}) {
  const areas = [["ANG MO KIO", 0.16, 170e3], ["BEDOK", 0.15, 280e3], ["BISHAN", 0.14, 88e3], ["BUKIT MERAH", 0.19, 150e3], ["PUNGGOL", 0.05, 190e3], ["SENGKANG", 0.06, 250e3], ["TAMPINES", 0.1, 260e3], ["QUEENSTOWN", 0.18, 100e3], ["WOODLANDS", 0.08, 250e3], ["JURONG WEST", 0.09, 260e3], ["TOA PAYOH", 0.18, 120e3], ["OUTRAM", 0.24, 18e3], ["TENGAH", 0.02, 500]];
  const bands = ["0_to_4", "5_to_9", "10_to_14", "15_to_19", "20_to_24", "25_to_29", "30_to_34", "35_to_39", "40_to_44", "45_to_49", "50_to_54", "55_to_59", "60_to_64", "65_to_69", "70_to_74", "75_to_79", "80_to_84", "85_to_89", "90_and_over"];
  const records = []; let id = 1;
  for (let y = from; y <= to; y++) for (const [a, o0, pop] of areas) {
    const t = (y - from) / (to - from), o = o0 + t * (a === "PUNGGOL" ? 0.03 : 0.09), u = Math.max(0.08, 0.2 - o * 0.5 - t * 0.03);
    const p = a === "TENGAH" ? pop + t * 40e3 : pop * (1 + (a === "PUNGGOL" || a === "SENGKANG" ? t * 0.4 : t * 0.02));
    for (const [k, b] of bands.entries()) {
      const share = k < 3 ? u / 3 : k >= 13 ? o / 6 : (1 - u - o) / 10;
      for (const sex of ["Males", "Females", "Total"]) records.push({ _id: id++, year: String(y), planning_area: a, age_group: b, sex, resident_count: String(Math.round(p * share * (sex === "Total" ? 1 : 0.5))) });
    }
    records.push({ _id: id++, year: String(y), planning_area: a, age_group: "Total", sex: "Total", resident_count: String(Math.round(p)) });
  }
  return { records, fields: ["year", "planning_area", "age_group", "sex", "resident_count"] };
}
/** CPI by division, annual, wide (2024 = 100), with sub-items that must not be double counted. */
export function cpiTable({ from = 1961, to = 2025 } = {}) {
  const years = []; for (let y = to; y >= from; y--) years.push(y);
  const rows = [["All Items", 0.028], ["Food", 0.03], ["Food Excl Food Serving Services", 0.025], ["Clothing & Footwear", 0.008], ["Housing & Utilities", 0.035], ["Household Durables & Services", 0.012], ["Health Care", 0.032], ["Transport", 0.03], ["Communication", 0.004], ["Recreation & Culture", 0.02], ["Education", 0.04], ["Miscellaneous Goods & Services", 0.022], ["Private Road Transport", 0.035]];
  const records = rows.map(([name, g], i) => ({ _id: i + 1, DataSeries: name, ...Object.fromEntries(years.map((y) => [String(y), (100 * (1 + g) ** (y - 2024) * (y === 1974 ? 1.12 : 1) * (y === 1986 && name === "Transport" ? 0.96 : 1)).toFixed(3)])) }));
  return { records, fields: ["DataSeries", ...years.map(String)] };
}

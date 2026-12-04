// SYNTHETIC catalogue snapshot (catalog.json shape) for Explore tests and screenshots: plausible
// titles and agencies across topics, with coverage spans. Not real data.
const T = [
  ["Housing & Development Board", ["Resale flat prices by town", "Median rent by town and flat type", "HDB flats completed, annual", "Number of resale applications, quarterly", "Housing loans approved"]],
  ["Land Transport Authority", ["Average daily public transport ridership, monthly", "Annual motor vehicle population by type", "Traffic accidents by severity, annual", "Bus services operated", "Taxi fleet, monthly"]],
  ["Singapore Department of Statistics", ["Gross domestic product at current prices, quarterly", "Consumer price index, monthly", "Resident population by age group, annual", "Births and deaths, annual", "Merchandise trade by region, monthly", "Households by type, annual"]],
  ["Ministry of Manpower", ["Unemployment rate, quarterly", "Median gross monthly income from work, annual", "Employment change by industry, quarterly", "Retrenchments, quarterly"]],
  ["National Environment Agency", ["Rainfall - monthly total", "Surface air temperature - monthly mean", "Waste statistics and recycling, annual", "Air quality PSI, daily", "Dengue cases, weekly"]],
  ["Ministry of Health", ["Hospital admissions, annual", "Health facilities and beds, annual", "Life expectancy at birth, annual"]],
  ["Ministry of Education", ["Student enrolment by level, annual", "Number of schools, annual", "Graduate employment survey, annual"]],
  ["Singapore Tourism Board", ["Visitor arrivals by place of residence, monthly", "Hotel occupancy rate, monthly"]],
  ["Singapore Police Force", ["Overall crime cases, annual", "Road traffic casualties, annual"]],
  ["Ministry of Finance", ["Government operating revenue, annual", "Government expenditure by ministry, annual"]],
  ["National Library Board", ["Library visits and loans, monthly", "Arts and heritage attendance, annual"]],
  ["Public Utilities Board", ["Water consumption, annual"]],
  ["Energy Market Authority", ["Electricity generation by fuel, monthly"]],
];
export function syntheticCatalog({ copies = 8 } = {}) {
  const datasets = [];
  let n = 0;
  for (const [agency, titles] of T) for (const title of titles) for (let k = 0; k < copies; k++) {
    n++;
    const start = 1957 + ((n * 37) % 60), end = Math.min(2026, start + 3 + ((n * 13) % 50));
    datasets.push({
      id: `d_syn${String(n).padStart(4, "0")}`, name: k ? `${title} (${["by sex", "by region", "by industry", "detailed", "revised", "by age", "by ethnic group"][k % 7]})` : title,
      agency, format: n % 17 === 0 ? "GEOJSON" : "CSV", updated: `2026-${String((n % 11) + 1).padStart(2, "0")}-15T00:00:00Z`,
      coverageStart: n % 23 === 0 ? null : `${start}-01-01`, coverageEnd: n % 23 === 0 ? null : `${end}-12-31`,
      ...(n % 29 === 0 ? { deprecated: true } : {}),
    });
  }
  return { fetchedAt: "2026-12-04T00:00:00Z", complete: true, pages: 1, pagesFetched: 1, datasets };
}

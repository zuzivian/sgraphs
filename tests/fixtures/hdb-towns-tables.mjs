// SYNTHETIC tables shaped like HDB's median resale prices and median rents by town and flat type.
// Values are invented; used for tests, screenshots and the perf harness only.
export function hdbTownTables({ from = 2006, to = 2026 } = {}) {
  const towns = ["ANG MO KIO", "BEDOK", "BISHAN", "BUKIT BATOK", "BUKIT MERAH", "BUKIT PANJANG", "CHOA CHU KANG", "CLEMENTI", "GEYLANG", "HOUGANG",
    "JURONG EAST", "JURONG WEST", "KALLANG/WHAMPOA", "PASIR RIS", "PUNGGOL", "QUEENSTOWN", "SEMBAWANG", "SENGKANG", "SERANGOON", "TAMPINES", "TOA PAYOH", "WOODLANDS", "YISHUN"];
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const resale = [], rent = [];
  towns.forEach((t, i) => {
    const base = 260000 + (i % 7) * 30000 + (/(BISHAN|QUEENSTOWN|BUKIT MERAH|TOA PAYOH|KALLANG)/.test(t) ? 120000 : 0);
    const rbase = 1300 + (i % 5) * 80 + (/(QUEENSTOWN|BUKIT MERAH|KALLANG|TOA PAYOH)/.test(t) ? 400 : 0);
    for (let y = from; y <= to; y++) for (let q = 1; q <= 4; q++) {
      if (y === to && q > 2) break;
      const k = (y - from) * 4 + q;
      const boom = Math.min(k, 30) * 0.012 + Math.max(0, k - 60) * 0.011;
      const missing = (t === "PUNGGOL" && y < 2009) || (t === "SEMBAWANG" && k % 11 === 0);
      resale.push({ quarter: `${y}-Q${q}`, town: y < 2015 ? t : t.toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase()), flat_type: "4-ROOM", price: missing ? "-" : String(Math.round(base * (1 + boom) * (0.97 + rnd() * 0.06) / 100) * 100) });
      rent.push({ quarter: `${y}-Q${q}`, town: t, flat_type: "4-RM", median_rent: missing ? "na" : String(Math.round(rbase * (1 + boom * 1.3 + (y >= 2022 ? 0.35 : 0)) * (0.96 + rnd() * 0.08) / 10) * 10) });
      rent.push({ quarter: `${y}-Q${q}`, town: t, flat_type: "1-RM", median_rent: "na" });
    }
  });
  return {
    resale: { records: resale, fields: ["quarter", "town", "flat_type", "price"] },
    rent: { records: rent, fields: ["quarter", "town", "flat_type", "median_rent"] },
  };
}

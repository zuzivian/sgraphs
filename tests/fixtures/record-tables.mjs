// SYNTHETIC record tables (one row per thing, no numeric measure), for tests and screenshots.
// Every value is invented. The bankruptcy-shaped table guesses the real table's columns; the
// build log confirms the real shape (see "record tables" in scripts/build.mjs).
let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const iso = (t) => new Date(t).toISOString().slice(0, 10);
const DAY = 86400000;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const table = (records) => ({ records: records.map((r, i) => ({ _id: i + 1, ...r })), fields: Object.keys(records[0]), total: records.length });

/** Bankruptcy-like: case number, filing date (dd-Mon-yyyy), type, status, discharge date (often blank). */
export function bankruptcyTable({ n = 1800, from = Date.UTC(2019, 0, 1), to = Date.UTC(2026, 10, 20) } = {}) {
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const dmy = (t) => { const d = new Date(t); return `${String(d.getUTCDate()).padStart(2, "0")}-${MON[d.getUTCMonth()]}-${d.getUTCFullYear()}`; };
  const rows = [];
  for (let i = 0; i < n; i++) {
    let t = from + Math.floor(rnd() * ((to - from) / DAY)) * DAY;
    const y = new Date(t).getUTCFullYear();
    if (y === 2020 && rnd() < 0.5) t = Date.UTC(2021, 0, 1) + Math.floor(rnd() * 300) * DAY; // a dip in 2020
    const type = rnd() < 0.78 ? "Creditor's Bankruptcy Application" : rnd() < 0.8 ? "Debtor's Bankruptcy Application" : "Bankruptcy Petition (Legacy)";
    const disch = rnd() < 0.45 ? t + Math.floor(400 + rnd() * 2400) * DAY : null;
    rows.push({
      bankruptcy_no: `B ${1000 + i}/${y}`,
      name_of_debtor: `PERSON ${String.fromCharCode(65 + (i % 26))}${i}`,
      date_of_application: dmy(t),
      type_of_application: type,
      status: disch && disch < to ? "Discharged" : pick(["Bankruptcy Order Made", "Bankruptcy Order Made", "Withdrawn", "Dismissed"]),
      date_of_discharge: disch && disch < to ? dmy(disch) : "na",
    });
  }
  return table(rows);
}
/** Dates only (ISO), e.g. a log of events. */
export function datesOnlyTable({ n = 400 } = {}) {
  const from = Date.UTC(2025, 9, 1);
  return table(Array.from({ length: n }, () => ({ event_date: iso(from + Math.floor(rnd() * 60) * DAY) })));
}
/** Category only. */
export function categoryOnlyTable() {
  const kinds = ["Clinic", "Pharmacy", "Dental", "Polyclinic", "Hospital", "Nursing home", "TCM", "Lab", "Optometrist", "Physio", "Chiropractor", "Hospice", "Imaging", "Dialysis", "Home care", "Day care", "Rehab", "Blood bank"];
  return table(Array.from({ length: 900 }, (_, i) => ({ licence_no: `L${10000 + i}`, licence_type: kinds[Math.min(kinds.length - 1, Math.floor(-Math.log(1 - rnd() * 0.999) * 3))] })));
}
/** Two dates: start and expiry. */
export function twoDatesTable() {
  const from = Date.UTC(2015, 0, 1);
  return table(Array.from({ length: 600 }, () => { const s = from + Math.floor(rnd() * 3000) * DAY; return { licence_start_date: iso(s), licence_expiry_date: iso(s + Math.floor(365 + rnd() * 1460) * DAY) }; }));
}
/** Postal codes plus lat/lon. */
export function placesTable() {
  const sectors = [1, 9, 14, 23, 31, 38, 46, 51, 52, 53, 56, 60, 64, 65, 68, 73, 75, 82];
  return table(Array.from({ length: 700 }, (_, i) => {
    const s = pick(sectors);
    return { premises_name: `Premises ${i}`, postal_code: `${String(s).padStart(2, "0")}${String(Math.floor(rnd() * 9999)).padStart(4, "0")}`, latitude: (1.28 + rnd() * 0.15).toFixed(5), longitude: (103.7 + rnd() * 0.25).toFixed(5) };
  }));
}

// HDB town -> URA planning region, for colouring the HDB towns story.
//
// Source of truth: URA Master Plan 2019 planning areas (each planning area belongs to one of five
// planning regions). At build time scripts/build.mjs looks the dataset up in the catalogue and
// checks every town against it (logged). HDB towns mostly share a name with a URA planning area;
// the table below covers every town HDB publishes, and the EXCEPTIONS are towns whose HDB name is
// not a single planning area name:
//   - "Kallang/Whampoa" is HDB's town; the planning area is "Kallang".
//   - "Central Area" (or "Central") is HDB's name for the city centre; it spans several Central
//     Region planning areas (Downtown Core, Outram, Rochor, Museum, Singapore River, ...).
import { townKey } from "./storydata.js";

export const REGIONS = [
  { id: "central", label: "Central" },
  { id: "east", label: "East" },
  { id: "north", label: "North" },
  { id: "north-east", label: "North-East" },
  { id: "west", label: "West" },
];

/** HDB town (townKey) -> planning area name as URA spells it, where they differ. */
export const TOWN_TO_AREA = { KALLANGWHAMPOA: "KALLANG", CENTRAL: null };
/** Committed fallback/cross-check: planning region of every HDB town (URA MP2019). */
export const TOWN_REGION = {
  ANGMOKIO: "north-east", BEDOK: "east", BISHAN: "central", BUKITBATOK: "west", BUKITMERAH: "central",
  BUKITPANJANG: "west", BUKITTIMAH: "central", CENTRAL: "central", CHOACHUKANG: "west", CLEMENTI: "west",
  GEYLANG: "central", HOUGANG: "north-east", JURONGEAST: "west", JURONGWEST: "west", KALLANGWHAMPOA: "central",
  LIMCHUKANG: "north", MARINEPARADE: "central", PASIRRIS: "east", PUNGGOL: "north-east", QUEENSTOWN: "central",
  SEMBAWANG: "north", SENGKANG: "north-east", SERANGOON: "north-east", TAMPINES: "east", TENGAH: "west",
  TOAPAYOH: "central", WOODLANDS: "north", YISHUN: "north",
};

/** "NORTH-EAST REGION" / "North East" -> "north-east"; null if not one of the five. */
export function regionId(name) {
  const s = String(name || "").toLowerCase().replace(/\bregion\b/, "").replace(/[^a-z]+/g, " ").trim();
  const id = s === "north east" ? "north-east" : s;
  return REGIONS.some((r) => r.id === id) ? id : null;
}

/**
 * Planning area -> region from a URA MP2019 planning-area GeoJSON. Reads PLN_AREA_N / REGION_N
 * either as plain properties or from the KML-style HTML "Description" table data.gov.sg uses.
 * Returns Map(areaKey -> regionId). Pure; exported for tests.
 */
export function areasFromGeoJson(geo) {
  const out = new Map();
  for (const f of geo?.features || []) {
    const p = f.properties || {};
    let area = p.PLN_AREA_N, region = p.REGION_N;
    if ((!area || !region) && typeof p.Description === "string") {
      const cell = (k) => (p.Description.match(new RegExp(`<th>\\s*${k}\\s*</th>\\s*<td>([^<]*)</td>`, "i")) || [])[1];
      area ||= cell("PLN_AREA_N"); region ||= cell("REGION_N");
    }
    const id = regionId(region);
    if (area && id) out.set(townKey(area), id);
  }
  return out;
}

/**
 * Region for each town key. URA areas (when available) decide; the committed table fills the
 * exceptions and any gap. Every town comes back with a source and, when relevant, a note:
 * { map: Map(townKey -> regionId), log: [{ town, region, source: "ura"|"table"|"unmapped", note }] }.
 */
export function mapTownRegions(townKeys, uraAreas = null) {
  const map = new Map(), log = [];
  for (const k of townKeys) {
    const area = k in TOWN_TO_AREA ? TOWN_TO_AREA[k] : k;
    const fromUra = uraAreas && area ? uraAreas.get(townKey(area)) : null;
    const fromTable = TOWN_REGION[k] || null;
    if (fromUra) {
      map.set(k, fromUra);
      log.push({ town: k, region: fromUra, source: "ura", note: area !== k ? `via planning area ${area}` : fromTable && fromTable !== fromUra ? `table said ${fromTable}` : "" });
    } else if (fromTable) {
      map.set(k, fromTable);
      log.push({ town: k, region: fromTable, source: "table", note: uraAreas ? (area ? `no URA planning area named ${area}` : "spans several URA planning areas") : "URA dataset not available" });
    } else log.push({ town: k, region: null, source: "unmapped", note: "not in URA areas or the committed table" });
  }
  return { map, log };
}

/** Douglas–Peucker simplification of one ring of [lon, lat] points. Pure. */
export function simplifyRing(pts, eps) {
  if (pts.length < 4) return pts;
  // A closed ring starts and ends at the same point, so the chord is zero-length: split it at the
  // point farthest from the start and simplify the two halves.
  const [sx, sy] = pts[0], [ex, ey] = pts[pts.length - 1];
  if (sx === ex && sy === ey) {
    let k = 1, best = -1;
    for (let i = 1; i < pts.length - 1; i++) { const d = (pts[i][0] - sx) ** 2 + (pts[i][1] - sy) ** 2; if (d > best) { best = d; k = i; } }
    return [...simplifyOpen(pts.slice(0, k + 1), eps), ...simplifyOpen(pts.slice(k), eps).slice(1)];
  }
  return simplifyOpen(pts, eps);
}
function simplifyOpen(pts, eps) {
  if (pts.length < 3) return pts;
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1e-12;
    let worst = -1, wd = 0;
    for (let i = a + 1; i < b; i++) { const d = Math.abs(dy * (pts[i][0] - ax) - dx * (pts[i][1] - ay)) / L; if (d > wd) { wd = d; worst = i; } }
    if (wd > eps) { keep[worst] = 1; stack.push([a, worst], [worst, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}
/**
 * A small outline of Singapore for record-table maps: every planning area's outer rings,
 * simplified (eps in degrees, ~90 m by default) and rounded to 4 decimals. Pure.
 */
export function outlineFromGeoJson(geo, { eps = 0.0008 } = {}) {
  const areas = [];
  let notDegrees = 0;
  // Polygons from any geometry: Polygon, MultiPolygon, or a GeometryCollection of them (KML exports).
  const polysOf = (g) => !g ? [] : g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : g.type === "GeometryCollection" ? (g.geometries || []).flatMap(polysOf) : [];
  for (const f of geo?.features || []) {
    const polys = polysOf(f.geometry);
    const rings = [];
    for (const poly of polys) {
      const outer = (poly?.[0] || []).map((c) => [Number(c[0]), Number(c[1])]);
      if (outer.some(([x, y]) => !(Math.abs(x) <= 180 && Math.abs(y) <= 90))) { notDegrees++; continue; } // e.g. SVY21 metres
      const s = simplifyRing(outer, eps).map(([x, y]) => [+x.toFixed(4), +y.toFixed(4)]);
      if (s.length >= 4) rings.push(s);
    }
    if (rings.length) areas.push({ name: f.properties?.PLN_AREA_N || "", rings });
  }
  return { areas, ...(notDegrees ? { skipped: `${notDegrees} rings not in longitude/latitude` } : {}) };
}

// Researcher helpers: citation, API snippets, CSV, indexing and chart export.
// Everything except the two download/export functions at the bottom is pure and unit-tested.
import { UPSTREAM } from "./config.js";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const longDate = (d) => `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;

/** APA 7 style data-set citation with the date accessed. */
export function citeAPA({ id, name, agency, updated }, accessed = new Date()) {
  const y = updated && !Number.isNaN(Date.parse(updated)) ? new Date(updated).getFullYear() : "n.d.";
  const author = agency && agency !== "Unknown agency" ? agency : "data.gov.sg";
  return `${author}. (${y}). ${name || id} [Data set]. data.gov.sg. Retrieved ${longDate(accessed)}, from https://data.gov.sg/datasets/${id}/view`;
}

/** The exact API call and short snippets (curl, Python stdlib) for the rows of a dataset. */
export function apiSnippets(id, limit = 100) {
  const url = `${UPSTREAM.datastoreBase}/datastore_search?resource_id=${encodeURIComponent(id)}&limit=${limit}`;
  return {
    url,
    curl: `curl -s "${url}"`,
    python: [
      "import json, urllib.request",
      "",
      `url = "${url}"`,
      "with urllib.request.urlopen(url) as r:",
      "    data = json.load(r)",
      "rows = data[\"result\"][\"records\"]",
      "print(len(rows), \"rows;\", data[\"result\"][\"total\"], \"in total\")",
    ].join("\n"),
  };
}

/** RFC 4180 CSV. */
export function toCSV(headers, rows) {
  const cell = (v) => {
    const s = v == null ? "" : String(v);
    return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n") + "\r\n";
}

/** Re-base a series so its first positive value = 100. Returns null if there is no usable base. */
export function indexSeries(points) {
  const base = points.find((p) => Number.isFinite(p.y) && p.y > 0);
  if (!base) return null;
  return points.map((p) => ({ ...p, y: (p.y / base.y) * 100 }));
}

/** Safe, readable file name from a dataset title. */
export function fileBase(name, id) {
  const slug = String(name || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
  return slug ? `${slug}-${id}` : id;
}

// ---------- browser-only ----------

const STYLE_PROPS = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-dasharray", "stroke-linecap", "stroke-linejoin", "opacity", "font-size", "font-family", "font-weight", "text-anchor", "dominant-baseline", "visibility"];

/**
 * Standalone SVG string of a rendered chart: computed styles inlined (CSS variables resolved),
 * an opaque background, a title on top and a source line underneath.
 */
export function chartToSVG(svgEl, { title, source }) {
  const vb = svgEl.viewBox.baseVal;
  const W = vb.width, H = vb.height, top = 36, bottom = 30;
  const clone = svgEl.cloneNode(true);
  const src = svgEl.querySelectorAll("*"), dst = clone.querySelectorAll("*");
  src.forEach((el, i) => {
    const cs = getComputedStyle(el);
    const parts = STYLE_PROPS.map((p) => `${p}:${cs.getPropertyValue(p)}`).filter((d) => !/:\s*$/.test(d));
    dst[i].setAttribute("style", parts.join(";"));
    for (const a of ["fill", "stroke"]) if (/var\(/.test(dst[i].getAttribute(a) || "")) dst[i].removeAttribute(a);
    dst[i].removeAttribute("class");
    dst[i].removeAttribute("tabindex");
  });
  clone.querySelectorAll(".hit, [data-export-skip]").forEach((n) => n.remove());
  const root = getComputedStyle(document.documentElement);
  const bg = root.getPropertyValue("--surface").trim() || "#ffffff";
  const ink = root.getPropertyValue("--ink").trim() || "#111111";
  const ink3 = root.getPropertyValue("--ink-3").trim() || "#666666";
  const font = getComputedStyle(document.body).fontFamily.replace(/"/g, "'");
  const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
  const inner = clone.innerHTML;
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 ${-top} ${W} ${H + top + bottom}" width="${W}" height="${H + top + bottom}" font-family="${font}">
<rect x="0" y="${-top}" width="${W}" height="${H + top + bottom}" fill="${bg}"/>
<text x="8" y="${-top + 22}" font-size="15" font-weight="600" fill="${ink}">${esc(title)}</text>
${inner}
<text x="8" y="${H + 20}" font-size="11" fill="${ink3}">${esc(source)}</text>
</svg>`;
}

export function download(filename, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Rasterise an SVG string to a PNG Blob at `scale`. */
export function svgToPNG(svgString, scale = 2) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
      const g = c.getContext("2d");
      g.scale(scale, scale); g.drawImage(img, 0, 0);
      c.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG export failed"))), "image/png");
    };
    img.onerror = () => reject(new Error("PNG export failed"));
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgString);
  });
}

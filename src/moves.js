// Home strip "Biggest moves": datasets whose latest change is largest compared with their own
// history (not the most recently updated). Uses only sparks.json and the catalogue snapshot.
import { loadSparks, annotated } from "./explore.js";
import { topicSummaries, topicTiles } from "./topicpage.js";
import { revealOnView } from "./motion.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const median = (a) => { const s = a.slice().sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };
const yearOf = (label) => Number(String(label || "").match(/(\d{4})/)?.[1]) || null;

/**
 * Score one sparkline's latest step against its earlier steps. Returns null when there isn't
 * enough history. { last, prev, delta, pct, typical, ratio, largest, steps }. Pure.
 * typical = median absolute step (robust to a few spikes); ratio = |delta| / typical.
 */
export function moveOf(points, { minPoints = 12 } = {}) {
  if (!Array.isArray(points) || points.length < minPoints) return null;
  const steps = []; for (let i = 1; i < points.length; i++) steps.push(points[i] - points[i - 1]);
  const delta = steps.at(-1), hist = steps.slice(0, -1).map(Math.abs);
  const typical = median(hist);
  if (!typical) return null;
  const prev = points.at(-2), last = points.at(-1);
  return { last, prev, delta, pct: prev ? (delta / Math.abs(prev)) * 100 : null, typical, ratio: Math.abs(delta) / typical, largest: Math.abs(delta) > Math.max(...hist), steps: steps.length };
}

/**
 * Datasets ranked by how unusual their latest move is. Sparklines whose latest point is more
 * than `maxAgeYears` old are skipped (an unusual move from 2009 is history, not news).
 * opts.updatedWithinDays: keep only datasets updated in that window (a filter, never the sort).
 */
export function biggestMoves(list, sparks, { n = 8, now = new Date(), maxAgeYears = 2, updatedWithinDays = null, minRatio = 2 } = {}) {
  const yNow = now.getUTCFullYear();
  const out = [];
  for (const d of list) {
    const s = sparks?.[d.id];
    if (!s || d.deprecated) continue;
    const y = yearOf(s.to);
    if (!y || yNow - y > maxAgeYears) continue;
    if (updatedWithinDays != null && !(d.updated && now - new Date(d.updated) <= updatedWithinDays * 86400000)) continue;
    const m = moveOf(s.points);
    if (!m || m.ratio < minRatio) continue;
    out.push({ d, s, m });
  }
  return out.sort((a, b) => b.m.ratio - a.m.ratio || a.d.name.localeCompare(b.d.name)).slice(0, n);
}

function moveSpark(points) {
  const lo = Math.min(...points), hi = Math.max(...points), n = points.length;
  const xy = (v, i) => `${((i / (n - 1)) * 156 + 2).toFixed(1)},${(40 - ((v - lo) / (hi - lo || 1)) * 34).toFixed(1)}`;
  const pts = points.map(xy);
  return `<svg class="move-spark" viewBox="0 0 160 44" aria-hidden="true"><polyline class="hist" pathLength="1" points="${pts.slice(0, -1).join(" ")}"/><polyline class="now" pathLength="1" points="${pts.slice(-2).join(" ")}"/><circle class="now-dot" cx="${pts.at(-1).split(",")[0]}" cy="${pts.at(-1).split(",")[1]}" r="3"/></svg>`;
}
const fmtPct = (p) => (p == null ? "" : `${p > 0 ? "up" : "down"} ${Math.abs(p) < 10 ? Math.abs(p).toFixed(1) : Math.round(Math.abs(p))}%`);
function moveCard({ d, s, m }) {
  const how = m.largest ? `the largest change in its last ${m.steps} steps` : `about ${m.ratio < 10 ? m.ratio.toFixed(1) : Math.round(m.ratio)}× its usual step`;
  return `<li><a class="move-card" href="#/d/${esc(d.id)}">
    ${moveSpark(s.points)}
    <span class="move-title">${esc(d.name)}</span>
    <span class="move-what"><b>${esc(fmtPct(m.pct) || (m.delta > 0 ? "up" : "down"))}</b> to ${esc(s.to)}${s.label ? ` · ${esc(s.label)}` : ""}</span>
    <span class="move-how">${esc(how)}</span>
  </a></li>`;
}

/** Render the strip (and the compact topic tiles under it) into `root`. */
export async function renderMoves(root, datasets, { now = new Date() } = {}) {
  if (!root || !datasets.length) return;
  const sparks = await loadSparks();
  const list = annotated(datasets);
  const week = root.dataset.filter === "week";
  const moves = biggestMoves(list, sparks, { now, updatedWithinDays: week ? 7 : null });
  const tiles = topicSummaries(list, sparks).filter((t) => t.id !== "other");
  root.innerHTML = `
    <section class="shelf moves-shelf" aria-labelledby="moves-h">
      <div class="shelf-head"><h2 id="moves-h">Biggest moves</h2>
        <p>Series whose latest change is unusually large for them, measured against their own history</p>
        <span class="seg" role="radiogroup" aria-label="Which datasets">
          <label><input type="radio" name="moves-f" value="all"${week ? "" : " checked"}><span>All</span></label>
          <label><input type="radio" name="moves-f" value="week"${week ? " checked" : ""}><span>Updated this week</span></label>
        </span></div>
      ${moves.length ? `<ul class="moves" role="list">${moves.map(moveCard).join("")}</ul>` : `<p class="note">${week ? "No dataset updated this week has an unusual latest move." : "No unusual moves in the sparklines right now."}</p>`}
      <p class="note">Each sparkline is the dataset's main series from its newest rows; the last step is highlighted. "Usual step" is the median size of its earlier changes.</p>
    </section>
    ${tiles.length ? `<section class="shelf" aria-labelledby="tiles-h"><div class="shelf-head"><h2 id="tiles-h">Browse by topic</h2><p><a href="#/topics">All topics →</a></p></div>${topicTiles(tiles, { compact: true })}</section>` : ""}`;
  revealOnView([...root.querySelectorAll(".move-card, .topic-tile")]);
  root.querySelectorAll("input[name=moves-f]").forEach((r) => r.addEventListener("change", () => { root.dataset.filter = r.value; renderMoves(root, datasets, { now }); root.querySelector(`input[value=${r.value}]`)?.focus(); }));
}

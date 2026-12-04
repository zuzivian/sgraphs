// Home page topic shelves with lazily loaded mini-chart cards.
import { FEATURED, TOPICS } from "./featured.js";
import { loadCard, loadFeaturedSnapshot } from "./api.js";
import { summarize, caption } from "./insights.js";


const NS = "http://www.w3.org/2000/svg";
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** Ids of featured cards that loaded and charted (for "Surprise me"). */
export const readyCards = new Set();

/**
 * Render the shelves into `root`. Cards load as they near the viewport, one queued
 * request each at most (precomputed featured.json costs none). Failed cards are removed.
 */
export function renderShelves(root, { signal } = {}) {
  root.innerHTML = TOPICS.map((t) => `
    <section class="shelf" data-topic="${t.key}" aria-labelledby="shelf-${t.key}">
      <div class="shelf-head"><h2 id="shelf-${t.key}">${esc(t.label)}</h2><p>${esc(t.blurb)}</p></div>
      <ul class="shelf-row" role="list">
        ${FEATURED.filter((f) => f.topic === t.key).map((f) => `
          <li class="mini" data-id="${f.id}">
            <a class="mini-link" href="#/d/${f.id}">
              <span class="mini-title">${esc(f.title)}</span>
              <span class="mini-sub" aria-hidden="true">&nbsp;</span>
              <span class="mini-chart skeleton" aria-hidden="true"><span></span></span>
              <span class="mini-cap">Loading…</span>
            </a>
          </li>`).join("")}
      </ul>
    </section>`).join("");

  const cards = [...root.querySelectorAll(".mini")];
  const load = (li) => {
    if (li.dataset.state) return;
    li.dataset.state = "loading";
    const cfg = FEATURED.find((f) => f.id === li.dataset.id);
    loadCard(cfg.id, (rows) => summarize(rows, { prefer: cfg.prefer, unit: cfg.unit }), { signal }).then((s) => {
      if (signal?.aborted) return;
      // The build bakes the caption text in; compute it only for cards loaded at runtime.
      const cap = s && (s.captionText ? { text: s.captionText } : caption(s, cfg.caption) || caption(s, "auto"));
      if (!s || !cap) return drop(li);
      fill(li, cfg, s, cap);
      readyCards.add(cfg.id);
    }).catch((e) => { if (e.name !== "AbortError") drop(li); });
  };
  // Precomputed cards cost nothing, so fill them at once; the rest load as they scroll
  // (vertically, or sideways in a phone shelf) into view.
  loadFeaturedSnapshot({ signal }).then((snap) => {
    const lazy = cards.filter((c) => { if (c.dataset.id in snap) { load(c); return false; } return true; });
    if (!lazy.length) return;
    if (!("IntersectionObserver" in window)) return lazy.forEach(load);
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { io.unobserve(e.target); load(e.target); }
    }, { rootMargin: "200px 200px" });
    lazy.forEach((c) => io.observe(c));
    signal?.addEventListener("abort", () => io.disconnect(), { once: true });
  }).catch(() => {});
}

function drop(li) {
  const shelf = li.closest(".shelf");
  li.remove();
  if (shelf && !shelf.querySelector(".mini")) shelf.remove();
}

function fill(li, cfg, s, cap) {
  li.dataset.state = "ready";
  const a = li.querySelector(".mini-link");
  const range = s.kind === "time" ? `${s.points[0].label} – ${s.points.at(-1).label}` : `${s.categories} ${s.xLabel.toLowerCase()} values`;
  li.querySelector(".mini-sub").textContent = [s.seriesName, range].filter(Boolean).join(" · ");
  li.querySelector(".mini-sub").removeAttribute("aria-hidden");
  const chart = li.querySelector(".mini-chart");
  chart.classList.remove("skeleton");
  chart.innerHTML = "";
  chart.appendChild(s.kind === "time" ? sparkline(s) : miniBars(s));
  li.querySelector(".mini-cap").textContent = cap.text;
  a.setAttribute("aria-label", `${cfg.title}. ${s.seriesName ? s.seriesName + ". " : ""}${cap.text}. ${range}.`);
}

function svg(w, h) {
  const el = document.createElementNS(NS, "svg");
  el.setAttribute("viewBox", `0 0 ${w} ${h}`);
  el.setAttribute("aria-hidden", "true");
  el.setAttribute("focusable", "false");
  return el;
}

/** Sparkline with an area wash and a marker on the latest value. */
export function sparkline(s, w = 240, h = 64) {
  const el = svg(w, h);
  const ys = s.points.map((p) => p.y);
  const lo = Math.min(...ys), hi = Math.max(...ys);
  const x0 = s.points[0].x, x1 = s.points.at(-1).x;
  const X = (x) => 2 + ((x - x0) / (x1 - x0 || 1)) * (w - 8);
  const Y = (y) => h - 4 - ((y - lo) / (hi - lo || 1)) * (h - 10);
  const d = s.points.map((p, i) => `${i ? "L" : "M"}${X(p.x).toFixed(1)},${Y(p.y).toFixed(1)}`).join("");
  el.innerHTML = `<path d="${d}L${X(x1).toFixed(1)},${h}L${X(x0).toFixed(1)},${h}Z" class="spark-area"/>
    <path d="${d}" class="spark-line" vector-effect="non-scaling-stroke"/>
    <circle cx="${X(x1).toFixed(1)}" cy="${Y(s.points.at(-1).y).toFixed(1)}" r="3" class="spark-dot"/>`;
  return el;
}

/** Top-5 horizontal bars. */
export function miniBars(s, w = 240, h = 64) {
  const el = svg(w, h);
  const top = s.points.slice(0, 5);
  const max = Math.max(...top.map((p) => p.y), 0) || 1;
  const row = h / top.length;
  el.innerHTML = top.map((p, i) =>
    `<rect x="0" y="${(i * row + 2).toFixed(1)}" width="${Math.max(2, (p.y / max) * w).toFixed(1)}" height="${(row - 4).toFixed(1)}" rx="2" class="${i ? "bar-rest" : "bar-top"}"/>`).join("");
  return el;
}


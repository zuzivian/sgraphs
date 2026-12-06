// "You might also like": datasets related to the one on screen, from the catalogue snapshot alone
// (topic, title words, agency, and whether the build proved it charts). Pure, no network.
import { STORIES } from "./stories.js";

// Words that say little about what a dataset is about.
const STOP = new Set(("singapore annual annually monthly quarterly yearly weekly daily total totals number numbers data dataset " +
  "by and the of for in on at to from with per a an or as is are its into over under between among " +
  "type types by-type level levels rate rates average mean median key indicator indicators statistics " +
  "table series overall main other others selected based basis current constant prices year years month months quarter").split(/\s+/));

/** Title words (lower case, 4+ letters, no stop words, crude plural folding). Pure. */
export function titleWords(name) {
  return new Set(String(name || "").toLowerCase().replace(/[^a-z\s-]/g, " ").split(/[\s-]+/)
    .filter((w) => w.length >= 4 && !STOP.has(w)).map((w) => w.replace(/(ies)$/, "y").replace(/([^s])s$/, "$1")));
}

/**
 * Related datasets for `target` among annotated `list` (from discover.annotate): same topic (+3,
 * not for "other"), shared title words (+1.5 each, up to 3), same agency (+1), proven to chart
 * (+1). Needs a score of at least 3 and at least one shared word or the same topic. Leaves out
 * the target, deprecated datasets and exact same titles; at most 2 from any one agency, so the list
 * isn't one agency's tables. Best first, longer history breaking ties. Pure.
 */
export function relatedDatasets(target, list, { proven = new Set(), k = 4 } = {}) {
  if (!target) return [];
  const tw = titleWords(target.name), name = String(target.name || "").toLowerCase();
  const scored = [];
  for (const d of list) {
    if (d.id === target.id || d.deprecated || String(d.name || "").toLowerCase() === name) continue;
    let shared = 0;
    for (const w of titleWords(d.name)) if (tw.has(w)) shared++;
    const sameTopic = d.topic && d.topic === target.topic && d.topic !== "other";
    if (!shared && !sameTopic) continue;
    const score = (sameTopic ? 3 : 0) + 1.5 * Math.min(3, shared) + (d.agency && d.agency === target.agency ? 1 : 0) + (proven.has(d.id) ? 1 : 0);
    if (score >= 3) scored.push({ d, score });
  }
  scored.sort((a, b) => b.score - a.score || (b.d.years || 0) - (a.d.years || 0) || String(a.d.name).localeCompare(String(b.d.name)));
  const out = [], perAgency = new Map();
  for (const { d } of scored) {
    const n = perAgency.get(d.agency) || 0;
    if (n >= 2) continue;
    perAgency.set(d.agency, n + 1);
    out.push(d);
    if (out.length >= k) break;
  }
  return out;
}

/** Stories on a topic (by the story's own topic id). Pure. */
export const storiesOnTopic = (topic, stories = STORIES) => (topic && topic !== "other" ? stories.filter((s) => s.topic === topic) : []);

/** Examples the empty search box cycles through: everyday words that match many tables. */
export const EXAMPLE_QUERIES = ["rainfall", "HDB resale", "COE", "population", "visitor arrivals", "GDP", "dengue", "electricity", "births", "unemployment"];

// "You've explored N of 12 stories": a discovery thread. Which stories this browser has opened is
// kept in localStorage on this device only (never sent anywhere), and the reader can forget it.
import { STORIES } from "./stories.js";
import { guessed, forgetGuessed } from "./guess.js";

const KEY = "sgraphs.explored";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Slugs this device has opened, in story order (unknown slugs dropped). */
export function explored(store = globalThis.localStorage) {
  let raw = [];
  try { raw = JSON.parse(store?.getItem(KEY) || "[]"); } catch { raw = []; }
  const seen = new Set(Array.isArray(raw) ? raw : []);
  return STORIES.map((s) => s.slug).filter((slug) => seen.has(slug));
}
export function markExplored(slug, store = globalThis.localStorage) {
  if (!STORIES.some((s) => s.slug === slug)) return explored(store);
  const list = explored(store);
  if (!list.includes(slug)) list.push(slug);
  try { store?.setItem(KEY, JSON.stringify(list)); } catch { /* private mode: the thread just doesn't remember */ }
  return explored(store);
}
export function forgetExplored(store = globalThis.localStorage) {
  try { store?.removeItem(KEY); } catch { /* nothing kept */ }
}

/**
 * The next story to suggest: the first unexplored one after `current` in story order (wrapping),
 * or null when all are explored. `ok(story)` can skip stories (e.g. ones missing from the build). Pure.
 */
export function nextStory(seen, current = null, ok = () => true) {
  const n = STORIES.length, at = Math.max(-1, STORIES.findIndex((s) => s.slug === current));
  for (let k = 1; k <= n; k++) {
    const s = STORIES[(at + k) % n];
    if (s.slug !== current && !seen.includes(s.slug) && ok(s)) return s;
  }
  return null;
}

/** The thread's markup: count, one dot per story (filled = explored), the next suggestion, a Forget button. */
export function threadHtml(seen, current = null, ok = () => true, nGuessed = 0) {
  const n = STORIES.length, k = seen.length, next = nextStory(seen, current, ok);
  const count = k === 0 ? `<span><b>${n} stories</b> to explore</span>`
    : k >= n ? `<span>You've explored <b>all ${n}</b> stories</span>`
      : `<span>You've explored <b>${k} of ${n}</b> stories</span>`;
  const dots = `<span class="thread-dots" aria-hidden="true">${STORIES.map((s) => `<i class="${seen.includes(s.slug) ? "on" : ""}${s.slug === current ? " cur" : ""}"></i>`).join("")}</span>`;
  const go = next ? `<a class="thread-next" href="#/story/${next.slug}">${k === 0 ? "Start with" : "Next"}: ${esc(next.title)} <span aria-hidden="true">→</span></a>` : "";
  const forget = k ? `<button type="button" class="thread-forget" title="Clears the list this browser keeps">Forget<span class="sr-only"> which stories I've explored</span></button>` : "";
  const g = nGuessed ? `<span class="thread-guessed">· guessed <b>${nGuessed}</b></span>` : "";
  return `${count}${g}${dots}${go}<span class="thread-note">Kept on this device only${forget ? " · " : ""}${forget}</span>`;
}

/** Fill (and keep filling) a thread element. */
export function renderThread(el, current = null, ok = () => true) {
  if (!el) return;
  const paint = () => {
    el.innerHTML = threadHtml(explored(), current, ok, guessed().length);
    el.querySelector(".thread-forget")?.addEventListener("click", () => {
      forgetExplored(); forgetGuessed();
      paint();
      document.querySelectorAll(".story-card.seen").forEach((li) => li.classList.remove("seen"));
      el.querySelector(".thread-next")?.focus();
    });
  };
  paint();
  el.hidden = false;
}

/** Mark the story cards this device has opened (a small "Explored" tick). */
export function markCards(root) {
  const seen = new Set(explored());
  root?.querySelectorAll(".story-card[data-slug]").forEach((li) => li.classList.toggle("seen", seen.has(li.dataset.slug)));
}

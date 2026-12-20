// Higher or lower? on the home page (see higherlower.js for the rules). Loads one story's static
// JSON when the card scrolls into view; each round after that is computed in the browser. Buttons,
// so it plays from the keyboard; the reveal's bars ease out from zero (reduced motion: they're just there).
import { HOL_STORIES, makeRound, barWidths, score, loadScore, saveScore } from "./higherlower.js";
import { STORIES } from "./stories.js";

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const scoreText = (s) => `Streak ${s.streak} · best ${s.best}`;

/** loadStory(slug) -> story JSON or null (the story page's cached loader). */
export function renderHol(root, { loadStory, signal, rng = Math.random } = {}) {
  root.innerHTML = `
    <section class="shelf hol-shelf" aria-labelledby="hol-h">
      <div class="shelf-head"><h2 id="hol-h">Higher or lower?</h2><p>Two from one story, one moment: pick the higher. <span class="hol-score"></span></p></div>
      <div class="hol-card" aria-busy="true">
        <p class="hol-q">Loading a round…</p>
        <p class="hol-m"></p>
        <div class="hol-opts" role="group" aria-labelledby="hol-q-text"></div>
        <p class="hol-result" aria-live="polite"></p>
        <div class="hol-foot" hidden><a class="hol-link" href="#/">See it in the story <span aria-hidden="true">→</span></a><button type="button" class="btn small hol-next">Next round <span aria-hidden="true">→</span></button></div>
      </div>
    </section>`;
  const card = root.querySelector(".hol-card"), q = root.querySelector(".hol-q"), m = root.querySelector(".hol-m");
  const opts = root.querySelector(".hol-opts"), result = root.querySelector(".hol-result"), foot = root.querySelector(".hol-foot");
  const link = root.querySelector(".hol-link"), next = root.querySelector(".hol-next"), scoreEl = root.querySelector(".hol-score");
  q.id = "hol-q-text";
  let s = loadScore(), round = null, answered = false;
  scoreEl.textContent = scoreText(s);
  // Stories in a shuffled order, cycled; ones whose data didn't build are dropped.
  let queue = [], live = [...HOL_STORIES];
  const nextSlug = () => { if (!queue.length) queue = [...live].sort(() => rng() - 0.5); return queue.shift(); };

  async function newRound() {
    answered = false;
    for (let tries = 0; tries < HOL_STORIES.length && live.length; tries++) {
      const slug = nextSlug();
      const d = await loadStory(slug, { signal }).catch(() => null);
      if (signal?.aborted) return;
      const r = d && makeRound(slug, d, rng);
      if (!r) { live = live.filter((x) => x !== slug); queue = queue.filter((x) => x !== slug); continue; }
      round = r;
      const meta = STORIES.find((x) => x.slug === slug);
      q.textContent = r.question;
      m.textContent = `${r.label} · ${meta?.title || slug}`;
      opts.innerHTML = ["a", "b"].map((k) => `<button type="button" class="hol-opt" data-side="${k}"><span class="hol-name">${esc(r[k].label)}</span><span class="hol-bar" aria-hidden="true"><i></i></span><span class="hol-val"></span></button>`).join("");
      result.textContent = "";
      foot.hidden = true;
      card.classList.remove("revealed");
      card.removeAttribute("aria-busy");
      return;
    }
    q.textContent = "No rounds in this build.";
    card.removeAttribute("aria-busy");
  }

  opts.addEventListener("click", (e) => {
    const b = e.target.closest(".hol-opt");
    if (!b || answered || !round) return;
    answered = true;
    const correct = b.dataset.side === round.higher;
    s = score(s, correct); saveScore(s);
    const [wa, wb] = barWidths(round.a.value, round.b.value);
    for (const el of opts.querySelectorAll(".hol-opt")) {
      const k = el.dataset.side;
      el.setAttribute("aria-disabled", "true");
      el.classList.toggle("picked", el === b);
      el.classList.toggle("higher", k === round.higher);
      el.querySelector(".hol-val").textContent = round[k].text;
      el.querySelector(".hol-bar i").style.setProperty("--w", String((k === "a" ? wa : wb) / 100));
    }
    card.classList.add("revealed");
    // The streak is said with the result (one live region, so nothing is announced twice).
    result.innerHTML = `${esc(correct ? "Right" : "Not this time")}: ${esc(round.compare)} in ${esc(round.period)}.<span class="sr-only"> ${esc(scoreText(s))}.</span>`;
    scoreEl.textContent = scoreText(s);
    link.href = round.link;
    foot.hidden = false;
    next.focus({ preventScroll: true });
  });
  next.addEventListener("click", () => { newRound().then(() => opts.querySelector(".hol-opt")?.focus({ preventScroll: true })); });

  // Load the first round only when the card is near the viewport (one small static file).
  const io = new IntersectionObserver((ents) => { if (ents.some((x) => x.isIntersecting)) { io.disconnect(); newRound(); } }, { rootMargin: "200px" });
  io.observe(card);
  signal?.addEventListener("abort", () => io.disconnect());
}

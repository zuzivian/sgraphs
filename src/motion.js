// Small-motion helpers shared by the home page: one requestAnimationFrame loop drives every
// animated thumbnail, and only while it is on screen and the tab is visible. Reduced motion:
// nothing here animates; callers draw their end state instead.

export const reducedMotion = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
/** The one easing used across the UI (also in CSS as --ease). */
export const ease = (t) => 1 - Math.pow(1 - t, 3);

const players = new Set();
let raf = 0, lastTs = 0;
function tick(ts) {
  const dt = lastTs ? Math.min(100, ts - lastTs) : 16;
  lastTs = ts;
  let any = false;
  for (const p of players) if (p.visible && !p.done) { p.step(dt); any = true; }
  raf = any && !document.hidden ? requestAnimationFrame(tick) : 0;
  if (!raf) lastTs = 0;
}
const wake = () => { if (!raf && !document.hidden) raf = requestAnimationFrame(tick); };
if (typeof document !== "undefined") document.addEventListener("visibilitychange", wake);

let io = null;
const observe = (el, p) => {
  io ??= new IntersectionObserver((entries) => {
    for (const e of entries) { const q = e.target.__player; if (q) { q.visible = e.isIntersecting; if (q.visible) wake(); } }
  }, { threshold: 0.15 });
  el.__player = p;
  io.observe(el);
};

/**
 * Play a period animation on `el`: draw(f) is called with a fractional period index.
 * opts: { from = 0, to, perSecond = 8, loop = true, holdMs = 1800, onSettle(f) }.
 * Returns { scrubTo(f), resume(), stop(), get f }. With reduced motion it draws `to` once.
 */
export function playPeriods(el, draw, { from = 0, to, perSecond = 8, loop = true, holdMs = 1800, onSettle } = {}) {
  if (reducedMotion()) { draw(to); onSettle?.(to); return { scrubTo: (f) => draw(f), resume() {}, stop() {}, get f() { return to; } }; }
  let f = from, hold = 0, scrubbing = false, drawn = -1;
  const p = {
    visible: false, done: false,
    step(dt) {
      if (scrubbing) return;
      if (f >= to) {
        if (!loop) { p.done = true; onSettle?.(to); return; }
        hold += dt; if (hold < holdMs) return; hold = 0; f = from;
      } else f = Math.min(to, f + (dt / 1000) * perSecond);
      // Redraw at most ~30 times a second, and only when the picture changes.
      const q = Math.round(f * 4) / 4;
      if (q !== drawn) { drawn = q; draw(q); }
    },
  };
  players.add(p);
  observe(el, p);
  return {
    scrubTo(x) { scrubbing = true; f = Math.max(0, Math.min(to, x)); drawn = f; draw(f); },
    resume() { scrubbing = false; p.done = false; wake(); },
    stop() { players.delete(p); io?.unobserve(el); },
    get f() { return f; },
  };
}

/** Add .in to elements as they first scroll into view (staggered reveals, sparkline draw-in). */
let revealIo = null;
export function revealOnView(els) {
  if (reducedMotion() || typeof IntersectionObserver !== "function") { els.forEach((el) => el.classList.add("in")); return; }
  revealIo ??= new IntersectionObserver((entries) => { for (const e of entries) if (e.isIntersecting) { e.target.classList.add("in"); revealIo.unobserve(e.target); } }, { threshold: 0.1 });
  els.forEach((el, i) => { el.style.setProperty("--i", String(i % 8)); el.classList.add("reveal"); revealIo.observe(el); });
}

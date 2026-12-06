// Small-motion helpers: one requestAnimationFrame loop drives every animated thumbnail, and only
// while it is on screen and the tab is visible. Motion is off when the system asks for reduced
// motion, when the reader pauses it (the header's "Reduce motion", remembered in this browser), or
// by default when the browser asks to save data. Off means callers draw their end state.

const KEY = "sgraphs.motion"; // "on" | "off" | absent (follow the system / Save-Data)
let pref = (() => { try { return localStorage.getItem(KEY); } catch { return null; } })();
export const systemReduced = () => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const saveData = () => Boolean(typeof navigator !== "undefined" && navigator.connection?.saveData);
/** True when nothing should move (checked at the moment of use, so a change applies at once). */
export const reducedMotion = () => systemReduced() || pref === "off" || (pref !== "on" && saveData());
/** The reader's own choice: true = paused. */
export const motionPaused = () => pref === "off" || (pref !== "on" && saveData());
/** Mirror the state on <html data-motion> for CSS. */
export function applyMotionAttr() { if (typeof document !== "undefined") document.documentElement.dataset.motion = reducedMotion() ? "off" : "on"; }
/** Pause (false) or allow (true) motion; tells every player and chart (event "sgraphs:motion"). */
export function setMotion(on) {
  pref = on ? "on" : "off";
  try { localStorage.setItem(KEY, pref); } catch {}
  applyMotionAttr();
  document.dispatchEvent(new CustomEvent("sgraphs:motion", { detail: { off: reducedMotion() } }));
}
/** Run fn(off) whenever motion is switched; returns an unsubscribe. */
export function onMotionChange(fn) {
  const h = (e) => fn(e.detail.off);
  document.addEventListener("sgraphs:motion", h);
  return () => document.removeEventListener("sgraphs:motion", h);
}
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
const wake = () => { if (!raf && !document.hidden && !reducedMotion()) raf = requestAnimationFrame(tick); };
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", wake);
  // Switching motion off settles every player on its end state; on, loops play again.
  document.addEventListener("sgraphs:motion", (e) => { for (const p of players) e.detail.off ? p.settle() : p.unsettle(); if (!e.detail.off) wake(); });
}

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
 * opts: { from = 0, to, perSecond = 8, loop = true, holdMs = 1800, onSettle(f), fps = 25, steps = 4 }.
 * Redraws at most `fps` times a second and only when the picture changes: `steps` per period (4
 * for pictures that glide between periods, 1 for ones that only change at whole periods).
 * Returns { scrubTo(f), resume(), stop(), get f }. With motion off it draws `to` (and settles).
 */
export function playPeriods(el, draw, { from = 0, to, perSecond = 8, loop = true, holdMs = 1800, onSettle, fps = 25, steps = 4 } = {}) {
  let f = reducedMotion() ? to : from, hold = 0, scrubbing = false, drawn = -1, since = Infinity;
  const minMs = 1000 / fps;
  const settle = () => { f = to; drawn = to; draw(to); onSettle?.(to); p.done = true; };
  const p = {
    visible: false, done: false,
    step(dt) {
      if (scrubbing) return;
      since += dt;
      if (f >= to) {
        if (!loop) { settle(); return; }
        hold += dt; if (hold < holdMs) return; hold = 0; f = from;
      } else f = Math.min(to, f + (dt / 1000) * perSecond);
      const q = f >= to ? to : Math.floor(f * steps) / steps;
      if (q !== drawn && (since >= minMs || f >= to)) { drawn = q; since = 0; draw(q); }
    },
    settle,
    // Motion back on: loops start again; a one-shot (loop: false) stays where it settled.
    unsettle() { if (loop && p.done) { p.done = false; f = from; hold = 0; } },
  };
  players.add(p);
  observe(el, p);
  if (reducedMotion()) settle();
  return {
    scrubTo(x) { scrubbing = true; f = Math.max(0, Math.min(to, x)); drawn = f; draw(f); },
    resume() { scrubbing = false; if (reducedMotion()) { settle(); return; } if (loop || f < to) p.done = false; wake(); },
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

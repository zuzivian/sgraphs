import { MOTION, easeInOut, keyframes } from "./motiontokens.js";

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
/** Ease out, for things settling into place (tokens in motiontokens.js; CSS: --ease). */
export { easeOut as ease, easeInOut } from "./motiontokens.js";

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
 * Play a period animation on `el`: draw(f) is called every frame with a fractional period index.
 * The playhead eases (in-out) from keyframe to keyframe, `stepMs` each; the keyframes are real
 * periods from `from` to `to` (motiontokens.keyframes), and the values in between glide through
 * every real period on the way. Time-based, so speed doesn't depend on the frame rate.
 * opts: { from = 0, to, frames, stepMs, loop = true, holdMs, onSettle(f) }. A loop rests on its
 * last frame, then fades out and back in at the start (no jump). Returns { scrubTo(f), resume(),
 * stop(), get f }. With motion off it draws `to` (and settles).
 */
export function playPeriods(el, draw, { from = 0, to, frames = null, stepMs = MOTION.thumbStepMs, loop = true, holdMs = MOTION.thumbHoldMs, onSettle } = {}) {
  const ks = frames || keyframes(from, to);
  let f = reducedMotion() ? to : ks[0], a = f, kb = 1, el_ = 0, hold = 0, scrubbing = false, rewinding = false;
  const settle = () => { f = to; a = to; kb = ks.length; draw(to); onSettle?.(to); p.done = true; };
  const restart = () => {
    // Fade out, jump to the start unseen, fade back in.
    rewinding = true;
    el.classList.add("rewind");
    setTimeout(() => { f = a = ks[0]; kb = 1; el_ = 0; hold = 0; draw(f); el.classList.remove("rewind"); rewinding = false; }, MOTION.uiMs + 60);
  };
  const p = {
    visible: false, done: false,
    step(dt) {
      if (scrubbing || rewinding) return;
      if (kb >= ks.length) {
        if (!loop) { if (!p.done) settle(); return; }
        hold += dt; if (hold >= holdMs) restart();
        return;
      }
      el_ += dt;
      const t = Math.min(1, el_ / stepMs);
      f = a + (ks[kb] - a) * easeInOut(t);
      draw(f);
      if (t >= 1) { a = ks[kb]; kb++; el_ = 0; if (kb >= ks.length && !loop) settle(); }
    },
    settle,
    // Motion back on: loops start again; a one-shot (loop: false) stays where it settled.
    unsettle() { if (loop && p.done) { p.done = false; f = a = ks[0]; kb = 1; el_ = 0; hold = 0; } },
  };
  players.add(p);
  observe(el, p);
  if (reducedMotion()) settle(); else draw(f);
  return {
    scrubTo(x) { scrubbing = true; f = Math.max(0, Math.min(to, x)); draw(f); },
    resume() {
      scrubbing = false;
      if (reducedMotion()) { settle(); return; }
      // Carry on from where the pointer left it, easing to the next keyframe.
      a = f; kb = ks.findIndex((k) => k > f + 1e-6); el_ = 0; hold = 0;
      if (kb < 0) kb = ks.length;
      if (loop || kb < ks.length) p.done = false;
      wake();
    },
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

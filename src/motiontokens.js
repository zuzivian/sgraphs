// Motion tokens: every duration and easing the site animates with, in one place. CSS reads the
// same values as custom properties (set on :root at start-up by applyMotionTokens); styles.css
// carries the same defaults for the moment before scripts run.
//
// Principles: nothing moves faster than the eye can follow; one period of a story is one calm,
// eased step; values glide between real periods (the label always names a real one); only
// transform/opacity and SVG geometry change, never page layout.

/** Ease in-out (smooth start and stop): a cubic. */
export const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
/** Ease out (decelerate into place): a cubic. */
export const easeOut = (t) => 1 - Math.pow(1 - t, 3);

export const MOTION = {
  // One period of a story chart while playing, by the data's grain (eased in-out per step).
  periodMs: { annual: 900, quarterly: 750, monthly: 600 },
  // Line charts draw continuously; the whole draw takes about this long, whatever the length,
  // within these per-period bounds.
  sweepTotalMs: 12000, sweepMinMs: 40, sweepMaxMs: 450,
  // Speed ramps at the start and end of a sweep (no sudden start or stop).
  rampMs: 500,
  // Home thumbnails: at most this many steps per loop (sampled real periods), each this long.
  thumbSteps: 18, thumbStepMs: 650, thumbHoldMs: 1800,
  // Story of the week autoplay into its spotlight.
  weekStepMs: 520, weekMaxSteps: 12,
  // Walk-through: gliding the chart to a moment's period.
  glideMs: 700, glideMaxMs: 1100,
  // Time machine "Play through the years": tween to the next year, then rest.
  yearMs: 750, yearHoldMs: 350,
  // Surprise me: a reel of titles sliding up and settling on the pick.
  reelMs: 1300, reelTitles: 7,
  // Reveals as cards scroll into view.
  revealMs: 700, revealStaggerMs: 70, revealRisePx: 10,
  // Small UI transitions (hover, cards, steps) and the page cross-fade.
  uiMs: 240, pageFadeMs: 260,
  // Scrubbing (slider, arrow keys, quick picks): the chart eases after the knob with this time
  // constant, and never crosses the whole timeline faster than scrubFullMs.
  scrubTauMs: 140, scrubFullMs: 900,
  // Poke the chart: Shuffle cross-fades to the next story.
  shuffleMs: 320,
};

/**
 * One frame of scrubbing: move f toward target, easing out (an exponential approach with time
 * constant tauMs), at most vmax periods per ms, landing exactly on target once close. Pure.
 */
export function approach(f, target, dtMs, { tauMs = MOTION.scrubTauMs, vmax = Infinity } = {}) {
  const d = target - f;
  if (Math.abs(d) < 0.02) return target;
  const step = d * (1 - Math.exp(-Math.max(0, dtMs) / tauMs));
  const cap = vmax * dtMs;
  return f + (Math.abs(step) > cap ? Math.sign(d) * cap : step);
}

/** The grain of a story's periods: "annual" (2008), "quarterly" (2008 Q1) or "monthly". Pure. */
export function grainOf(periods) {
  const p = String(periods?.[0] ?? "");
  return /^\d{4}$/.test(p) ? "annual" : /Q\d/.test(p) ? "quarterly" : "monthly";
}
/** Milliseconds for one period step of a story, by grain. Pure. */
export const periodMs = (periods) => MOTION.periodMs[grainOf(periods)];
/** Milliseconds per period for a continuous line sweep of N periods. Pure. */
export const sweepMs = (N) => Math.max(MOTION.sweepMinMs, Math.min(MOTION.sweepMaxMs, MOTION.sweepTotalMs / Math.max(1, N - 1)));

/**
 * Keyframes for a looping thumbnail: real period indices from `from` to `to`, at most `max`
 * steps apart evenly, always ending on `to`. Pure.
 */
export function keyframes(from, to, max = MOTION.thumbSteps) {
  const span = to - from;
  if (span <= 0) return [to];
  const stride = Math.max(1, Math.ceil(span / max));
  const out = [];
  for (let i = to; i >= from; i -= stride) out.unshift(i);
  if (out[0] !== from) out.unshift(from);
  return out;
}

/**
 * A playhead through periods. "step" mode: each period is one eased step of `stepMs`; "sweep"
 * mode: constant speed (stepMs per period) with eased ramps at the start and the end. Time-based:
 * advance(dt) works the same at any frame rate. Pure (no DOM).
 */
export function playhead({ N, stepMs, sweep = false, ramp = MOTION.rampMs }) {
  let f = 0, i0 = 0, el = 0, v = 0;
  return {
    reset(at) { f = Math.max(0, Math.min(N - 1, at)); i0 = Math.floor(f); el = (f - i0) * stepMs; v = 0; },
    advance(dt) {
      if (f >= N - 1) return (f = N - 1);
      if (sweep) {
        v = Math.min(1, v + dt / ramp);
        const left = (N - 1 - f) * stepMs; // ms left at full speed
        const slow = Math.max(0.2, Math.min(1, left / ramp));
        f = Math.min(N - 1, f + (dt / stepMs) * easeInOut(v) * slow);
        return f;
      }
      el += dt;
      while (el >= stepMs && i0 < N - 1) { el -= stepMs; i0++; }
      f = i0 >= N - 1 ? N - 1 : i0 + easeInOut(el / stepMs);
      return f;
    },
    get f() { return f; },
    get done() { return f >= N - 1; },
  };
}

/** Put the CSS-facing tokens on :root (custom properties). */
export function applyMotionTokens(root = typeof document !== "undefined" ? document.documentElement : null) {
  if (!root) return;
  const s = root.style;
  s.setProperty("--dur-ui", `${MOTION.uiMs}ms`);
  s.setProperty("--dur-reveal", `${MOTION.revealMs}ms`);
  s.setProperty("--reveal-stagger", `${MOTION.revealStaggerMs}ms`);
  s.setProperty("--reveal-rise", `${MOTION.revealRisePx}px`);
  s.setProperty("--dur-page", `${MOTION.pageFadeMs}ms`);
  s.setProperty("--dur-shuffle", `${MOTION.shuffleMs}ms`);
}

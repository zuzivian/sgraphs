// "Hear it": play a story's series as notes, one per period, low notes for low values and high
// notes for high ones, while the chart steps along. Pure helpers (tracks, schedule, wording) plus a
// tiny Web Audio player. No samples, no dependencies; nothing plays until a person presses the button.
import { formatNumber } from "./parse.js";
import { medianAge } from "./storyutil.js";

const kindOf = (d) => d.kind || "bubble";
const mean = (xs) => { const v = xs.filter((x) => x != null && Number.isFinite(x)); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

/**
 * Every series a story can play: [{ id, label, unit, values }] with one value (or null) per period.
 * The first is the default. Rate pyramids have none (averaging rates across bands would mislead).
 */
export function soundTracks(d, { pinned = [] } = {}) {
  const N = d?.periods?.length || 0;
  if (N < 3) return [];
  const k = kindOf(d);
  let out = [];
  if (k === "bubble") {
    out = d.entities.map((e) => ({ id: e.id, label: `${e.label}: ${d.x.label}`, unit: d.x.unit, values: d.periods.map((_, i) => e.values[i]?.[0] ?? null) }));
  } else if (k === "barrace") {
    const view = Array.isArray(d.views) ? d.views[0] : null;
    const unit = view ? view.unit : d.value?.unit || "";
    const what = view ? view.label : d.value?.label || "";
    out = d.entities.map((e) => ({ id: e.id, label: `${e.label}${what ? `: ${what}` : ""}`, unit, values: d.periods.map((_, i) => (view ? e.v?.[view.id]?.[i] : e.values[i]) ?? null) }));
    if (Array.isArray(d.total) && d.total.length === N) out.unshift({ id: "total", label: `Total${what ? `: ${what}` : ""}`, unit, values: d.total.map((v) => v ?? null) });
  } else if (k === "lines") {
    out = d.panels.flatMap((p) => p.series.map((s) => ({ id: `${p.id}.${s.id}`, label: `${s.label}: ${p.label}`, unit: p.unit, values: s.values.map((v) => v ?? null) })));
  } else if (k === "pyramid") {
    if (d.value?.unit === "%") return [];
    out = [{ id: "median", label: "Median age of residents", unit: "years", values: d.values.map((r) => medianAge(r.M.map((m, b) => m + r.F[b]))) }];
  } else if (k === "heatmap") {
    out = d.panels.map((p) => ({ id: p.id, label: `${p.label}, yearly average of the months`, unit: p.unit, values: p.values.map((row) => (row && row.filter((v) => v != null).length === row.length ? mean(row) : null)) }));
  }
  out = out.filter((t) => t.values.filter((v) => v != null).length >= 3);
  // The default plays first: a pinned or highlighted entity, else (for many entities) the one with
  // the largest latest value, i.e. the chart's leader.
  let first = out.findIndex((t) => pinned.includes(t.id));
  if (first < 0 && (k === "bubble" || k === "barrace") && out[0]?.id !== "total") {
    const latest = (t) => { for (let i = t.values.length - 1; i >= 0; i--) if (t.values[i] != null) return t.values[i]; return -Infinity; };
    first = out.reduce((b, t, i) => (latest(t) > latest(out[b]) ? i : b), 0);
  }
  if (first > 0) out.unshift(...out.splice(first, 1));
  return out;
}

/** Note frequency for a value: two octaves from A3 (220 Hz) up to A5, equal-tempered, linear in value. */
export function freqFor(v, lo, hi) {
  if (v == null) return null;
  const t = hi > lo ? (v - lo) / (hi - lo) : 0.5;
  const semis = Math.round(t * 24);
  return 220 * 2 ** (semis / 12);
}

/**
 * When each note plays: [{ i, at, dur, freq }] (freq null = a rest for a missing period). The
 * whole track lasts about totalMs, with each note between 45 and 300 ms.
 */
export function schedule(values, { totalMs = 9000 } = {}) {
  const N = values.length;
  const step = Math.max(45, Math.min(300, totalMs / N));
  const vs = values.filter((v) => v != null);
  const lo = Math.min(...vs), hi = Math.max(...vs);
  return values.map((v, i) => ({ i, at: i * step, dur: step * 0.9, freq: freqFor(v, lo, hi) }));
}

/** "S$1,500 nominal", "16% of residents", "26.1 years", "−0.6 °C". Exported for tests. */
export function fmtValue(v, unit = "") {
  const r = Math.abs(v) >= 100 ? Math.round(v) : Math.round(v * 10) / 10;
  const n = `${r < 0 ? "−" : ""}${formatNumber(Math.abs(r))}`;
  const m = String(unit).match(/^(S\$|\$|%)\s*,?\s*(.*)$/);
  if (m) { const rest = m[2] ? ` ${m[2]}` : ""; return m[1] === "%" ? `${n}%${rest}` : `${r < 0 ? "−" : ""}${m[1]}${formatNumber(Math.abs(r))}${rest}`; }
  return unit ? `${n} ${unit}` : n;
}
const fmt = fmtValue;

/** What the notes mean, from the data: lowest and highest values and when. */
export function legendText(track, periods) {
  let lo = -1, hi = -1;
  track.values.forEach((v, i) => { if (v == null) return; if (lo < 0 || v < track.values[lo]) lo = i; if (hi < 0 || v > track.values[hi]) hi = i; });
  const rests = track.values.some((v) => v == null) ? " Silent beats are periods with no data." : "";
  return `${track.label}, ${periods[0]} to ${periods.at(-1)}, one note per period. Lowest note: ${fmt(track.values[lo], track.unit)} (${periods[lo]}); highest: ${fmt(track.values[hi], track.unit)} (${periods[hi]}).${rests}`;
}

/**
 * Play a schedule with Web Audio. onNote(i) fires as each note starts (so the chart can follow);
 * onEnd fires once at the end or on stop(). Returns { stop }.
 */
export function playSchedule(notes, { onNote = () => {}, onEnd = () => {} } = {}) {
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  let ctx = null, ended = false;
  const timers = [];
  try { ctx = AC ? new AC() : null; } catch { ctx = null; }
  const t0 = ctx ? ctx.currentTime + 0.05 : 0;
  const master = ctx ? ctx.createGain() : null;
  if (ctx) { master.gain.value = 0.18; master.connect(ctx.destination); }
  for (const n of notes) {
    if (ctx && n.freq != null) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "triangle"; o.frequency.value = n.freq;
      const s = t0 + n.at / 1000, e = s + n.dur / 1000;
      g.gain.setValueAtTime(0, s); g.gain.linearRampToValueAtTime(1, s + 0.012); g.gain.setValueAtTime(1, Math.max(s + 0.013, e - 0.03)); g.gain.linearRampToValueAtTime(0, e);
      o.connect(g); g.connect(master); o.start(s); o.stop(e + 0.01);
    }
    timers.push(setTimeout(() => onNote(n.i), n.at + 50));
  }
  const last = notes.at(-1);
  const finish = () => { if (ended) return; ended = true; timers.forEach(clearTimeout); try { ctx?.close(); } catch { /* already closed */ } onEnd(); };
  timers.push(setTimeout(finish, (last ? last.at + last.dur : 0) + 150));
  return { stop: finish };
}

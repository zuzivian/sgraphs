// Compare two moments: the reader pins the period shown as moment A, then moves the timeline to
// any other period (B). The chart keeps A's state as an outline under B, and a one-line readout
// gives the computed change from A to B for the marks in focus. Swap glides the chart to A and
// makes the old B the new A. State lives in the URL (?a=<period>) and nowhere else.
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

/** Where period i sits along the slider, 0–1 (by real time when the slider is time-spaced). Pure. */
export function markFraction(i, N, times = null) {
  if (N <= 1) return 0;
  if (times) return (times[i] - times[0]) / (times[N - 1] - times[0] || 1);
  return i / (N - 1);
}

/**
 * Mount the control into `controls` (a chart's control row) and an "A" tick on its slider.
 * opts: { labels, times?, at: initial A index or -1, current(): the period index shown,
 *         onChange(a): redraw with A (-1 = off), swap(to): glide the chart to period `to`,
 *         announce(text) }
 * Returns { get a(), set(i), clear(), destroy() }.
 */
export function mountCompare(controls, opts) {
  const { labels, times = null } = opts, N = labels.length;
  let a = Number.isInteger(opts.at) && opts.at >= 0 && opts.at < N ? opts.at : -1;
  const box = document.createElement("span");
  box.className = "cmp-ctl";
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", "Compare two moments");
  controls.appendChild(box);
  const slider = controls.querySelector(".slider");
  const mark = document.createElement("span");
  mark.className = "cmp-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = "A";
  slider?.appendChild(mark);
  const delta = document.createElement("p");
  delta.className = "cmp-delta";
  delta.hidden = true;
  controls.after(delta);
  let lastDelta = null;

  function render() {
    if (a < 0) {
      box.innerHTML = `<button type="button" class="btn small cmp-set" aria-label="Compare: keep the period shown as moment A, then move the timeline">Compare <span aria-hidden="true">◎</span></button>`;
      box.querySelector(".cmp-set").addEventListener("click", () => set(opts.current()));
    } else {
      box.innerHTML = `<button type="button" class="btn small cmp-a" aria-label="Stop comparing with ${esc(labels[a])}"><span class="cmp-a-dot" aria-hidden="true">A</span> ${esc(labels[a])} <span aria-hidden="true">×</span></button>`
        + `<button type="button" class="btn small cmp-swap" aria-label="Swap: go to ${esc(labels[a])} and compare with the period shown">Swap <span aria-hidden="true">⇄</span></button>`;
      box.querySelector(".cmp-a").addEventListener("click", clear);
      box.querySelector(".cmp-swap").addEventListener("click", () => {
        const b = opts.current(), to = a;
        if (b === to) return;
        a = b; render(); opts.onChange(a); opts.swap(to);
        opts.announce?.(`Now at ${labels[to]}, compared with ${labels[a]}`);
      });
    }
    mark.hidden = a < 0;
    if (a >= 0) mark.style.setProperty("--p", String(markFraction(a, N, times)));
    controls.classList.toggle("comparing", a >= 0);
  }
  function set(i, { focus = true } = {}) {
    a = Math.max(0, Math.min(N - 1, i));
    render(); opts.onChange(a);
    opts.announce?.(`Moment A: ${labels[a]}. Move the timeline to compare.`);
    if (focus) box.querySelector(".cmp-swap")?.focus();
  }
  function clear() {
    a = -1;
    render(); opts.onChange(a);
    opts.announce?.("Comparison off");
    box.querySelector(".cmp-set")?.focus();
  }
  render();
  return {
    get a() { return a; },
    set, clear,
    /** The readout line under the controls (the chart fills it). */
    setDelta(html) { if (html === lastDelta) return; lastDelta = html; delta.hidden = !html; delta.innerHTML = html || ""; },
    destroy() { box.remove(); mark.remove(); delta.remove(); },
  };
}

/** Keep ?a= in the story URL in step with moment A (other params kept). */
export function syncCompareParam(label) {
  const [path, qs = ""] = location.hash.split("?");
  const p = new URLSearchParams(qs);
  if (label == null) p.delete("a"); else p.set("a", label);
  const q = p.toString();
  history.replaceState(null, "", `${path}${q ? `?${q}` : ""}`);
}

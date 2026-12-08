// Horizontal scrollers (phone legends, Poke's quick picks): a soft fade on an edge where more is
// hidden, so a row that runs past the screen reads as "swipe for more", not as clipped. The
// classes come off at each end, and nothing shows when the row fits.
export function scrollCue(el) {
  if (!el || el.__cue) return;
  el.__cue = true;
  const update = () => {
    const max = el.scrollWidth - el.clientWidth;
    el.classList.toggle("cue-r", max > 2 && el.scrollLeft < max - 2);
    el.classList.toggle("cue-l", max > 2 && el.scrollLeft > 2);
  };
  el.addEventListener("scroll", update, { passive: true });
  if (typeof ResizeObserver === "function") new ResizeObserver(update).observe(el);
  if (typeof MutationObserver === "function") new MutationObserver(update).observe(el, { childList: true });
  update();
}

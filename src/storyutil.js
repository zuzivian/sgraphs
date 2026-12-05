// Small helpers shared by the browser charts and the build-time story builders. Kept apart from
// storydata.js (build-time shaping, ~80 KB) so story pages don't download it.

/** 5-year age bands used by the population pyramid; the top band is open-ended. */
export const PYRAMID_BANDS = [...Array.from({ length: 17 }, (_, i) => [i * 5, i * 5 + 4]), [85, Infinity]];

/** Median age from counts per 5-year band, interpolated within the band; null if in the open top band. */
export function medianAge(counts) {
  const n = counts.reduce((a, b) => a + b, 0);
  let acc = 0;
  for (let i = 0; i < counts.length; i++) {
    const [lo, hi] = PYRAMID_BANDS[i];
    if (acc + counts[i] >= n / 2) return hi === Infinity ? null : lo + ((n / 2 - acc) / counts[i]) * 5;
    acc += counts[i];
  }
  return null;
}

/** A month's value as % of the same month in 2019 (removes seasonality); null if either is missing. */
export function recoveryAt(entity, i, periodMonth) {
  const v = entity.values[i], b = entity.base2019?.[periodMonth];
  return v == null || !b ? null : (v / b) * 100;
}

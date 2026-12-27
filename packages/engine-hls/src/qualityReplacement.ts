import type { Fragment } from 'hls.js';

const KEEP_SECONDS = 20;

/**
 * A long reserve filled during a slowdown keeps playing low quality after the network recovers.
 * Once a better segment has arrived with time to spare, find the lower-quality video between a
 * safe cushion and that segment so it can be fetched again.
 */
export function replacementRange(buffered: Iterable<Fragment>, better: Fragment, currentTime: number, seconds: number, rate = 1) {
  const { duration, level, start: limit } = better;
  // Refilling must run at least twice as fast as playback.
  if (!(seconds > 0) || seconds * rate * 2 > duration) return;
  const safe = currentTime + Math.max(KEEP_SECONDS, duration * 3) * rate;
  const stale = [...buffered].filter(f => f.start >= safe && f.start < limit).sort((a, b) => a.start - b.start);
  const first = stale.findIndex(f => f.level < level);
  if (first < 0) return;
  const from = stale[first];
  if (limit - from.start < duration * 1.5) return;
  // Leave a little of the first segment so playback never crosses a cut at its boundary.
  return { startOffset: from.start + Math.min(0.5, from.duration / 4), endOffset: limit };
}

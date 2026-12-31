import type { Fragment } from 'hls.js';

const KEEP_SECONDS = 20;

/**
 * A long reserve filled during a slowdown keeps playing low quality after the network recovers.
 * Once a better segment has arrived with time to spare, find the lower-quality video between a
 * safe cushion and that segment so it can be fetched again.
 */
export function replacementRange(buffered: Iterable<Fragment>, better: Fragment, currentTime: number, seconds: number, rate = 1, bitrate = 0, intermediate = false, confirmed = false) {
  const { duration, level, start: limit } = better;
  // Refilling must run at least twice as fast as playback.
  if (!(rate > 0) || !(seconds > 0) || seconds * rate * 2 > duration) return;
  // Only move the replacement window closer to playback after the top
  // rendition itself arrived at least four times faster than real time.
  const fast = confirmed && !intermediate && rate <= 1 && seconds * 4 <= duration && bitrate > 0;
  const keep = fast ? 12 : rate <= 1 && seconds * 3 <= duration ? 16 : KEEP_SECONDS;
  const safe = currentTime + Math.max(keep, duration * 3) * rate;
  const stale = [...buffered].filter(f => f.start >= safe && f.start < limit).sort((a, b) => a.start - b.start);
  // Only remove the contiguous lower-quality suffix immediately before the upgrade.
  // A gap, discontinuity or equal/better fragment is a hard boundary.
  let from: Fragment | undefined;
  let boundary = limit;
  for (const frag of stale.reverse()) {
    if (frag.level >= level || frag.cc !== better.cc || frag.end > boundary || boundary - frag.end > 0.05) break;
    const span = limit - frag.start;
    if (span > (intermediate ? 12 : fast ? 20 : 16) || span * bitrate > 4 * 1024 * 1024 * 8) break;
    from = frag;
    boundary = frag.start;
  }
  if (!from || limit - from.start < duration * 1.5) return;
  return { startOffset: from.start + Math.min(0.5, from.duration / 4), endOffset: limit };
}

/** Within each replacement window, spend only on successively higher levels. */
export class ReplacementBudget {
  private until = 0;
  private level = -1;
  private bits = 0;

  allow(level: number, seconds: number, bitrate: number, now = performance.now()) {
    if (!(seconds > 0 && bitrate > 0)) return false;
    if (now >= this.until) {
      this.bits = 4 * 1024 * 1024 * 8;
      this.level = -1;
      this.until = now + 20000;
    }
    const cost = seconds * bitrate;
    if (level <= this.level || cost > this.bits) return false;
    this.bits -= cost;
    this.level = level;
    return true;
  }
}

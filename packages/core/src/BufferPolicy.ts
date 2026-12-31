interface SegmentSample {
  duration: number;
  bytes: number;
  elapsedMs: number;
  bitrate: number;
  nextBitrate?: number;
  ahead: number;
  rate: number;
}

/** One instance per VOD load. Samples include connection latency and transfer time. */
export class BufferPolicy {
  private pending?: {
    key: object;
    start: number;
    lastProgress: number;
    loaded: number;
    sample: () => { loaded: number; total: number; aborted?: boolean };
  };

  watch(key: object, sample: () => { loaded: number; total: number; aborted?: boolean }, now = performance.now()) {
    this.pending = { key, sample, start: now, lastProgress: now, loaded: 0 };
  }

  finish(key?: object) {
    if (!key || this.pending?.key === key) this.pending = undefined;
  }

  // Called on timeupdate, independent of progress events so a silent socket is visible.
  check(video: HTMLVideoElement, now = performance.now()) {
    const pending = this.pending;
    if (!pending || video.paused || video.seeking || video.currentTime < 0.5 || video.playbackRate <= 0) return;
    const { loaded, total, aborted } = pending.sample();
    if (aborted || (total > 0 && loaded >= total)) {
      this.finish();
      return;
    }
    if (loaded > pending.loaded) {
      pending.lastProgress = now;
      pending.loaded = loaded;
    }
    const elapsed = (now - pending.start) / 1000;
    if (elapsed < 0.5) return;
    const deadline = playbackAhead(video) / video.playbackRate;
    const silent = (now - pending.lastProgress) / 1000;
    const remaining = loaded > 0 && total > loaded ? elapsed * (total - loaded) / loaded : null;
    const stalled = silent >= 0.8 && deadline < Math.min(4, silent * 2);
    if (!stalled && (remaining === null || remaining * this.margin < deadline)) return;
    this.protecting = true;
    this.finish(); // At most one warning per download. The engine owns cancellation.
    return { deadline, remaining, silent, elapsed, target: Math.min(this.ceiling, this.base * 2) };
  }

  private throughput = 0;
  private target = 0;
  private healthy = 0;
  private recent: number[] = [];
  private sinceSuggestion = 0;
  private recovering = false;
  private protecting = false;
  private lastDrop = -Infinity;

  private base: number;
  private readonly margin: number;

  private ceiling = 48;
  private suggestions = 0;

  constructor(bias: 'low' | 'medium' | 'high', private readonly format: 'hls' | 'dash' = 'hls') {
    this.base = { low: 10, medium: 16, high: 36 }[bias];
    this.margin = { low: 1.1, medium: 1.3, high: 1.5 }[bias];
  }

  // A short startup target can leave adaptive VOD exposed to a sustained drop.
  // Grow only after actual playback, without increasing the low or high presets.
  enableAdaptiveReserve(video: HTMLVideoElement) {
    if (this.base !== 16 || video.paused || video.seeking || video.currentTime < 0.5 ||
        (navigator as any).connection?.saveData) return;
    this.base = 32;
  }

  get underPressure() {
    return this.target > this.base || this.protecting;
  }

  observeVideo(video: HTMLVideoElement, sample: Omit<SegmentSample, 'ahead' | 'rate'>) {
    return this.observe({ ...sample, ahead: playbackAhead(video), rate: video.playbackRate }, Date.now());
  }

  observe(sample: SegmentSample, now: number) {
    const { duration, bytes, elapsedMs, bitrate, ahead, rate } = sample;
    if (![duration, bytes, elapsedMs, bitrate, rate].every(v => Number.isFinite(v) && v > 0)
      || !Number.isFinite(ahead) || ahead < 0) return;

    // Bound the estimated forward video bytes. Always allow two segments.
    const connection = typeof navigator === 'undefined' ? undefined : (navigator as any).connection;
    const constrained = (typeof navigator !== 'undefined' && (navigator as any).deviceMemory <= 2) || connection?.saveData || ['slow-2g','2g','3g'].includes(connection?.effectiveType);
    const budget = (constrained ? 12 : 32) * 1024 * 1024;
    const bitsPerSecond = Math.max(bitrate, bytes * 8 / duration);
    this.ceiling = Math.min(48, Math.max(2 * duration, Math.floor(budget * 8 / bitsPerSecond)));
    const measured = bytes * 8000 / elapsedMs;
    // React quickly to a slowdown, but require sustained evidence for recovery.
    this.throughput = this.throughput ? 0.65 * this.throughput + 0.35 * measured : measured;
    const seconds = duration * bitrate / Math.min(measured, this.throughput);
    // The just-downloaded segment may still be waiting for append.
    const deadline = ahead / rate;
    const { base, margin } = this;
    const risk = seconds * margin >= deadline && seconds * rate >= duration * 0.8;
    const pressured = this.protecting || risk || seconds * rate * margin >= duration;
    this.protecting = false;
    this.healthy = pressured ? 0 : this.healthy + 1;
    if (pressured) {
      this.recovering = true;
      this.suggestions = 0;
      this.recent = [];
      this.sinceSuggestion = 0;
    } else if (this.recovering) {
      // Judge the network as it is now. The first healthy transfers can still be slow ones.
      this.recent = [...this.recent.slice(-2), measured];
      this.sinceSuggestion++;
    }
    // Conservative steps after a slowdown, at most one per three healthy transfers. Budget for audio and variable segment sizes.
    const available = this.recovering && this.sinceSuggestion >= 3 && deadline >= Math.max(8, 2 * duration)
      ? Math.min(this.throughput, ...this.recent) / (1.6 * rate) : 0;
    // Don't spend the recovery hint until the next rung fits.
    const recoveryBudget = available >= (sample.nextBitrate ?? 0) ? available : 0;
    if (recoveryBudget) {
      this.sinceSuggestion = 0;
      // DASH gets one hint per pressure episode. HLS may climb one further rung.
      if (++this.suggestions >= (this.format === 'dash' ? 1 : 2)) this.recovering = false;
    }
    if (this.healthy >= 12) this.recovering = false;
    const desired = Math.min(this.ceiling, pressured ? base * 2 : base);
    const changed = desired > this.target || (desired < this.target && (this.healthy >= 3 || this.target > this.ceiling));
    if (changed) this.target = desired;
    const downgrade = risk && now - this.lastDrop >= 4000;
    if (downgrade) this.lastDrop = now;
    return { seconds, deadline, risk, downgrade, recoveryBudget, target: this.target, changed };
  }
}

function playbackAhead(video: HTMLVideoElement) {
  const ranges = video.buffered;
  const time = video.currentTime;
  for (let i = 0; i < ranges.length; i++) {
    if (ranges.start(i) <= time && time < ranges.end(i)) return ranges.end(i) - time;
  }
  return 0;
}

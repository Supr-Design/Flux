import type { PlayerSource } from './types';

/** Per-load recovery. Never derive a backup by copying a signed path or query. */
export class NetworkRecovery {
  private mirrors: string[] = [];
  private resume?: () => void;

  private pendingVideo?: HTMLVideoElement;
  private onReady = () => {
    const video = this.pendingVideo;
    this.cancelPlayback();
    if (video?.paused && !video.ended) void video.play().catch(() => {
      // Autoplay policy may require another user gesture.
    });
  };

  /** Reattaching MediaSource can pause an actively playing element. */
  beforeReattach(video?: HTMLVideoElement | null) {
    if (!video || video.paused || video.ended || this.pendingVideo) return;
    this.pendingVideo = video;
    video.addEventListener('canplay', this.onReady, { once: true });
  }

  cancelPlayback() {
    this.pendingVideo?.removeEventListener('canplay', this.onReady);
    this.pendingVideo = undefined;
  }

  reset(source?: PlayerSource) {
    this.cancelPlayback();
    if (this.resume) window.removeEventListener('online', this.resume);
    this.resume = undefined;
    this.mirrors = [];
    if (!source?.fallbackSrcs || source.drm) return;
    // URL fragments never reach the CDN. Treat aliases of the same
    // request as a single attempt, preserving any signed query exactly.
    const seen = new Set([source.src.split('#')[0]]);
    try {
      seen.add(new URL(source.src, typeof document === 'undefined' ? undefined : document.baseURI).href.split('#')[0]);
    } catch { /* Invalid primary URLs should not prevent a valid fallback. */ }
    for (const src of source.fallbackSrcs) {
      try {
        const url = new URL(src);
        const key = url.href.split('#')[0];
        if (url.protocol !== 'https:' || url.username || url.password || seen.has(key)) continue;
        seen.add(key);
        this.mirrors.push(url.href);
      } catch { /* Ignore invalid backup URLs. */ }
    }
  }

  recover(status: number | undefined, retry: (mirror?: string) => void) {
    if (status && status < 500 && ![404, 408, 410, 429].includes(status)) return false;
    if (typeof window !== 'undefined' && navigator.onLine === false) {
      if (!this.resume) {
        this.resume = () => {
          this.resume = undefined;
          retry();
        };
        window.addEventListener('online', this.resume, { once: true });
      }
      return true;
    }
    const next = this.mirrors.shift();
    if (!next) return false;
    retry(next);
    return true;
  }
}

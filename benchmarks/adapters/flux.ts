import { createPlayer } from '@flux/player';
import { BenchmarkAdapter, BenchmarkSource } from './types';

const warmSourceOrigin = (src: string): (() => void) => {
  const url = new URL(src, window.location.href);
  const origin = url.origin;
  const links: HTMLLinkElement[] = [];

  const append = (rel: string, href: string) => {
    const link = document.createElement('link');
    link.rel = rel;
    link.href = href;
    if (rel === 'preconnect') {
      link.crossOrigin = 'anonymous';
    }
    document.head.appendChild(link);
    links.push(link);
  };

  append('preconnect', origin);
  append('dns-prefetch', origin);

  return () => {
    for (const link of links) {
      if (link.parentNode) {
        link.parentNode.removeChild(link);
      }
    }
  };
};

export class FluxBenchmarkAdapter implements BenchmarkAdapter {
  name = 'flux';
  private instance: any;
  private host: HTMLElement | null = null;

  async setup(container: HTMLElement, source: BenchmarkSource): Promise<void> {
    this.host = container;
    const removeWarmup = warmSourceOrigin(source.src);

    // Pre-import the engine module and pre-warm the underlying library (hls.js / dashjs)
    // *before* createPlayer() runs so those dynamic imports are off the critical startup path.
    const sourceType = source.typeHint ?? 'auto';
    if (sourceType === 'hls' || (sourceType === 'auto' && source.src.includes('.m3u8'))) {
      try {
        const mod = await import('@flux/engine-hls');
        await new mod.HlsEngine().preload();
      } catch { /* silent — engine will lazy-load on demand */ }
    } else if (sourceType === 'dash' || (sourceType === 'auto' && source.src.includes('.mpd'))) {
      try {
        const mod = await import('@flux/engine-dash');
        await new mod.DashEngine().preload();
      } catch { /* silent */ }
    }

    this.instance = createPlayer(container, {
      ui: { headless: true },
      devtools: false,
      performance: {
        startupMode: 'fast-first-frame',
        startupStrategy: 'aggressive',
        startupBufferSeconds: 0.5,
        manifestFastPath: true
      },
      abr: {
        startupProfile: 'fast',
        upgradeAggression: 'medium',
        rebufferSafetyBias: 'high'
      }
    } as any);
    // Await the load explicitly so play() can be called immediately after setup().
    await this.instance.load({
      src: source.src,
      type: source.typeHint ?? 'auto',
      autoplay: false,
      muted: true
    });
    removeWarmup();
  }

  async play(): Promise<void> {
    await this.instance?.play?.();
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.host?.querySelector('video') ?? null;
  }

  getDiagnostics(): Record<string, unknown> {
    return {
      state: this.instance?.getState?.() ?? null
    };
  }

  getStartupMetrics(): Record<string, unknown> | null {
    return this.instance?.getStartupMetrics?.() ?? null;
  }

  getSessionTrace(): Array<Record<string, unknown>> {
    return this.instance?.getSessionTrace?.() ?? [];
  }

  async destroy(): Promise<void> {
    await this.instance?.destroy?.();
    this.instance = null;
    this.host = null;
  }
}

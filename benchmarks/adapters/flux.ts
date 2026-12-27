import { createPlayer } from '@flux/player';
import { BenchmarkAdapter, BenchmarkSource } from './types';

export class FluxBenchmarkAdapter implements BenchmarkAdapter {
  name = 'flux';
  constructor(private studioDiagnostic = false) {}
  private instance: any;
  private host: HTMLElement | null = null;

  async setup(container: HTMLElement, source: BenchmarkSource): Promise<void> {
    this.host = container;
    this.instance = createPlayer(container, {
      ui: { headless: true },
      devtools: false,
      ...(this.studioDiagnostic ? {
        performance: {
          startupMode: 'fast-first-frame',
          startupStrategy: 'aggressive',
          manifestFastPath: true,
          firstSegmentPrefetch: true
        },
        abr: {
          startupProfile: 'fast',
          upgradeAggression: 'medium',
          rebufferSafetyBias: 'high'
        }
      } : {})
    } as any);
    // Await the load explicitly so play() can be called immediately after setup().
    await this.instance.load({
      src: source.src,
      type: source.typeHint ?? 'auto',
      autoplay: false,
      muted: true
    });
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

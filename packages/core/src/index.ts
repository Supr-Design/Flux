export { matchesContentRange } from './contentRange';
import { BufferPolicy } from './BufferPolicy';
export type { BufferPolicy };
export * from './types';
export * from './PlayerState';
export * from './EventBus';
export * from './EngineRegistry';
export * from './SourceDetector';

import { 
  PlayerSource, 
  PlayerStateSnapshot, 
  PlayerStatsSnapshot,
  IEngine,
  PerformanceConfig,
  AbrConfig,
  StartupReadinessSnapshot
} from './types';
import { playPreroll } from './Preroll';
import { PlayerState } from './PlayerState';
import { EventBus } from './EventBus';
import { EngineRegistry } from './EngineRegistry';
import { detectSourceType } from './SourceDetector';

// Extending types here for public api return
export interface PlayerPublicCore {
  load(source: PlayerSource): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  destroy(): Promise<void>;
  previewSeek?(time: number): void;
  seek(time: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setPlaybackRate(rate: number): void;
  setQuality(level: string | number | "auto"): void;
  setSubtitle(trackId: string | null): void;
  setAudioTrack(trackId: string): void;
  getState(): PlayerStateSnapshot;
  getStats(): PlayerStatsSnapshot;
  on(event: string, cb: (...args: any[]) => void): () => void;
  setPerformance(config?: PerformanceConfig): void;
  setAbr(config?: AbrConfig): void;
  getStartupReadiness(): StartupReadinessSnapshot | null;
  
  // Expose underlying classes for extension
  bus: EventBus;
  state: PlayerState;
  registry: EngineRegistry;
  
  // Used by player implementation
  attachVideo(video: HTMLVideoElement): void;
}

export class CorePlayerController implements PlayerPublicCore {
  public bus: EventBus;
  public state: PlayerState;
  public registry: EngineRegistry;
  
  private currentEngine: IEngine | null = null;
  private currentVideoElement: HTMLVideoElement | null = null;
  private cleans: Array<() => void> = [];
  private generation = 0;
  private adSource?: string;
  private pendingMidrolls: { at: number; src: string }[] = [];
  private adController?: AbortController;
  private adPlayback?: Promise<void>;

  private cancelAd(): void {
    this.adController?.abort();
    this.adPlayback = undefined;
    this.adController = undefined;
  }

  private pendingSeekTime: number | null = null;
  private performance: Required<PerformanceConfig> = {
    startupMode: 'balanced',
    startupStrategy: 'balanced',
    startupBufferSeconds: 1.2,
    seekPrefetch: false,
    firstSegmentPrefetch: true,
    manifestFastPath: false
  };
  private abr: Required<AbrConfig> = {
    startupProfile: 'balanced',
    upgradeAggression: 'medium',
    rebufferSafetyBias: 'medium'
  };

  constructor() {
    this.bus = new EventBus();
    this.state = new PlayerState(this.bus);
    this.registry = new EngineRegistry();
  }

  attachVideo(video: HTMLVideoElement) {
    this.currentVideoElement = video;
    if (this.currentEngine) {
      this.currentEngine.attach(video);
    }
  }

  setPerformance(config?: PerformanceConfig): void {
    this.performance = {
      startupMode: config?.startupMode ?? 'balanced',
      startupStrategy: config?.startupStrategy ?? 'balanced',
      startupBufferSeconds: config?.startupBufferSeconds ?? 1.2,
      seekPrefetch: config?.seekPrefetch ?? false,
      firstSegmentPrefetch: config?.firstSegmentPrefetch ?? true,
      manifestFastPath: config?.manifestFastPath ?? false
    };
    this.bus.emit('performance:updated', this.performance);
  }

  setAbr(config?: AbrConfig): void {
    this.abr = {
      startupProfile: config?.startupProfile ?? 'balanced',
      upgradeAggression: config?.upgradeAggression ?? 'medium',
      rebufferSafetyBias: config?.rebufferSafetyBias ?? 'medium'
    };
    this.bus.emit('abr:updated', this.abr);
  }

  getStartupReadiness(): StartupReadinessSnapshot | null {
    return this.currentEngine?.getStartupReadiness?.() ?? null;
  }

  async load(source: PlayerSource): Promise<void> {
    const generation = ++this.generation;
    this.cancelAd();
    this.adSource = source.preroll?.src;
    this.pendingMidrolls = (source.midrolls || []).filter(ad => Number.isFinite(ad.at) && ad.at > 0 && ad.src).sort((a, b) => a.at - b.at);
    this.bus.emit('startup:mode', { mode: this.performance.startupMode, startupBufferSeconds: this.performance.startupBufferSeconds });
    const detectedType = detectSourceType(source.src, source.mimeType);
    const requestedType = source.type && source.type !== 'auto' ? source.type : detectedType;
    this.state.update({
      currentTime: 0,
      duration: NaN,
      readyState: 0,
      error: null,
      paused: true,
      ended: false,
      buffering: false,
      selectedQuality: 'auto',
      availableQualities: [],
      selectedSubtitle: null,
      availableSubtitles: [],
      selectedAudioTrack: 'default',
      availableAudioTracks: [],
      isLive: false,
      isDvr: false,
      status: 'loading',
      source: {
        src: source.src,
        adBreakTimes: [...(this.adSource ? [0] : []), ...this.pendingMidrolls.map(ad => ad.at)],
        requestedType,
        detectedType,
        mimeType: source.mimeType || null,
        title: source.title || null,
        poster: source.poster || null,
        thumbnailVtt: source.thumbnailVtt || null
      }
    });
    const eventSource = { ...source };
    delete eventSource.drm;
    delete eventSource.fallbackSrcs;
    this.bus.emit('source_loading', eventSource);

    const type = requestedType;
    const engine = this.registry.findEngineForSource(type, source.src);

    if (!engine || (source.drm && engine.id !== 'dash')) {
      const error = { code: 'NO_ENGINE', message: source.drm ? 'Configured DRM requires DASH playback' : 'No engine found for source', engine: 'core', recoverable: false };
      this.state.update({ error, status: 'error' });
      this.bus.emit('error', error);
      throw new Error(error.message);
    }

    // Unload prev completely regardless of type
    if (this.currentEngine) {
      await this.currentEngine.destroy();
      if (generation !== this.generation) return;
      this.unbindEngine();
    }

    this.currentEngine = engine;
    (this.currentEngine as any).setRuntimeConfig?.({
      performance: this.performance,
      bufferPolicy: new BufferPolicy(this.abr.rebufferSafetyBias, engine.id === 'dash' ? 'dash' : 'hls'),
      abr: this.abr
    });
    this.pendingSeekTime = null;
    if (this.currentVideoElement) {
      if (source.muted !== undefined) this.currentVideoElement.muted = source.muted;
      this.currentEngine.attach(this.currentVideoElement);
    }
    
    this.bindEngine(this.currentEngine);
    this.state.update({ engineType: engine.id });

    try {
      await this.currentEngine.load(source);
      if (generation !== this.generation) return;
      this.bus.emit('source_loaded', eventSource);
      const state = this.getState();
      this.state.update({ status: state.paused ? 'paused' : 'playing' });
      if (source.autoplay) {
        this.play().catch(e => console.warn('Autoplay failed', e));
      }
    } catch (err: any) {
      if (generation !== this.generation) return;
      const errorStr = err?.message || 'Unknown loading error';
      const error = { code: 'LOAD_ERROR', message: errorStr, engine: engine.id, recoverable: false };
      this.state.update({ error, status: 'error', buffering: false });
      this.bus.emit('error', error);
      throw err;
    }
  }

  private bindEngine(engine: IEngine) {
    this.cleans.forEach(clean => clean());
    this.cleans = [
      engine.on('play', () => {
        this.state.update({ paused: false, ended: false, status: 'playing' });
        this.bus.emit('play');
      }),
      engine.on('playing', () => {
        this.state.update({ paused: false, readyState: 4, buffering: false, ended: false, status: 'playing' });
        this.bus.emit('playing');
      }),
      engine.on('pause', () => {
        const state = this.getState();
        this.state.update({ paused: true, status: state.ended ? 'ended' : 'paused' });
        this.bus.emit('pause');
      }),
      engine.on('ended', () => {
        this.state.update({ paused: true, ended: true, buffering: false, status: 'ended' });
        this.bus.emit('ended');
      }),
      engine.on('seeked', ({ currentTime }) => {
        this.state.update({ currentTime, buffering: false, status: this.getState().paused ? 'paused' : 'playing' });
        if (this.pendingSeekTime !== null) {
          this.bus.emit('seek_complete', currentTime);
          this.pendingSeekTime = null;
        }
      }),
      engine.on('timeupdate', ({ currentTime }) => {
        this.state.update({ currentTime });
        const next = this.pendingMidrolls[0];
        if (next && currentTime >= next.at && !this.currentVideoElement?.paused && !this.adPlayback) {
          this.pendingMidrolls.shift();
          this.adSource = next.src;
          engine.pause();
          void this.play().catch(error => this.bus.emit('error', { code: 'AD_RESUME_FAILED', message: String(error), engine: engine.id }));
        }
      }),
      engine.on('durationchange', ({ duration, isLive = duration === Infinity }) => {
        this.state.update({ duration, isLive, isDvr: isLive && !!this.currentVideoElement?.seekable.length });
      }),
      engine.on('volumechange', ({ volume, muted }) => this.state.update({ volume, muted })),
      engine.on('ratechange', ({ playbackRate }) => this.state.update({ playbackRate })),
      engine.on('progress', ({ buffered }) => this.state.update({ buffered })),
      engine.on('qualitychange', ({ level }) => this.state.update({ selectedQuality: level })),
      engine.on('trackschange', ({ qualities, subtitles, audioTracks }) => {
        this.state.update({
          availableQualities: qualities,
          availableSubtitles: subtitles,
          availableAudioTracks: audioTracks
        });
      }),
      engine.on('telemetry', (payload) => {
        this.bus.emit('telemetry', {
          engine: engine.id,
          ...(payload || {})
        });
      }),
      engine.on('error', ({ error }) => {
        if (error?.recoverable) {
          this.state.update({ error: null });
          this.bus.emit('error', error);
          return;
        }
        this.state.update({ error, status: 'error', buffering: false });
        this.bus.emit('error', error);
      }),
      engine.on('ready', () => {
        this.state.update({ readyState: 4, buffering: false, status: this.getState().paused ? 'ready' : 'playing' });
        this.bus.emit('ready');
      }),
      engine.on('waiting', () => {
        this.state.update({ readyState: 2, buffering: true, status: 'buffering' });
        this.bus.emit('waiting');
      })
    ];
  }

  private unbindEngine() {
    this.cleans.forEach(clean => clean());
    this.cleans = [];
  }

  async play(): Promise<void> {
    if (!this.currentEngine) throw new Error("No engine loaded");
    this.bus.emit('playback_requested');
    if (this.adPlayback) return this.adPlayback;
    if (this.adSource && this.currentVideoElement) {
      const src = this.adSource;
      this.adSource = undefined;
      this.bus.emit('ad:started');
      const controller = new AbortController();
      this.adController = controller;
      this.adPlayback = playPreroll(this.currentVideoElement, src, controller.signal).then(async result => {
        if (controller.signal.aborted) return;
        this.bus.emit('ad:' + result);
        await this.playContent();
      }).finally(() => {
        if (this.adController === controller) this.cancelAd();
      });
      return this.adPlayback;
    }
    return this.playContent();
  }

  private async playContent(): Promise<void> {
    const generation = this.generation;
    await this.currentEngine?.play();
    if (generation !== this.generation) return;
    this.state.update({ paused: false, ended: false, status: 'playing' });
    this.bus.emit('playback_started');
  }

  pause(): void {
    this.cancelAd();
    this.currentEngine?.pause();
    const state = this.getState();
    this.state.update({ paused: true, status: state.ended ? 'ended' : 'paused' });
  }

  async destroy(): Promise<void> {
    ++this.generation;
    this.cancelAd();
    this.unbindEngine();
    if (this.currentEngine) {
      await this.currentEngine.destroy();
      this.currentEngine = null;
    }
    this.bus.clear();
  }

  previewSeek(time: number) { if (this.performance.seekPrefetch) this.currentEngine?.previewSeek?.(time); }

  seek(time: number): void {
    this.pendingSeekTime = time;
    this.bus.emit('seek_start', time);
    this.currentEngine?.seek(time);
  }

  setVolume(volume: number): void {
    this.currentEngine?.setVolume(volume);
  }

  setMuted(muted: boolean): void {
    this.currentEngine?.setMuted(muted);
  }

  setPlaybackRate(rate: number): void {
    this.currentEngine?.setPlaybackRate(rate);
  }

  setQuality(level: string | number | "auto"): void {
    this.currentEngine?.setQuality(level);
    this.state.update({ selectedQuality: level });
  }

  setSubtitle(trackId: string | null): void {
    this.currentEngine?.setSubtitle(trackId);
    this.state.update({ selectedSubtitle: trackId });
  }

  setAudioTrack(trackId: string): void {
    this.currentEngine?.setAudioTrack(trackId);
    this.state.update({ selectedAudioTrack: trackId });
  }

  getState(): PlayerStateSnapshot {
    return this.state.snapshot;
  }

  getStats(): PlayerStatsSnapshot {
    return this.state.snapshot;
  }

  on(event: string, cb: (...args: any[]) => void): () => void {
    return this.bus.on(event, cb);
  }
}

export { NetworkRecovery } from './networkRecovery';

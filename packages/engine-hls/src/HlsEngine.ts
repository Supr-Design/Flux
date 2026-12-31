import { NetworkRecovery } from '@flux/core';
import type { Fragment } from 'hls.js';
import { replacementRange, ReplacementBudget } from './qualityReplacement';
import { earlyInit } from './earlyInit';
import { manifestLoader, type MasterRequest } from './manifestLoader';
import { firstSegmentLoader } from './firstSegment';
import type { BufferPolicy, EarlyHlsRange, IEngine, PlayerSource, EngineEvents } from '@flux/core';

/**
 * Module-level bandwidth estimate cache.
 * Persists across HlsEngine instances so subsequent loads (warm runs) skip
 * the ABR cold-start probe and begin at a realistic bitrate immediately.
 */
let cachedBandwidthEstimate: number | null = null;

export class HlsEngine implements IEngine {
  constructor(private masterFor?: (source: PlayerSource) => MasterRequest | undefined) {}

  public readonly id = 'hls';
  public readonly isNative = false;
  
  private video: HTMLVideoElement | null = null;
  private hint?: (level: number, time: number) => void;
  previewSeek(time: number) {
    const video = this.video;
    const network = (navigator as any).connection;
    if (!video || !this.hint || !this.hls || video.seeking || document.hidden || network?.saveData ||
        ['slow-2g', '2g', '3g'].includes(network?.effectiveType) || this.bufferPolicy?.underPressure ||
        !(time >= 0 && time < video.duration) || (this.getBufferedAheadSeconds() ?? 0) < 10 * video.playbackRate) return;
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) <= time && time < video.buffered.end(i)) return;
    }
    this.hint(this.hls.currentLevel, time);
  }

  private hls: any | null = null;
  private HlsCtor: any | null = null;
  private chunkMetadata?: typeof import('hls.js').ChunkMetadata;
  private loadVersion = 0;
  private cancelPendingLoad?: () => void;
  private recovery = new NetworkRecovery();
  private lastSource: PlayerSource | null = null;
  private networkRetryCount = 0;
  private mediaRetryCount = 0;
  private readonly maxNetworkRetries = 3;
  private readonly maxMediaRetries = 2;
  private startupAutoLevelReleaseTimer: number | null = null;
  private startupAutoLevelCapAppliedAt: number | null = null;
  private startupAutoLevelCap = -1;
  private appendQueueDepth = 0;
  private appendWaitStartedAt: number | null = null;
  private appendBackpressureCount = 0;
  private runtimeConfig = {
    performance: {
      startupMode: 'balanced' as 'balanced' | 'fast-first-frame',
      startupBufferSeconds: 1.2,
      firstSegmentPrefetch: true,
      manifestFastPath: false
    },
    abr: {
      startupProfile: 'balanced' as 'fast' | 'balanced' | 'quality',
      upgradeAggression: 'medium' as 'low' | 'medium' | 'high',
      rebufferSafetyBias: 'medium' as 'low' | 'medium' | 'high'
    }
  };
  private lastRebufferDowngradeAt = 0;
  private listeners: Map<string, Array<(payload: any) => void>> = new Map();
  private domListeners: Array<{event: string, handler: EventListener}> = [];

  private bufferPolicy?: BufferPolicy;

  setRuntimeConfig(config: {
    bufferPolicy?: BufferPolicy;
    performance?: { startupMode?: 'balanced' | 'fast-first-frame'; startupBufferSeconds?: number; manifestFastPath?: boolean; firstSegmentPrefetch?: boolean };
    abr?: { startupProfile?: 'fast' | 'balanced' | 'quality'; upgradeAggression?: 'low' | 'medium' | 'high'; rebufferSafetyBias?: 'low' | 'medium' | 'high' };
  }): void {
    this.bufferPolicy = config.bufferPolicy;
    this.runtimeConfig = {
      performance: {
        startupMode: config.performance?.startupMode ?? this.runtimeConfig.performance.startupMode,
        startupBufferSeconds: config.performance?.startupBufferSeconds ?? this.runtimeConfig.performance.startupBufferSeconds,
        firstSegmentPrefetch: config.performance?.firstSegmentPrefetch ?? true,
        manifestFastPath: config.performance?.manifestFastPath ?? this.runtimeConfig.performance.manifestFastPath
      },
      abr: {
        startupProfile: config.abr?.startupProfile ?? this.runtimeConfig.abr.startupProfile,
        upgradeAggression: config.abr?.upgradeAggression ?? this.runtimeConfig.abr.upgradeAggression,
        rebufferSafetyBias: config.abr?.rebufferSafetyBias ?? this.runtimeConfig.abr.rebufferSafetyBias
      }
    };
  }

  canPlayType(type: string): boolean {
    return type === 'hls' && typeof window !== 'undefined' && 'MediaSource' in window;
  }

  canPlaySource(source: string): boolean {
    return source.toLowerCase().includes('.m3u8') && typeof window !== 'undefined' && 'MediaSource' in window;
  }

  /** Pre-warm: import hls.js before load() is called so the library is JIT-compiled and ready. */
  async preload(library?: typeof import('hls.js')): Promise<void> {
    if (library) {
      this.HlsCtor = library.default;
      this.chunkMetadata = library.ChunkMetadata;
    }
    await this.ensureCtor();
  }

  private async ensureCtor() {
    if (!this.HlsCtor) {
      const mod = await import('hls.js');
      this.HlsCtor = mod.default;
      this.chunkMetadata = mod.ChunkMetadata;
    }
    return this.HlsCtor;
  }

  attach(video: HTMLVideoElement): void {
    this.video = video;
    this.bindDomEvents();
    if (this.hls) {
      this.hls.attachMedia(video);
    }
  }

  getStartupReadiness() {
    const mediaSource = this.getMediaSource();
    const sourceBuffers = this.getSourceBuffers();
    const updating = sourceBuffers.length > 0
      ? sourceBuffers.some((buffer) => Boolean((buffer as SourceBuffer).updating))
      : null;

    return {
      mediaSourceReadyState: mediaSource?.readyState ?? null,
      sourceBuffersUpdating: updating,
      bufferAheadSeconds: this.getBufferedAheadSeconds(),
      videoReadyState: this.video?.readyState ?? null,
      appendQueueDepth: this.appendQueueDepth,
      appendWaitActive: this.appendWaitStartedAt !== null,
      appendBackpressureCount: this.appendBackpressureCount,
      // Backward-compatible aliases for legacy consumers.
      appendQueueBlocked: this.appendWaitStartedAt !== null,
      appendCollisions: this.appendBackpressureCount
    };
  }

  private bindDomEvents() {
    if (!this.video) return;
    this.unbindDomEvents();

    const forward = (domEvent: string, engineEvent: keyof EngineEvents, extract: (e: Event) => any = () => undefined) => {
      const handler = (e: Event) => {
        const payload = extract(e);
        if (domEvent === 'seeked' || domEvent === 'ended') this.bufferPolicy?.finish();
        if (domEvent === 'timeupdate' && this.video && this.hls) {
          const risk = this.bufferPolicy?.check(this.video);
          if (risk) {
            this.hls.config.maxBufferLength = risk.target;
            this.hls.config.maxMaxBufferLength = risk.target;
            this.emit('telemetry', { name: 'inflight_risk', at: Date.now(), data: risk });
            this.rebufferAwareDowngrade();
          }
        }
        if (domEvent === 'waiting') {
          this.rebufferAwareDowngrade();
        }
        this.emit(engineEvent, payload);
      };
      this.video!.addEventListener(domEvent, handler);
      this.domListeners.push({ event: domEvent, handler });
    };

    forward('play', 'play');
    forward('pause', 'pause');
    forward('playing', 'playing');
    forward('ended', 'ended');
    forward('waiting', 'waiting');
    forward('seeked', 'seeked', () => ({ currentTime: this.video!.currentTime }));
    forward('canplay', 'ready');
    
    forward('timeupdate', 'timeupdate', () => ({ currentTime: this.video!.currentTime }));
    // hls.js gives live streams a finite, growing duration. Only the playlist says whether it is live.
    forward('durationchange', 'durationchange', () => ({
      duration: this.video!.duration, isLive: this.hls?.latestLevelDetails?.live
    }));
    forward('volumechange', 'volumechange', () => ({ volume: this.video!.volume, muted: this.video!.muted }));
    forward('ratechange', 'ratechange', () => ({ playbackRate: this.video!.playbackRate }));
    
    forward('progress', 'progress', () => {
      const buffered = [];
      const tr = this.video!.buffered;
      for (let i = 0; i < tr.length; i++) {
        buffered.push({ start: tr.start(i), end: tr.end(i) });
      }
      return { buffered };
    });
  }

  private unbindDomEvents() {
    if (!this.video) return;
    this.domListeners.forEach(({ event, handler }) => {
      this.video!.removeEventListener(event, handler);
    });
    this.domListeners = [];
  }

  async load(source: PlayerSource): Promise<void> {
    if (!this.video) throw new Error("Video element not attached");
    this.video.poster = source.poster || '';
    const version = ++this.loadVersion;
    this.recovery.reset(source);
    this.lastSource = source;
    this.lastRebufferDowngradeAt = 0;
    this.bufferPolicy?.finish();
    this.networkRetryCount = 0;
    this.mediaRetryCount = 0;

    const HlsCtor = await this.ensureCtor();
    if (version !== this.loadVersion) return;
    if (!HlsCtor?.isSupported?.()) {
      throw new Error('HLS is not supported in this runtime');
    }
    
    if (this.hls) {
      this.hls.destroy();
    }
    
    return new Promise((resolve, reject) => {
      this.cancelPendingLoad = () => reject(new DOMException('Load superseded', 'AbortError'));
      this.clearStartupUpswitchDelay();
      this.resetAppendQueueState();
      let firstFragRequested = false;
      const bufferedVideo = new Map<number, Fragment>();
      const replacements = new ReplacementBudget();
      const arrival = new WeakMap<Fragment, number>();
      let firstFragReceived = false;
      let firstFragBuffered = false;
      const startupProfile = this.runtimeConfig.abr.startupProfile;
      const upgradeAggression = this.runtimeConfig.abr.upgradeAggression;
      const rebufferSafetyBias = this.runtimeConfig.abr.rebufferSafetyBias;
      const startupMode = this.runtimeConfig.performance.startupMode;
      const manifestFastPath = this.runtimeConfig.performance.manifestFastPath || startupMode === 'fast-first-frame';

      const safety = rebufferSafetyBias === 'high'
        ? { abrBandWidthFactor: 0.7, abrBandWidthUpFactor: 0.5 }
        : rebufferSafetyBias === 'low'
          ? { abrBandWidthFactor: 0.92, abrBandWidthUpFactor: 0.88 }
          : { abrBandWidthFactor: 0.82, abrBandWidthUpFactor: 0.79 };

      const ewma = upgradeAggression === 'high'
        ? { abrEwmaFastLive: 2, abrEwmaSlowLive: 6, abrEwmaFastVoD: 2, abrEwmaSlowVoD: 8 }
        : upgradeAggression === 'low'
          ? { abrEwmaFastLive: 5, abrEwmaSlowLive: 12, abrEwmaFastVoD: 5, abrEwmaSlowVoD: 14 }
          : { abrEwmaFastLive: 3, abrEwmaSlowLive: 9, abrEwmaFastVoD: 3, abrEwmaSlowVoD: 10 };

      const startLevel = startupProfile === 'fast' || startupMode === 'fast-first-frame'
        ? 0
        : startupProfile === 'quality'
          ? -1
          : 1;
      this.startupAutoLevelCap = startLevel >= 0 ? startLevel : 0;

      const policy = this.bufferPolicy;
      const connection = (navigator as any).connection;
      const parallel = !['slow-2g', '2g', '3g'].includes(connection?.effectiveType)
        && !(connection?.downlink > 0 && connection.downlink < 1.5);
      const init = earlyInit(this.chunkMetadata);
      const ranges = new Map<string, EarlyHlsRange>();
      const preload = this.runtimeConfig.performance.firstSegmentPrefetch && !source.drm && !connection?.saveData
        ? firstSegmentLoader(HlsCtor.DefaultConfig.loader, (level, track) => track === 'audio'
          ? this.hls?.audioTracks[this.hls.audioTrack]?.details
          : this.hls?.levels[level]?.details,
          (ctx, bytes) => {
            if (version !== this.loadVersion || !this.hls) return;
            // Small, clear fMP4 needs demuxing only. Avoid worker setup on bounded ladders.
            if (ctx.frag.type === 'main' && this.hls.levels.length &&
                this.hls.levels.every((l: any) => l.height > 0 && l.height <= 720 && l.bitrate <= 3000000)) {
              this.hls.config.enableWorker = false;
            }
            if (bytes) init.receive(this.hls, ctx, bytes);
          }, parallel, ranges)
        : undefined;
      this.hint = preload?.preview;
      const master = this.masterFor?.(source);
      this.hls = new HlsCtor({
        ...(master ? { pLoader: manifestLoader(HlsCtor.DefaultConfig.loader, source.src, master, ranges) } : {}),
        ...(preload ? { fLoader: preload.FirstLoader } : {}),
        enableWorker: true,
        capLevelOnFPSDrop: true,
        backBufferLength: (navigator as any).deviceMemory <= 2 ? 12 : 30,
        lowLatencyMode: startupMode === 'fast-first-frame',
        startLevel,
        maxBufferLength: manifestFastPath ? 8 : 16,
        maxMaxBufferLength: manifestFastPath ? 12 : 30,
        renderTextTracksNatively: true,
        // Without this, playlists that arrive before the MediaSource opens leave the
        // first segment waiting for the next 100 ms scheduler tick.
        startFragPrefetch: true,
        // Startup stability: avoid progressive partial appends that can overlap with
        // SourceBuffer updates and trigger InvalidStateError.
        progressive: false,
        appendErrorMaxRetry: manifestFastPath ? 8 : 3,
        // Warm-start ABR: seed the EWMA estimator with the last known bandwidth so the
        // player doesn't probe from scratch and can pick a good quality immediately.
        ...(cachedBandwidthEstimate !== null ? { abrEwmaDefaultEstimate: cachedBandwidthEstimate } : {}),
        ...safety,
        ...ewma
      });

      // Optimization: call loadSource() BEFORE attachMedia() so the manifest HTTP request
      // starts immediately. hls.js queues the source and begins fetching as soon as
      // attachMedia() fires MEDIA_ATTACHED; the network round-trip runs in parallel with
      // the MediaSource/video-element initialization instead of serially after it.
      this.emit('telemetry', { name: 'manifest_request_started', at: Date.now() });
      this.emit('telemetry', { name: 'manifest_parse_started', at: Date.now() });
      if (preload) {
        this.hls.on(HlsCtor.Events.DESTROYING, preload.clear);
        this.hls.on(HlsCtor.Events.BUFFER_CODECS, init.stop);
        this.hls.on(HlsCtor.Events.DESTROYING, init.stop);
      }
      // Before the first segment is buffered, the interstitials controller in hls.js can misread the
      // buffer position and restart loading from zero. That cancels startup requests already under way.
      const hls = this.hls;
      const startLoad = hls.startLoad;
      let starting = true;
      hls.startLoad = (position = -1, skipSeek?: boolean) => {
        if (starting && firstFragRequested && hls.loadingEnabled && position === 0 && this.video?.currentTime === 0) {
          hls.resumeBuffering();
          return;
        }
        startLoad.call(hls, position, skipSeek);
      };
      hls.on(HlsCtor.Events.MEDIA_DETACHING, () => { starting = false; });
      hls.on(HlsCtor.Events.ERROR, (_: unknown, data: any) => { if (data?.fatal) starting = false; });
      hls.on(HlsCtor.Events.FRAG_BUFFERED, (_: unknown, data: any) => {
        if (data?.frag?.type === 'main') starting = false;
      });

      // The duration may not change when a live event ends, so report that from the playlist.
      let live: boolean | undefined;
      hls.on(HlsCtor.Events.LEVEL_UPDATED, (_: unknown, data: any) => {
        const previous = live;
        live = data?.details?.live;
        if (previous !== undefined && previous !== live && this.video?.readyState && version === this.loadVersion) {
          this.emit('durationchange', { duration: this.video.duration, isLive: live });
        }
      });

      this.hls.loadSource(source.src);
      this.hls.attachMedia(this.video!);
      if (startupMode === 'fast-first-frame' || startupProfile === 'fast') {
        this.hls.autoLevelCapping = this.startupAutoLevelCap;
      }

      this.hls.on(HlsCtor.Events.MANIFEST_LOADED, () => {
        this.emit('telemetry', { name: 'manifest_received', at: Date.now() });
      });

      this.hls.on(HlsCtor.Events.BUFFER_CREATED, (_event: any, data: any) => {
        this.emit('telemetry', {
          name: 'append_queue_created',
          at: Date.now(),
          data: {
            tracks: Object.keys(data?.tracks || {}),
            sourceBuffers: this.getSourceBuffers().length
          }
        });
      });

      this.hls.on(HlsCtor.Events.BUFFER_APPENDING, (_event: any, data: any) => {
        const updating = this.getSourceBuffers().some((buffer) => buffer.updating);
        const colliding = updating || this.appendQueueDepth > 0;
        if (colliding) {
          this.appendBackpressureCount += 1;
          if (this.appendWaitStartedAt === null) {
            this.appendWaitStartedAt = Date.now();
          }
          this.emit('telemetry', {
            name: 'append_queue_backpressure',
            at: Date.now(),
            data: {
              queueDepth: this.appendQueueDepth,
              updating,
              backpressureCount: this.appendBackpressureCount,
              parent: data?.parent,
              type: data?.type
            }
          });
        }
        this.appendQueueDepth += 1;
        this.emit('telemetry', {
          name: 'append_queue_enqueue',
          at: Date.now(),
          data: {
            queueDepth: this.appendQueueDepth,
            updating,
            parent: data?.parent,
            type: data?.type
          }
        });
      });

      this.hls.on(HlsCtor.Events.BUFFER_APPENDED, (_event: any, data: any) => {
        this.appendQueueDepth = Math.max(0, this.appendQueueDepth - 1);
        const payload: Record<string, unknown> = {
          queueDepth: this.appendQueueDepth,
          parent: data?.parent,
          type: data?.type,
          pending: data?.pending
        };
        if (this.appendQueueDepth === 0 && this.appendWaitStartedAt !== null) {
          payload.waitedMs = Date.now() - this.appendWaitStartedAt;
          payload.backpressureCount = this.appendBackpressureCount;
          this.appendWaitStartedAt = null;
          this.emit('telemetry', {
            name: 'append_queue_wait_cleared',
            at: Date.now(),
            data: payload
          });
        } else {
          this.emit('telemetry', {
            name: 'append_queue_appended',
            at: Date.now(),
            data: payload
          });
        }

        this.maybeReleaseStartupQualityCap('append_backpressure_cleared');
      });
      
      // Audio that arrives before the video timeline is known waits for the next 100 ms scheduler
      // tick in hls.js. Run that tick as soon as the main track finishes reporting its start time.
      this.hls.on(HlsCtor.Events.INIT_PTS_FOUND, (_: unknown, data: any) => {
        if (data?.id !== 'main') return;
        queueMicrotask(() => {
          if (version === this.loadVersion) this.hls?.audioStreamController?.tick?.();
        });
      });

      let scheduled = false;
      const scheduleTracks = () => {
        if (scheduled) return;
        scheduled = true;
        setTimeout(() => {
          scheduled = false;
          if (version === this.loadVersion) this.syncTracks();
        }, 16);
      };
      this.hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
        // The balanced profile starts one rung up. Stay in range when the playlist has fewer levels.
        const topLevel = (this.hls?.levels?.length ?? 0) - 1;
        if (topLevel >= 0 && startLevel > topLevel) this.hls.startLevel = topLevel;
        this.emit('telemetry', { name: 'manifest_parse_completed', at: Date.now() });
        // Cache the current bandwidth estimate for the next load (warm-start ABR).
        const estimate = this.hls?.bandwidthEstimate;
        if (typeof estimate === 'number' && estimate > 0) {
          cachedBandwidthEstimate = estimate;
        }
        if (manifestFastPath) {
          // Avoid doing track model mapping work on the critical startup path.
          scheduleTracks();
        } else {
          this.syncTracks();
        }
        this.cancelPendingLoad = undefined;
        resolve();
      });

      this.hls.on(HlsCtor.Events.FRAG_LOADING, (_: unknown, { frag }: any) => {
        if (frag.type === 'main' && frag.sn !== 'initSegment' && this.hls?.levels[frag.level]?.details?.live === false) {
          policy?.watch(frag, () => frag.stats);
        }
        if (firstFragRequested) {
          return;
        }
        firstFragRequested = true;
        this.emit('telemetry', { name: 'first_segment_request_started', at: Date.now() });
      });

      this.hls.on(HlsCtor.Events.FRAG_LOADED, (_: unknown, { frag }: any) => {
        const video = this.video;
        const hls = this.hls;
        policy?.finish(frag);
        const level = hls?.levels[frag.level];
        if (video && !video.seeking && frag.type === 'main' && frag.sn !== 'initSegment'
            && level?.details?.live === false && version === this.loadVersion) {
          if (hls.levels.length > 1) policy?.enableAdaptiveReserve(video);
          const decision = policy?.observeVideo(video, {
            duration: frag.duration, bytes: frag.stats.loaded,
            elapsedMs: frag.stats.loading.end - frag.stats.loading.start,
            bitrate: level.bitrate
          });
          if (decision && !decision.risk) arrival.set(frag, decision.seconds);
          if (decision?.changed) {
            hls.config.maxBufferLength = decision.target;
            hls.config.maxMaxBufferLength = decision.target;
          }
          if (decision?.changed || decision?.risk) {
            this.emit('telemetry', { name: 'buffer_prediction', at: Date.now(), data: decision });
          }
          if (decision?.recoveryBudget && !video.paused && hls.autoLevelEnabled &&
              frag.level < hls.maxAutoLevel && hls.nextAutoLevel === frag.level) {
            const next = hls.levels[frag.level + 1];
            if ((next?.maxBitrate || next?.bitrate) <= decision.recoveryBudget) {
              // Avoid replacing the same buffered video twice on a strong recovery.
              const higher = hls.levels[frag.level + 2];
              // Leave extra headroom for variable segment sizes. A marginal
              // two-level jump can delay replacement of the low-quality reserve.
              const skip = decision.deadline >= Math.max(24, 5 * frag.duration) &&
                frag.level + 2 <= hls.maxAutoLevel && upgradeAggression !== 'low' && !connection?.saveData &&
                (higher?.maxBitrate || higher?.bitrate) * 1.5 <= decision.recoveryBudget;
              const to = frag.level + (skip ? 2 : 1);
              hls.nextAutoLevel = to;
              this.emit('telemetry', { name: 'abr_recovery', at: Date.now(), data: { from: frag.level, to } });
            }
          }
          if (decision?.downgrade && !video.paused && video.currentTime > 0.5 && hls.autoLevelEnabled
              && frag.level > 0 && Date.now() - this.lastRebufferDowngradeAt >= 4000) {
            hls.nextAutoLevel = frag.level - 1;
            this.lastRebufferDowngradeAt = Date.now();
          }
        }
        if (firstFragReceived) {
          return;
        }
        firstFragReceived = true;
        this.emit('telemetry', { name: 'first_segment_received', at: Date.now() });
        this.maybeReleaseStartupQualityCap('strong_throughput_frag_loaded');
      });

      this.hls.on(HlsCtor.Events.FRAG_LOAD_EMERGENCY_ABORTED, (_: unknown, { frag }: any) => {
        policy?.finish(frag);
        this.emit('telemetry', { name: 'inflight_abandoned', at: Date.now() });
      });
      this.hls.on(HlsCtor.Events.FRAG_BUFFERED, (_: unknown, data: any) => {
        const frag: Fragment | undefined = data?.frag;
        const hls = this.hls;
        const video = this.video;
        if (hls && video && policy && !connection?.saveData && !hls.latestLevelDetails?.live && version === this.loadVersion && frag?.type === 'main' && typeof frag.sn === 'number') {
          for (const [sn, old] of bufferedVideo) if (old.end < video.currentTime) bufferedVideo.delete(sn);
          bufferedVideo.set(frag.sn, frag);
          const seconds = arrival.get(frag);
          const canRefill = seconds && !policy.underPressure && hls.autoLevelEnabled &&
            !video.paused && !video.seeking && frag.level > 0;
          const next = canRefill ? hls.nextAutoLevel : -1;
          // A scheduled upshift can refill the gap at the new level directly.
          // Charge the actual requested level so we do not flush it again.
          const target = hls.levels[next];
          const bitrate = target?.maxBitrate || target?.bitrate;
          const range = seconds && next >= frag.level && bitrate > 0 && next <= hls.maxAutoLevel
            ? replacementRange(bufferedVideo.values(), frag, video.currentTime, seconds, video.playbackRate, bitrate,
                next < hls.maxAutoLevel, next === frag.level) : undefined;
          if (range && (this.getBufferedAheadSeconds() ?? 0) >= range.endOffset - video.currentTime - 0.1 &&
              replacements.allow(next, range.endOffset - range.startOffset + 0.5, bitrate)) {
            for (const [sn, old] of bufferedVideo) if (old.end > range.startOffset && old.start < range.endOffset) bufferedVideo.delete(sn);
            const type = hls.audioTracks.some((track: any) => track.url) ? 'video' : null;
            hls.trigger(HlsCtor.Events.BUFFER_FLUSHING, { ...range, type });
            this.emit('telemetry', { name: 'abr_buffer_replaced', at: Date.now(), data: { ...range, level: next } });
          }
        }
        if (firstFragBuffered) {
          return;
        }
        firstFragBuffered = true;
        // Build a longer forward buffer once startup succeeds on safety-first streams.
        if (rebufferSafetyBias === 'high' && this.hls?.latestLevelDetails?.live) {
          this.hls.config.maxBufferLength = 30;
          this.hls.config.maxMaxBufferLength = 60;
        }
        this.emit('telemetry', { name: 'first_append_completed', at: Date.now() });
        this.maybeReleaseStartupQualityCap('first_append_buffered');
      });
      
      this.hls.on(HlsCtor.Events.LEVEL_SWITCHED, (_event: any, data: any) => {
        this.emit('qualitychange', { level: this.hls?.autoLevelEnabled ? 'auto' : data.level });
        scheduleTracks();
      });

      this.hls.on(HlsCtor.Events.SUBTITLE_TRACK_SWITCH, () => this.syncTracks());
      this.hls.on(HlsCtor.Events.AUDIO_TRACK_SWITCHED, scheduleTracks);

      this.hls.on(HlsCtor.Events.ERROR, (_event: any, data: any) => {
        if (String(data?.details || '') === 'bufferAppendError') {
          this.emit('telemetry', {
            name: 'append_queue_error',
            at: Date.now(),
            data: {
              queueDepth: this.appendQueueDepth,
              updating: this.getSourceBuffers().some((buffer) => buffer.updating),
              backpressureCount: this.appendBackpressureCount,
              sourceBufferName: data?.sourceBufferName,
              errorName: data?.error?.name || data?.err?.name || null
            }
          });
        }
        if (data.fatal) {
          const detail = String(data.details || '').toLowerCase();
          const isManifestOrSegment = /^(manifest|level|frag|audioTrack|subtitleTrack)load(error|timeout)$/i.test(detail);

          if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR && isManifestOrSegment &&
              this.recovery.recover(data.response?.code, mirror => {
                if (!this.hls || !this.lastSource || version !== this.loadVersion) return;
                const pos = this.video?.currentTime || -1;
                if (mirror) {
                  this.lastSource = { ...this.lastSource, src: mirror };
                  bufferedVideo.clear();
                  preload?.clear();
                  this.hls.config.startPosition = this.hls.latestLevelDetails?.live ? -1 : pos;
                }
                if (mirror || detail.includes('manifest')) {
                  this.recovery.beforeReattach(this.video);
                  this.hls.loadSource(this.lastSource.src);
                } else this.hls.startLoad(pos);
              })) return;
          if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR && isManifestOrSegment && ![401, 403].includes(data.response?.code) && this.networkRetryCount < this.maxNetworkRetries) {
            this.networkRetryCount += 1;
            if (detail.includes('manifest') && this.lastSource) {
              this.hls!.loadSource(this.lastSource.src);
            } else {
              this.hls!.startLoad(this.video?.currentTime ?? -1);
            }
            this.emit('error', {
              error: {
                code: `HLS_${String(data.type)}_RETRY`,
                message: `Retrying network request (${this.networkRetryCount}/${this.maxNetworkRetries})`,
                engine: this.id,
                recoverable: true,
                originalError: data
              }
            });
            return;
          }

          if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && this.mediaRetryCount < this.maxMediaRetries) {
            this.mediaRetryCount += 1;
            const currentLevel = typeof this.hls!.currentLevel === 'number' ? this.hls!.currentLevel : -1;
            if (currentLevel > 0) {
              this.hls!.nextLevel = currentLevel - 1;
            }
            this.hls!.recoverMediaError();
            this.emit('error', {
              error: {
                code: `HLS_${String(data.type)}_RETRY`,
                message: `Attempting media recovery (${this.mediaRetryCount}/${this.maxMediaRetries})`,
                engine: this.id,
                recoverable: true,
                originalError: data
              }
            });
            return;
          }


          this.hls!.destroy();
          reject(new Error(`HLS Error: ${data.details}`));
          this.emit('error', {
            error: { code: `HLS_${String(data.type)}`, message: data.details, engine: this.id, recoverable: false, originalError: data }
          });
        } else {
          this.emit('error', {
            error: { code: `HLS_${String(data.type)}`, message: data.details, engine: this.id, recoverable: true, originalError: data }
          });
        }
      });
    });
  }

  private syncTracks() {
    if (!this.hls) return;

    const qualities = this.hls.levels.map((level: any, index: number) => ({
      id: index,
      label: level.name || `${level.height}p`,
      bitrate: level.bitrate,
      width: level.width,
      height: level.height,
      selected: (this.hls as any).currentLevel === index
    }));

    const subtitles = this.hls.subtitleTracks.map((track: any, index: number) => ({
      id: String(index),
      label: track.name || track.lang || `Track ${index}`,
      language: track.lang,
      selected: (this.hls as any).subtitleTrack === index
    }));

    const audioTracks = this.hls.audioTracks.map((track: any, index: number) => ({
      id: String(index),
      label: track.name || track.lang || `Audio ${index}`,
      language: track.lang,
      selected: (this.hls as any).audioTrack === index
    }));

    this.emit('trackschange', { qualities, subtitles, audioTracks });
  }

  private rebufferAwareDowngrade() {
    if (!this.hls) {
      return;
    }
    const now = Date.now();
    if (now - this.lastRebufferDowngradeAt < 2000) {
      return;
    }

    // Don't downgrade during startup buffering — the browser fires 'waiting' on play()
    // before any segment data has been appended. Allow ABR to find its footing first.
    if (!this.video || this.video.currentTime < 0.5) {
      return;
    }

    const safetyBias = this.runtimeConfig.abr.rebufferSafetyBias;
    const currentLevel = typeof this.hls.currentLevel === 'number' ? this.hls.currentLevel : -1;
    const canDowngrade = currentLevel > 0 && this.hls.autoLevelEnabled;
    if (!canDowngrade) {
      return;
    }

    const step = safetyBias === 'high' ? 2 : 1;
    const next = Math.max(0, currentLevel - step);
    this.hls.nextAutoLevel = next;
    this.lastRebufferDowngradeAt = now;
    this.emit('telemetry', {
      name: 'abr_rebuffer_downgrade',
      at: now,
      data: { from: currentLevel, to: next, bias: safetyBias }
    });
  }

  async play(): Promise<void> {
    if (!this.video?.currentTime && this.startupAutoLevelCapAppliedAt === null) this.armStartupUpswitchDelay();
    await this.video?.play();
  }

  pause(): void {
    this.recovery.cancelPlayback();
    this.video?.pause();
  }

  async destroy(): Promise<void> {
    this.hint = undefined;
    this.recovery.reset();
    ++this.loadVersion;
    this.bufferPolicy?.finish();
    this.cancelPendingLoad?.();
    this.cancelPendingLoad = undefined;
    this.unbindDomEvents();
    this.clearStartupUpswitchDelay();
    this.resetAppendQueueState();
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
    if (this.video) {
        this.video.src = '';
        this.video.removeAttribute('src');
    }
    this.video = null;
    this.listeners.clear();
  }

  seek(time: number): void {
    this.bufferPolicy?.finish();
    if (this.video) this.video.currentTime = time;
  }

  setVolume(volume: number): void {
    if (this.video) this.video.volume = volume;
  }

  setMuted(muted: boolean): void {
    if (this.video) this.video.muted = muted;
  }

  setPlaybackRate(rate: number): void {
    if (this.video) this.video.playbackRate = rate;
  }

  setQuality(level: string | number | "auto"): void {
    if (this.hls) {
      if (level === 'auto') {
        this.hls.currentLevel = -1;
      } else {
        this.hls.currentLevel = Number(level);
      }
      this.emit('qualitychange', { level });
    }
  }

  setSubtitle(trackId: string | null): void {
    if (this.hls) {
      if (trackId === null) {
        this.hls.subtitleTrack = -1;
        this.hls.subtitleDisplay = false;
      } else {
        this.hls.subtitleTrack = Number(trackId);
        this.hls.subtitleDisplay = false; // DefaultUI renders cues via cuechange
      }
    }
  }

  setAudioTrack(trackId: string): void {
    if (this.hls) {
      this.hls.audioTrack = Number(trackId);
    }
  }

  on<K extends keyof EngineEvents>(event: K, cb: (payload: EngineEvents[K]) => void): () => void {
    const eventName = event as string;
    if (!this.listeners.has(eventName)) {
      this.listeners.set(eventName, []);
    }
    this.listeners.get(eventName)!.push(cb);
    return () => this.off(event, cb);
  }

  off<K extends keyof EngineEvents>(event: K, cb: (payload: EngineEvents[K]) => void): void {
    const eventName = event as string;
    const list = this.listeners.get(eventName);
    if (!list) return;
    const index = list.indexOf(cb);
    if (index > -1) list.splice(index, 1);
  }

  private emit<K extends keyof EngineEvents>(event: K, payload?: EngineEvents[K]): void {
    const eventName = event as string;
    const list = this.listeners.get(eventName);
    if (!list) return;
    for (const cb of [...list]) {
      cb(payload as any);
    }
  }

  private getBufferedAheadSeconds(): number | null {
    if (!this.video) {
      return null;
    }
    const t = this.video.currentTime;
    const ranges = this.video.buffered;
    for (let i = 0; i < ranges.length; i += 1) {
      const start = ranges.start(i);
      const end = ranges.end(i);
      if (t >= start - 0.25 && t <= end + 0.05) {
        return Math.max(0, end - t);
      }
    }
    return 0;
  }

  private getMediaSource(): MediaSource | null {
    const direct = (this.hls as any)?.mediaSource;
    if (direct?.sourceBuffers) {
      return direct as MediaSource;
    }

    const fromBufferController = (this.hls as any)?.bufferController?.mediaSource;
    if (fromBufferController?.sourceBuffers) {
      return fromBufferController as MediaSource;
    }

    return null;
  }

  private getSourceBuffers(): SourceBuffer[] {
    const mediaSource = this.getMediaSource();
    if (mediaSource?.sourceBuffers) {
      return Array.from(mediaSource.sourceBuffers);
    }

    const fallback = (this.hls as any)?.bufferController?.sourceBuffer;
    if (fallback && typeof fallback === 'object') {
      return Object.values(fallback).filter(Boolean) as SourceBuffer[];
    }

    return [];
  }

  private clearStartupUpswitchDelay() {
    if (this.startupAutoLevelReleaseTimer !== null) {
      window.clearTimeout(this.startupAutoLevelReleaseTimer);
      this.startupAutoLevelReleaseTimer = null;
    }
    this.startupAutoLevelCapAppliedAt = null;
  }

  private resetAppendQueueState() {
    this.appendQueueDepth = 0;
    this.appendWaitStartedAt = null;
    this.appendBackpressureCount = 0;
  }

  private releaseStartupQualityCap(reason: string) {
    if (!this.hls || this.hls.autoLevelCapping === -1) {
      return;
    }
    const now = Date.now();
    const heldMs = this.startupAutoLevelCapAppliedAt === null ? null : now - this.startupAutoLevelCapAppliedAt;
    this.clearStartupUpswitchDelay();
    this.hls.autoLevelCapping = -1;
    this.emit('telemetry', {
      name: 'startup_quality_cap_released',
      at: now,
      data: {
        reason,
        heldMs
      }
    });
  }

  private maybeReleaseStartupQualityCap(reason: string) {
    // A slow transfer can finish while the bandwidth average is still high.
    if (this.bufferPolicy?.underPressure || !this.hls || this.hls.autoLevelCapping === -1) {
      return;
    }

    const heldMs = this.startupAutoLevelCapAppliedAt === null
      ? 0
      : Date.now() - this.startupAutoLevelCapAppliedAt;

    // Keep a short minimum hold to protect cold startup stability.
    if (heldMs < 1200 && (this.getBufferedAheadSeconds() ?? 0) < 8) {
      return;
    }

    const estimate = this.hls.bandwidthEstimate;
    if (typeof estimate !== 'number' || !Number.isFinite(estimate) || estimate <= 0) {
      return;
    }

    const levelIndex = typeof this.hls.currentLevel === 'number' && this.hls.currentLevel >= 0
      ? this.hls.currentLevel
      : this.startupAutoLevelCap;
    const levelBitrate = this.hls.levels?.[levelIndex]?.bitrate;
    const bufferedAhead = this.getBufferedAheadSeconds() ?? 0;

    // Release cap early when throughput is clearly stronger than startup bitrate and
    // a safe startup cushion has already been appended.
    const strongRelativeThroughput = typeof levelBitrate === 'number' && estimate >= levelBitrate * 2.5;
    const strongAbsoluteThroughput = estimate >= 6_000_000;
    const hasStartupCushion = bufferedAhead >= 1.2;

    if ((strongRelativeThroughput || strongAbsoluteThroughput) && hasStartupCushion) {
      this.releaseStartupQualityCap(reason);
    }
  }

  private armStartupUpswitchDelay() {
    if (!this.hls) {
      return;
    }

    const startupProfile = this.runtimeConfig.abr.startupProfile;
    const startupMode = this.runtimeConfig.performance.startupMode;
    if (startupMode !== 'fast-first-frame' && startupProfile !== 'fast') {
      return;
    }

    this.clearStartupUpswitchDelay();
    this.hls.autoLevelCapping = this.startupAutoLevelCap;
    this.startupAutoLevelCapAppliedAt = Date.now();
    this.emit('telemetry', {
      name: 'startup_quality_cap_applied',
      at: this.startupAutoLevelCapAppliedAt,
      data: { levelCap: this.startupAutoLevelCap }
    });

    this.startupAutoLevelReleaseTimer = window.setTimeout(() => {
      this.releaseStartupQualityCap('timeout');
    }, 8000);
  }
}

import { NetworkRecovery } from '@flux/core';
import { audioWindow, warmAudio } from './audioSwitch';
import { startupRange } from './startupRange';
import type { BufferPolicy, EarlyDash, IEngine, PlayerSource, EngineEvents } from '@flux/core';

export class DashEngine implements IEngine {
  public readonly id = 'dash';
  public readonly isNative = false;
  
  private video: HTMLVideoElement | null = null;
  private player: any | null = null;
  private dashjs: any | null = null;
  private loadVersion = 0;
  private cancelPendingLoad?: () => void;
  private recovery = new NetworkRecovery();
  private lastSource: PlayerSource | null = null;
  private retryCount = 0;
  private readonly maxRetries = 2;
  private runtimeConfig: {
    performance: {
      startupMode: 'balanced' | 'fast-first-frame';
      startupBufferSeconds: number;
      manifestFastPath: boolean;
      firstSegmentPrefetch: boolean;
    };
    abr: {
      startupProfile: 'fast' | 'balanced' | 'quality';
      upgradeAggression: 'low' | 'medium' | 'high';
      rebufferSafetyBias: 'low' | 'medium' | 'high';
    };
  } = {
    performance: {
      startupMode: 'balanced',
      startupBufferSeconds: 1.2,
      manifestFastPath: false,
      firstSegmentPrefetch: true
    },
    abr: {
      startupProfile: 'balanced',
      upgradeAggression: 'medium',
      rebufferSafetyBias: 'medium'
    }
  };
  private lastRebufferDowngradeAt = 0;
  private listeners: Map<string, Array<(payload: any) => void>> = new Map();
  private domListeners: Array<{event: string, handler: EventListener}> = [];

  private bufferPolicy?: BufferPolicy;
  private ladder?: any[];
  private previousCeiling?: number;
  private startup?: ReturnType<typeof startupRange>;

  constructor(private readonly takeEarly?: (source: PlayerSource) => EarlyDash | undefined) {}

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
        manifestFastPath: config.performance?.manifestFastPath ?? this.runtimeConfig.performance.manifestFastPath,
        firstSegmentPrefetch: config.performance?.firstSegmentPrefetch ?? true
      },
      abr: {
        startupProfile: config.abr?.startupProfile ?? this.runtimeConfig.abr.startupProfile,
        upgradeAggression: config.abr?.upgradeAggression ?? this.runtimeConfig.abr.upgradeAggression,
        rebufferSafetyBias: config.abr?.rebufferSafetyBias ?? this.runtimeConfig.abr.rebufferSafetyBias
      }
    };
  }

  canPlayType(type: string): boolean {
    return type === 'dash';
  }

  canPlaySource(source: string): boolean {
    return source.toLowerCase().includes('.mpd');
  }

  /** Pre-warm: import dash.js before load() is called so the library is JIT-compiled and ready. */
  async preload(library?: typeof import('dashjs')): Promise<void> {
    if (library) this.dashjs = library;
    await this.ensureDashJs();
  }

  private async ensureDashJs() {
    if (!this.dashjs) {
      this.dashjs = await import('dashjs');
    }
    return this.dashjs;
  }

  attach(video: HTMLVideoElement): void {
    this.video = video;
    this.bindDomEvents();
    if (this.player) {
      this.player.attachView(video);
    }
  }

  private bindDomEvents() {
    if (!this.video) return;
    this.unbindDomEvents();

    const forward = (domEvent: string, engineEvent: keyof EngineEvents, extract: (e: Event) => any = () => undefined) => {
      const handler = (e: Event) => {
        const payload = extract(e);
        if (domEvent === 'seeked' || domEvent === 'ended') this.bufferPolicy?.finish();
        if (domEvent === 'timeupdate' && this.video && this.player) {
          const risk = this.bufferPolicy?.check(this.video);
          if (risk) {
            this.setBufferTarget(risk.target);
            // React before the current transfer consumes the last segment of
            // safety. Changing the ceiling cannot shrink an already issued request.
            const left = risk.remaining === null ? risk.deadline : risk.deadline - risk.remaining;
            if (risk.deadline < 12 || (risk.deadline < 24 && left < 4)) this.protectReserve();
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
    forward('durationchange', 'durationchange', () => ({ duration: this.video!.duration, isLive: this.player?.isDynamic?.() }));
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
    this.cancelAudioSwitch();
    if (!this.video) throw new Error("Video element not attached");
    this.video.poster = source.poster || '';
    const version = ++this.loadVersion;
    this.previousCeiling = undefined;
    this.recovery.reset(source);
    this.lastSource = source;
    this.lastRebufferDowngradeAt = 0;
    this.bufferPolicy?.finish();
    this.retryCount = 0;

    this.ladder = undefined;
    this.startup?.clear();
    this.startup = undefined;
    const dashjs = await this.ensureDashJs();
    if (version !== this.loadVersion) return;
    
    if (this.player) {
      this.player.destroy();
    }
    
    this.player = dashjs.MediaPlayer().create();
    const early = this.takeEarly?.(source);
    const merge = this.runtimeConfig.performance.firstSegmentPrefetch && !source.drm &&
      !(navigator as any).connection?.saveData;
    if ((merge || early) && this.player.addRequestInterceptor && this.player.addResponseInterceptor) {
      this.startup = startupRange(early, merge);
      this.player.addRequestInterceptor(this.startup.onRequest);
      this.player.addResponseInterceptor(this.startup.onResponse);
    }
    this.emit('telemetry', { name: 'manifest_parse_started', at: Date.now() });

    const startupProfile = this.runtimeConfig.abr.startupProfile;
    const startupMode = this.runtimeConfig.performance.startupMode;
    const manifestFastPath = this.runtimeConfig.performance.manifestFastPath || startupMode === 'fast-first-frame';
    if (source.drm) this.player.setProtectionData(source.drm);
    if (source.preferredVideoCodec) {
      const codec = source.preferredVideoCodec === 'avc' ? /\bavc[13]\b/i : /\b(?:hev1|hvc1)\b/i;
      this.player.setCustomInitialTrackSelectionFunction?.((tracks: any[]) => {
        if (tracks[0]?.type !== 'video') return tracks;
        const preferred = tracks.filter(track => codec.test(track.codec));
        return preferred.length ? preferred : tracks;
      });
    }

    const initialBitrateKbps = startupProfile === 'fast'
      ? 350
      : startupProfile === 'quality'
        ? 1400
        : 800;

    // Replacing already-buffered video during a resolution change can
    // interrupt presentation even when the decoder reports no dropped frames.
    // In safety-first mode switch at the next unbuffered segment instead.
    const allowReplacement = this.runtimeConfig.abr.rebufferSafetyBias !== 'high' &&
      !(navigator as any).connection?.saveData;
    this.player.updateSettings({
      streaming: {
        capabilities: { useMediaCapabilitiesApi: true },
        buffer: {
          fastSwitchEnabled: manifestFastPath && allowReplacement,
          bufferToKeep: (navigator as any).deviceMemory <= 2 ? 10 : 20,
          bufferTimeDefault: manifestFastPath ? 4 : 12
        },
        trackSwitchMode: {
          audio: 'alwaysReplace',
          video: 'neverReplace'
        },
        // Fast-path: cache init segments and enable rapid quality switch without rebuffer.
        cacheInitSegments: manifestFastPath,
        scheduling: {
          scheduleWhilePaused: true,
          ...(manifestFastPath ? { defaultTimeout: 100 } : {})
        },
        abr: {
          usePixelRatioInLimitBitrateByPortal: true,
          // Let dash.js abandon a slow segment before it consumes the reserve.
          rules: {
            // Throughput alone cannot tell whether the device can decode a rung.
            droppedFramesRule: {
              active: true,
              parameters: { minimumSampleSize: 60, droppedFramesPercentageThreshold: 0.05 }
            },
            abandonRequestsRule: {
              active: true, parameters: {
                abandonDurationMultiplier: 1.25, minSegmentDownloadTimeThresholdInMs: 500,
                minThroughputSamplesThreshold: 4
              }
            }
          },
          autoSwitchBitrate: {
            video: true
          },
          initialBitrate: {
            video: initialBitrateKbps
          }
        },
        text: {
          // Fast-path: don't fetch/parse text track segments during startup.
          defaultEnabled: !manifestFastPath
        }
      }
    });

    const policy = this.bufferPolicy;
    const player = this.player;
    const events = dashjs.MediaPlayer.events;
    if (events.BUFFER_LEVEL_UPDATED) {
      const onBuffered = (event: any) => {
        if (event.mediaType !== 'video' || !(event.bufferLevel > 0)) return;
        player.off(events.BUFFER_LEVEL_UPDATED, onBuffered);
        this.emit('telemetry', { name: 'first_append_completed', at: Date.now() });
        if (manifestFastPath) player.updateSettings({ streaming: { scheduling: { defaultTimeout: 500 } } });
      };
      player.on(events.BUFFER_LEVEL_UPDATED, onBuffered);
    }
    if (events.FRAGMENT_LOADING_STARTED) player.on(events.FRAGMENT_LOADING_STARTED, ({ request }: any) => {
      if (request?.mediaType === 'video' && request.type === 'MediaSegment' && !player.isDynamic()) {
        policy?.watch(request, () => ({ loaded: request.bytesLoaded, total: request.bytesTotal }));
      }
    });
    if (events.FRAGMENT_LOADING_ABANDONED) player.on(events.FRAGMENT_LOADING_ABANDONED, ({ request }: any) => {
      policy?.finish(request);
      this.emit('telemetry', { name: 'inflight_abandoned', at: Date.now() });
    });
    if (events.FRAGMENT_LOADING_COMPLETED) player.on(events.FRAGMENT_LOADING_COMPLETED, ({ request, response }: any) => {
      policy?.finish(request);
      const video = this.video;
      const end = request?.endDate ?? request?.requestEndDate;
      if (!video || video.seeking || this.player !== player || request?.mediaType !== 'video'
          || request.type !== 'MediaSegment' || player.isDynamic() || !request.startDate || !end) return;
      const levels = policy ? this.getQualityLadder() : [];
      if (levels.length > 1) policy?.enableAdaptiveReserve(video);
      const index = levels.findIndex(level => level.id === request.representation?.id);
      const decision = policy?.observeVideo(video, {
        nextBitrate: index >= 0 ? levels[index + 1]?.bitrate ?? Infinity : Infinity,
        duration: request.duration, bytes: response?.byteLength,
        elapsedMs: Number(end) - Number(request.startDate),
        bitrate: request.representation?.bandwidth ?? player.getCurrentRepresentationForType('video')?.bandwidth
      });
      if (decision?.risk && decision.deadline < 12 && !video.paused) this.protectReserve();
      if (decision && this.previousCeiling !== undefined && !decision.risk && video.playbackRate > 0) {
        // A short buffer target or faster playback may never provide 12 wall-clock seconds.
        const refill = Math.min(12, 0.75 * decision.target / video.playbackRate);
        if (decision.deadline >= refill && decision.seconds * video.playbackRate * 1.5 < request.duration) {
          this.releaseReserve();
        }
      }
      if (decision?.changed) this.setBufferTarget(decision.target);
      if (decision?.changed || decision?.risk) {
        this.emit('telemetry', { name: 'buffer_prediction', at: Date.now(), data: decision });
      }
      if (decision?.recoveryBudget && this.previousCeiling === undefined && !video.paused && player.getSettings().streaming?.abr?.autoSwitchBitrate?.video) {
        const current = this.currentQualityIndex();
        const ladder = this.getQualityLadder();
        const next = ladder[current + 1];
        const displayWidth = this.limitToDisplay() && video.clientWidth
          ? video.clientWidth * (window.devicePixelRatio || 1) : Infinity;
        if (current >= 0 && request.representation?.id === ladder[current].id &&
            !(next?.width > displayWidth) &&
            next?.bitrate > ladder[current].bitrate && next.bitrate <= decision.recoveryBudget) {
          // One recommendation per recovery. Skip an intermediate rung only
          // with a deep reserve and three transfers supporting the higher rate.
          const higher = ladder[current + 2];
          const skip = decision.deadline >= Math.max(24, 5 * request.duration) &&
            !(higher?.width > displayWidth) && higher?.bitrate > next.bitrate && higher.bitrate <= decision.recoveryBudget &&
            !(navigator as any).connection?.saveData && this.runtimeConfig.abr.upgradeAggression !== 'low';
          const to = current + (skip ? 2 : 1);
          const replace = allowReplacement && !manifestFastPath && !video.seeking && !video.ended &&
            decision.deadline >= Math.max(28, request.duration * 6) &&
            decision.recoveryBudget >= ladder[to].bitrate * 1.15 &&
            !(navigator as any).connection?.saveData && this.runtimeConfig.abr.upgradeAggression !== 'low';
          // dash.js consults fastSwitchEnabled synchronously while handling
          // the quality change. Never leave it enabled for later ABR decisions.
          const fastSwitch = (enabled: boolean) => player.updateSettings({
            streaming: { buffer: { fastSwitchEnabled: enabled } }
          });
          if (replace) fastSwitch(true);
          try {
            player.setRepresentationForTypeByIndex('video', to, false);
          } finally {
            if (replace) fastSwitch(false);
          }
          this.emit('telemetry', { name: 'abr_recovery', at: Date.now(), data: { from: current, to, replace } });
        }
      }
      if (decision?.downgrade && !video.paused && Date.now() - this.lastRebufferDowngradeAt >= 4000) {
        this.rebufferAwareDowngrade();
      }
    });
    this.registerTrackSyncEvents();

    this.player.on(dashjs.MediaPlayer.events.QUALITY_CHANGE_RENDERED, (e: any) => {
      if (e.mediaType === 'video') {
        const isAuto = this.player!.getSettings().streaming?.abr?.autoSwitchBitrate?.video;
        this.emit('qualitychange', { level: isAuto ? 'auto' : this.currentQualityIndex() });
        this.syncTracks();
      }
    });

    this.player.on(dashjs.MediaPlayer.events.TRACK_CHANGE_RENDERED, (event: { mediaType?: string }) => {
      if (!event?.mediaType || event.mediaType === 'video') this.invalidateLadder();
      this.syncTracks();
    });

    await new Promise<void>((resolve, reject) => {
      this.cancelPendingLoad = () => reject(new DOMException('Load superseded', 'AbortError'));
      let resolved = false;
      const cleanupReadyHandlers = () => {
        if (!this.player) return;
        this.player.off(dashjs.MediaPlayer.events.STREAM_INITIALIZED, onReady);
        this.player.off(dashjs.MediaPlayer.events.PLAYBACK_METADATA_LOADED, onReady);
        this.player.off(dashjs.MediaPlayer.events.ERROR, onFatalLoadError);
      };

      const onReady = () => {
        if (resolved) return;
        resolved = true;
        this.emit('telemetry', { name: 'manifest_parse_completed', at: Date.now() });
        this.syncTracks();
        cleanupReadyHandlers();
        this.cancelPendingLoad = undefined;
        resolve();
      };

      const onFatalLoadError = (e: any) => {
        const code = e?.error?.code || 'UNKNOWN';
        const message = String(e?.error?.message || 'Dash error');
        if (this.duplicateManifestError(e)) return;
        const isManifestOrSegment = this.isDownloadFailure(e);

        if (isManifestOrSegment && this.recoverNetwork(e)) return;
        if (isManifestOrSegment && this.retryCount < this.maxRetries && this.lastSource) {
          this.retryCount += 1;
          this.reload();
          this.emit('error', {
            error: {
              code: `DASH_${String(code)}_RETRY`,
              message: `Recovered load failure (${this.retryCount}/${this.maxRetries})`,
              engine: this.id,
              recoverable: true,
              originalError: e
            }
          });
          return;
        }

        const isRecoverable = false;
        this.emit('error', {
          error: {
            code: `DASH_${String(code)}`,
            message,
            engine: this.id,
            recoverable: isRecoverable,
            originalError: e
          }
        });
        if (!resolved) {
          cleanupReadyHandlers();
          reject(new Error(e?.error?.message || 'Dash load failed'));
        }
      };

      this.player!.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, onReady);
      this.player!.on(dashjs.MediaPlayer.events.PLAYBACK_METADATA_LOADED, onReady);

      const telemetryEventMap: Array<[string, string]> = [
        ['MANIFEST_LOADING', 'manifest_request_started'],
        ['MANIFEST_LOADED', 'manifest_received'],
        ['FRAGMENT_LOADING_STARTED', 'first_segment_request_started'],
        ['FRAGMENT_LOADING_COMPLETED', 'first_segment_received']
      ];

      for (const [eventKey, telemetryName] of telemetryEventMap) {
        const eventName = (dashjs.MediaPlayer.events as Record<string, string | undefined>)[eventKey];
        if (!eventName) {
          continue;
        }
        this.player!.on(eventName, () => {
          this.emit('telemetry', { name: telemetryName, at: Date.now() });
        });
      }
      this.player!.on(dashjs.MediaPlayer.events.ERROR, onFatalLoadError);

      this.emit('telemetry', { name: 'manifest_request_started', at: Date.now() });
      this.player!.initialize(this.video!, source.src, false);
    });
  }

  // A single downgrade can be undone by the next ABR decision before
  // the reserve is rebuilt. Keep automatic selection within the lowest
  // bitrate until a healthy transfer confirms the buffer has recovered.
  private protectReserve() {
    if (this.previousCeiling !== undefined || !this.player) return;
    const abr = this.player.getSettings().streaming?.abr;
    if (!abr?.autoSwitchBitrate?.video) return;
    const ladder = this.getQualityLadder();
    if (ladder.length < 2) return;
    const limit = Math.ceil(ladder[0].bitrate / 1000);
    const previous = abr.maxBitrate?.video ?? -1;
    if (!Number.isFinite(limit) || limit <= 0 || (previous >= 0 && previous <= limit)) return;
    this.previousCeiling = previous;
    this.player.updateSettings({ streaming: { abr: { maxBitrate: { video: limit } } } });
    this.emit('telemetry', { name: 'abr_reserve_cap', at: Date.now(), data: { kbps: limit } });
  }

  private releaseReserve() {
    if (this.previousCeiling === undefined) return;
    const previous = this.previousCeiling;
    this.previousCeiling = undefined;
    this.player?.updateSettings({ streaming: { abr: { maxBitrate: { video: previous } } } });
    this.emit('telemetry', { name: 'abr_reserve_restored', at: Date.now() });
  }

  private setBufferTarget(target: number) {
    // Keep the full reserve at every quality. A smaller BOLA target traded
    // seconds of playback for sharper frames on abrupt throughput drops.
    this.player?.updateSettings({ streaming: { buffer: {
      bufferTimeDefault: target, bufferTimeAtTopQuality: target, bufferTimeAtTopQualityLongForm: target
    } } });
  }

  private registerTrackSyncEvents() {
    if (!this.player || !this.dashjs) return;

    for (const key of ['MANIFEST_LOADED', 'STREAM_UPDATED', 'PERIOD_SWITCH_STARTED', 'PERIOD_SWITCH_COMPLETED']) {
      const event = this.dashjs.MediaPlayer.events[key];
      if (event) this.player.on(event, () => {
        this.invalidateLadder();
      });
    }

    const candidateEventKeys = [
      'CAN_PLAY',
      'PERIOD_SWITCH_COMPLETED',
      'TEXT_TRACKS_ADDED',
      'TEXT_TRACK_ADDED'
    ];

    for (const key of candidateEventKeys) {
      const eventName = (this.dashjs.MediaPlayer.events as unknown as Record<string, string | undefined>)[key];
      if (!eventName) continue;
      this.player.on(eventName, () => {
        this.syncTracks();
      });
    }

    const errorEvent = (this.dashjs.MediaPlayer.events as Record<string, string | undefined>).ERROR;
    if (errorEvent) {
      this.player.on(errorEvent, (e: any) => {
        if (!this.cancelPendingLoad) this.handleDashRuntimeError(e);
      });
    }
  }

  // dash.js emits the HTTP error followed by a second, status-less manifest
  // loader failure in the same call stack. Keep the first error and its HTTP status.
  private manifestError = false;
  private duplicateManifestError(event: any) {
    const code = event?.error?.code;
    if (code === 25) {
      this.manifestError = true;
      queueMicrotask(() => { this.manifestError = false; });
    }
    return code === 11 && this.manifestError;
  }

  private isDownloadFailure(event: any) {
    const { code, message, data } = event?.error ?? {};
    const status = data?.response?.status ?? data?.request?.responsecode;
    if (status === 401 || status === 403) return false;
    // Manifest, SIDX, content and initialization requests only.
    if (typeof code === 'number') return [11, 25, 26, 27, 28].includes(code);
    return /manifest|download|segment/i.test([code, message].join(' '));
  }

  private reload(mirror?: string) {
    this.cancelAudioSwitch();
    if (!this.lastSource || !this.player) return;
    if (mirror) this.lastSource = { ...this.lastSource, src: mirror };
    const position = this.video?.currentTime;
    const version = this.loadVersion;
    // Finish the failing loader’s callbacks before replacing the stream.
    queueMicrotask(() => {
      if (version !== this.loadVersion || !this.player || !this.lastSource) return;
      this.releaseReserve();
      this.recovery.beforeReattach(this.video);
      this.player.attachSource(this.lastSource.src, position && !this.player.isDynamic?.() ? position : undefined);
    });
  }

  private recoverNetwork(event: any) {
    const data = event?.error?.data;
    const status = data?.response?.status ?? data?.request?.responsecode;
    return this.recovery.recover(status, mirror => this.reload(mirror));
  }

  private handleDashRuntimeError(e: any) {
    const errorCode = String(e?.error?.code || '').toLowerCase();
    const errorMessage = String(e?.error?.message || '').toLowerCase();
    const isBufferStalled = errorCode.includes('buffer_stalled') || errorCode.includes('bufferstalled') || errorMessage.includes('buffer stalled');
    if (this.duplicateManifestError(e)) return;
    const isNetworkOrSegment = this.isDownloadFailure(e);
    const isDecode = errorCode.includes('media') || errorMessage.includes('decode');

    if (isBufferStalled) {
      // dash.js handles buffered gaps. A stall alone is insufficient evidence to seek or play.
      this.emit('error', {
        error: {
          code: 'DASH_BUFFER_STALL',
          message: 'Buffer stall detected',
          engine: this.id,
          recoverable: true,
          originalError: e
        }
      });
      return;
    }

    if (isNetworkOrSegment && this.recoverNetwork(e)) return;
    if (isNetworkOrSegment && this.retryCount < this.maxRetries && this.lastSource) {
      this.retryCount += 1;
      this.reload();
      this.emit('error', {
        error: {
          code: 'DASH_NETWORK_RETRY',
          message: `Retrying network/segment request (${this.retryCount}/${this.maxRetries})`,
          engine: this.id,
          recoverable: true,
          originalError: e
        }
      });
      return;
    }

    if (isDecode) {
      const currentQuality = this.currentQualityIndex();
      if (typeof currentQuality === 'number' && currentQuality > 0) {
        this.player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false }, limitBitrateByPortal: false } } });
        this.player.setRepresentationForTypeByIndex?.('video', currentQuality - 1);
        this.emit('error', {
          error: {
            code: 'DASH_DECODE_FALLBACK',
            message: 'Decode issue detected, switched to lower quality',
            engine: this.id,
            recoverable: true,
            originalError: e
          }
        });
        return;
      }
    }
  }

  private currentQualityIndex(): number {
    const id = this.player?.getCurrentRepresentationForType('video')?.id;
    return this.getQualityLadder().findIndex(rep => rep.id === id);
  }

  // dash.js filters getRepresentationsByType when the portal limit is on.
  // Capture all manual choices before applying the automatic display limit.
  private invalidateLadder() {
    this.releaseReserve();
    this.ladder = undefined;
    if (this.player?.getSettings().streaming?.abr?.limitBitrateByPortal) {
      this.player.updateSettings({ streaming: { abr: { limitBitrateByPortal: false } } });
    }
  }

  private limitToDisplay(): boolean {
    return this.runtimeConfig.abr.rebufferSafetyBias === 'high' &&
      !!this.ladder?.length && !this.player?.isDynamic?.();
  }

  private getQualityLadder(): any[] {
    if (!this.player) return [];
    if (this.ladder) return this.ladder;
    const p = this.player as any;

    const bitrateInfo = p.getBitrateInfoListFor?.('video');
    if (Array.isArray(bitrateInfo) && bitrateInfo.length > 0) {
      return this.ladder = bitrateInfo;
    }

    const reps = p.getRepresentationsByType?.('video');
    if (Array.isArray(reps) && reps.length > 0) {
      const levels = reps.map((rep: any, index: number) => ({
        qualityIndex: rep.qualityIndex ?? index,
        bitrate: rep.bandwidth ?? rep.bitrate,
        width: rep.width,
        height: rep.height,
        id: rep.id
      }));
      this.ladder = levels;
      if (this.limitToDisplay() && this.player.getSettings().streaming?.abr?.autoSwitchBitrate?.video) {
        this.player.updateSettings({ streaming: { abr: { limitBitrateByPortal: true } } });
      }
      return levels;
    }

    return [];
  }

  private getTracks(type: 'text' | 'audio'): any[] {
    if (!this.player) return [];

    const playerTracks = (this.player as any).getTracksFor?.(type);
    if (Array.isArray(playerTracks) && playerTracks.length > 0) {
      return playerTracks;
    }

    if (!this.video) return [];

    if (type === 'text' && this.video.textTracks) {
      return Array.from(this.video.textTracks).map((track, index) => ({
        id: String(index),
        index,
        lang: track.language,
        label: track.label,
        kind: track.kind,
        _native: track
      }));
    }

    return [];
  }

  private normalizeTrackLabel(track: any, fallbackPrefix: string, index: number): string {
    const roleValue = track?.roles?.[0]?.value ?? track?.roles?.[0];
    const role = typeof roleValue === 'string' ? ' (' + roleValue + ')' : '';
    const language = track?.lang || track?.language || '';
    const label = track?.label || track?.name || language || `${fallbackPrefix} ${index + 1}`;
    return `${label}${role}`;
  }

  private getTrackId(_track: any, index: number): string {
    // Use menu array index as canonical ID so setSubtitle/setAudioTrack can select deterministically.
    return String(index);
  }

  private enforceSingleNativeTextTrack(targetIndex: number | null): void {
    if (!this.video?.textTracks) return;

    const list = this.video.textTracks;
    for (let i = 0; i < list.length; i += 1) {
      const track = list[i];
      if (targetIndex === null) {
        track.mode = 'disabled';
        continue;
      }
      track.mode = i === targetIndex ? 'showing' : 'disabled';
    }
  }

  private matchesTrackId(track: any, index: number, trackId: string): boolean {
    return this.getTrackId(track, index) === trackId;
  }

  private syncTracks() {
    if (!this.player) return;

    const bitrates = this.getQualityLadder();
    const qualities = bitrates.map((b: any, index: number) => {
      const qualityIndex = b.qualityIndex ?? index;
      const bitrate = b.bandwidth ?? b.bitrate;
      return {
        id: qualityIndex,
        label: b.height ? `${b.height}p (${Math.round((bitrate || 0) / 1000)}kbps)` : `Quality ${index + 1} (${Math.round((bitrate || 0) / 1000)}kbps)`,
        bitrate,
        width: b.width,
        height: b.height,
        selected: !(this.player!.getSettings().streaming?.abr?.autoSwitchBitrate?.video) && 
                  this.currentQualityIndex() === qualityIndex
      };
    });

    const textTracksRaw = this.getTracks('text');
    const seenSubtitleKeys = new Set<string>();
    const textTracks = textTracksRaw.filter((t: any) => {
      const key = `${String(t?.lang || t?.language || '')}|${String(t?.label || t?.name || '')}|${String(t?.kind || '')}`;
      if (seenSubtitleKeys.has(key)) {
        return false;
      }
      seenSubtitleKeys.add(key);
      return true;
    });
    const currentTextTrack = this.player!.getCurrentTrackFor?.('text');
    const subtitles = textTracks.map((t: any) => ({
      id: String(textTracksRaw.indexOf(t)),
      label: this.normalizeTrackLabel(t, 'Subtitle', textTracksRaw.indexOf(t)),
      language: t.lang || t.language,
      selected: currentTextTrack
        ? currentTextTrack.index === t.index
        : t._native?.mode === 'showing'
    }));

    const rawAudioTracks = this.getTracks('audio');
    const currentAudioTrack = this.player!.getCurrentTrackFor?.('audio');
    const audioTracks = rawAudioTracks.map((t: any, index: number) => ({
      id: this.getTrackId(t, index),
      label: this.normalizeTrackLabel(t, 'Audio', index),
      language: t.lang || t.language,
      selected: currentAudioTrack
        ? currentAudioTrack.index === t.index
        : Boolean(t?.selected)
    }));

    this.emit('trackschange', { qualities, subtitles, audioTracks });
  }

  private rebufferAwareDowngrade() {
    if (!this.player) {
      return;
    }
    const now = Date.now();
    if (now - this.lastRebufferDowngradeAt < 2500) {
      return;
    }

    // Don't downgrade during startup buffering — 'waiting' fires on play() before any
    // segment data has been appended. Allow ABR to stabilise after first playback.
    if (!this.video || this.video.currentTime < 0.5) {
      return;
    }

    if (!this.player.getSettings().streaming?.abr?.autoSwitchBitrate?.video) return;
    const currentQuality = this.currentQualityIndex();
    if (typeof currentQuality !== 'number' || currentQuality <= 0) {
      return;
    }

    const safetyBias = this.runtimeConfig.abr.rebufferSafetyBias;
    const step = safetyBias === 'high' ? 2 : 1;
    const next = this.previousCeiling === undefined ? Math.max(0, currentQuality - step) : 0;
    try {
      this.player.setRepresentationForTypeByIndex('video', next);
      this.lastRebufferDowngradeAt = now;
      this.emit('telemetry', {
        name: 'abr_rebuffer_downgrade',
        at: now,
        data: { from: currentQuality, to: next, bias: safetyBias }
      });
      this.syncTracks();
    } catch {
      // Ignore downgrade failures and let dash ABR recover automatically.
    }
  }

  async play(): Promise<void> {
    await this.video?.play();
  }

  pause(): void {
    this.recovery.cancelPlayback();
    this.video?.pause();
  }

  async destroy(): Promise<void> {
    this.cancelAudioSwitch();
    this.previousCeiling = undefined;
    this.recovery.reset();
    ++this.loadVersion;
    this.bufferPolicy?.finish();
    this.cancelPendingLoad?.();
    this.cancelPendingLoad = undefined;
    this.unbindDomEvents();
    this.ladder = undefined;
    this.startup?.clear();
    this.startup = undefined;
    if (this.player) {
      this.player.destroy();
      this.player = null;
    }
    if (this.video) {
        this.video.src = '';
        this.video.removeAttribute('src');
    }
    this.video = null;
    this.listeners.clear();
  }

  seek(time: number): void {
    this.releaseReserve();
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
    if (this.player) {
      this.releaseReserve();
      if (level === 'auto') {
        this.player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: true }, limitBitrateByPortal: this.limitToDisplay() } } });
        this.emit('qualitychange', { level: 'auto' });
      } else {
        this.player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false }, limitBitrateByPortal: false } } });
        this.player.setRepresentationForTypeByIndex('video', Number(level));
        this.emit('qualitychange', { level });
      }
    }
  }

  setSubtitle(trackId: string | null): void {
    if (this.player) {
        if (trackId === null) {
            this.player.setTextTrack(-1);
        this.enforceSingleNativeTextTrack(null);
        } else {
            const tracks = this.player.getTracksFor('text');
            const targetIndex = tracks.findIndex((t: any, index: number) => this.matchesTrackId(t, index, trackId));
            if (targetIndex >= 0) {
                if (typeof this.player.enableText === 'function') {
                  this.player.enableText(true);
                }
                this.player.setTextTrack(targetIndex);
          // Keep only one visible native text track to prevent stacked captions.
          this.enforceSingleNativeTextTrack(targetIndex);
            }
        }
        this.syncTracks();
    }
  }

  private audioSwitch?: AbortController;

  private cancelAudioSwitch() {
    this.audioSwitch?.abort();
    this.audioSwitch = undefined;
  }

  setAudioTrack(trackId: string): void {
    this.cancelAudioSwitch();
    const player = this.player;
    const video = this.video;
    if (!player || !video) return;
    const tracks = player.getTracksFor('audio');
    const target = tracks.find((t: any, i: number) => this.matchesTrackId(t, i, trackId));
    if (!target || player.getCurrentTrackFor?.('audio') === target) return;

    const apply = () => {
      player.setInitialMediaSettingsFor?.('audio', {
        lang: target.lang, index: target.index,
        role: Array.isArray(target.roles) ? target.roles[0] : undefined
      });
      player.setCurrentTrack(target);
      this.syncTracks();
    };

    // Keep the existing soundtrack playing while the replacement downloads.
    const current = () => audioWindow(player.getManifest?.(), target.index, video.currentTime);
    const urls = !video.paused && !video.seeking && !this.lastSource?.drm &&
      !(navigator as any).connection?.saveData && this.runtimeConfig.abr.rebufferSafetyBias === 'high'
      ? current() : [];
    if (!urls.length) return apply();
    const pending = this.audioSwitch = new AbortController();
    void warmAudio(urls, pending, current).then(() => {
      if (this.audioSwitch !== pending || this.player !== player) return;
      this.audioSwitch = undefined;
      apply();
    });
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
}

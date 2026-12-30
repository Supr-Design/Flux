import { readMaster } from './earlyPlaylist';
import { readDash } from './earlyDash';
import {
  CorePlayerController,
  PlayerConfig,
  PlayerInstance,
  PlayerSource,
  detectSourceType
} from '@flux/core';
import { NativeEngine } from '@flux/engine-native';
import type { DefaultUI } from '@flux/ui-default';
import type { KeyboardShortcuts } from '@flux/ui-headless';
import type { applyTheme } from '@flux/theme-engine';
import type { AnalyticsObserver } from '@flux/analytics';
import type { DevToolsOverlay } from '@flux/devtools';
import { StartupMetricsCollector } from './StartupMetricsCollector';

const mountedTargets = new WeakSet<HTMLElement>();
const persistedOriginWarmups = new Map<string, HTMLLinkElement[]>();

interface Features {
  DefaultUI: typeof DefaultUI;
  KeyboardShortcuts: typeof KeyboardShortcuts;
  applyTheme: typeof applyTheme;
  AnalyticsObserver: typeof AnalyticsObserver;
  DevToolsOverlay: typeof DevToolsOverlay;
}

export function mountPlayer(target: string | HTMLElement, config: PlayerConfig, features?: Features): PlayerInstance {
  const core = new CorePlayerController();
  core.setPerformance(config.performance);
  core.setAbr(config.abr);
  const metricsCollector = new StartupMetricsCollector();

  const containerEl = typeof target === 'string' ? document.querySelector(target) as HTMLElement : target;
  if (!containerEl) {
    throw new Error('Player target element not found');
  }
  if (mountedTargets.has(containerEl)) {
    throw new Error('Player target already mounted. Destroy previous instance before creating a new one.');
  }
  mountedTargets.add(containerEl);

  // Register Engines out of the box
  core.registry.register(new NativeEngine());

  let hlsRegistered: Promise<void> | undefined;
  let cancelMaster: (() => void) | undefined;
  const masters = new WeakMap<PlayerSource, ReturnType<typeof readMaster>>();
  const manifests = new WeakMap<PlayerSource, ReturnType<typeof readDash>>();
  let dashRegistered: Promise<void> | undefined;

  let ui: DefaultUI | null = null;
  let keyboard: KeyboardShortcuts | null = null;
  let analyticsObserver: AnalyticsObserver | null = null;
  let devtools: DevToolsOverlay | null = null;

  // All controls share the pending load and cancellation token with the public API.
  const playback = {
    play: () => requestPlay(true),
    pause: () => instance.pause()
  };
  let headlessVideo: HTMLVideoElement | undefined;
  // Mount UI unless headless
  if (features && !config.ui?.headless) {
    ui = new features.DefaultUI(core, target, config.ui, playback);
  } else {
    // In headless mode, create a bare video element so engines and the benchmark
    // adapter can find/attach to it, then wire it up to core.
    headlessVideo = document.createElement('video');
    headlessVideo.setAttribute('playsinline', '');
    headlessVideo.preload = 'auto';
    headlessVideo.muted = Boolean(config.source?.muted ?? true);
    containerEl.appendChild(headlessVideo);
    core.attachVideo(headlessVideo);
  }

  if (features) {
    // Determine theme
    features.applyTheme(containerEl.querySelector('.flux-player-wrapper') || containerEl, config.theme || 'dark');

    // Keyboard bindings
    keyboard = new features.KeyboardShortcuts(core, containerEl, playback);
  }

  if (features && config.analytics) {
    analyticsObserver = new features.AnalyticsObserver(core, config.analytics.adapter);
  }

  if (features && config.devtools) {
    devtools = new features.DevToolsOverlay(core, containerEl || document.body);
  }

  const ensureEngineRegistered = async (source: PlayerSource) => {
    const detected = source.type && source.type !== 'auto' ? source.type : detectSourceType(source.src, source.mimeType);
    const jobs: Promise<void>[] = [];
    if ((detected === 'hls' || detected === 'auto')) jobs.push(hlsRegistered ??= (async () => {
      try {
        const [mod, library] = await Promise.all([
          import('@flux/engine-hls'),
          import('hls.js')
        ]);
        const engine = new mod.HlsEngine(source => masters.get(source));
        await engine.preload(library);
        core.registry.register(engine);
      } catch (error) {
        hlsRegistered = undefined;
        console.warn('Failed to lazy load HLS engine', error);
      }
    })());
    if ((detected === 'dash' || detected === 'auto')) jobs.push(dashRegistered ??= (async () => {
      try {
        const [mod, library] = await Promise.all([
          import('@flux/engine-dash'),
          import('dashjs')
        ]);
        const engine = new mod.DashEngine(source => manifests.get(source));
        await engine.preload(library);
        core.registry.register(engine);
      } catch (error) {
        dashRegistered = undefined;
        console.warn('Failed to lazy load DASH engine', error);
      }
    })());
    await Promise.all(jobs);
  };

  /**
   * Inject a `<link rel="preload" as="fetch">` for the manifest URL so the browser
   * starts fetching at high priority before hls.js / dashjs JavaScript even runs.
   * Fast startup overlaps the playlist request with engine downloads unless explicitly disabled.
   */
  const injectManifestPreload = (src: string): (() => void) => {
    const perf = config.performance;
    const enabled = perf?.manifestFastPath ?? (perf?.startupMode === 'fast-first-frame');
    if (!enabled) return () => undefined;
    const link = document.createElement('link');
    link.rel = 'preload';
    link.as = 'fetch';
    link.href = src;
    link.setAttribute('fetchpriority', 'high');
    link.crossOrigin = 'anonymous';
    document.head.appendChild(link);
    // Return cleanup so the hint can be removed once the real request is in flight.
    return () => {
      if (link.parentNode) link.parentNode.removeChild(link);
    };
  };

  const warmSourceOrigin = (src: string): (() => void) => {
    if (!config.performance?.manifestFastPath) return () => undefined;

    const url = new URL(src, window.location.href);
    const origin = url.origin;

    // Keep origin warmups for the session so subsequent loads can reuse sockets.
    if (persistedOriginWarmups.has(origin)) {
      return () => undefined;
    }

    const created: HTMLLinkElement[] = [];

    const appendLink = (rel: string, href: string) => {
      const link = document.createElement('link');
      link.rel = rel;
      link.href = href;
      if (rel === 'preconnect') {
        link.crossOrigin = 'anonymous';
      }
      document.head.appendChild(link);
      created.push(link);
    };

    appendLink('preconnect', origin);
    appendLink('dns-prefetch', origin);
    if (persistedOriginWarmups.size >= 8) {
      const oldest = persistedOriginWarmups.keys().next().value!;
      persistedOriginWarmups.get(oldest)?.forEach(link => link.remove());
      persistedOriginWarmups.delete(oldest);
    }
    persistedOriginWarmups.set(origin, created);

    // Intentionally keep warmups mounted to maximize connection/cache reuse.
    return () => undefined;
  };

  let destroyed = false;
  let frameObserverCleanup: (() => void) | null = null;

  const isMobileRuntime = () => {
    const nav = navigator as Navigator & { userAgentData?: { mobile?: boolean } };
    if (typeof nav.userAgentData?.mobile === 'boolean') {
      return nav.userAgentData.mobile;
    }
    return /android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent || '');
  };

  const getBufferedAheadSeconds = (video: HTMLVideoElement): number => {
    const t = video.currentTime;
    const ranges = video.buffered;
    for (let i = 0; i < ranges.length; i += 1) {
      const start = ranges.start(i);
      const end = ranges.end(i);
      // Allow slight clock skew around range start.
      if (t >= start - 0.25 && t <= end + 0.05) {
        return Math.max(0, end - t);
      }
    }
    return 0;
  };

  const startupGateThresholdSeconds = () => {
    const perf = config.performance;
    let baseThreshold: number;
    if (typeof perf?.startupBufferSeconds === 'number' && Number.isFinite(perf.startupBufferSeconds)) {
      baseThreshold = Math.max(0, perf.startupBufferSeconds);
    } else {
      const strategy = perf?.startupStrategy
        ?? (perf?.startupMode === 'fast-first-frame' ? 'aggressive' : 'balanced');
      const state = core.getState();
      const mobile = isMobileRuntime();
      const isLive = Boolean(state.isLive || state.isDvr);

      if (strategy === 'aggressive') {
        baseThreshold = isLive ? (mobile ? 0.12 : 0.08) : (mobile ? 0.18 : 0.12);
      } else if (strategy === 'safe') {
        baseThreshold = isLive ? (mobile ? 0.55 : 0.45) : (mobile ? 0.9 : 0.75);
      } else {
        // balanced
        baseThreshold = isLive ? (mobile ? 0.35 : 0.28) : (mobile ? 0.55 : 0.45);
      }
    }

    // Adapt startup threshold by observed network conditions.
    const nav = navigator as Navigator & {
      connection?: {
        effectiveType?: string;
        downlink?: number;
        rtt?: number;
        saveData?: boolean;
      };
    };
    const connection = nav.connection;
    let multiplier = 1;

    if (connection?.saveData) {
      multiplier *= 1.2;
    }

    switch ((connection?.effectiveType || '').toLowerCase()) {
      case 'slow-2g':
        multiplier *= 1.7;
        break;
      case '2g':
        multiplier *= 1.45;
        break;
      case '3g':
        multiplier *= 1.2;
        break;
      case '4g':
        multiplier *= 0.9;
        break;
      default:
        break;
    }

    if (typeof connection?.downlink === 'number' && Number.isFinite(connection.downlink)) {
      if (connection.downlink >= 12) {
        multiplier *= 0.82;
      } else if (connection.downlink >= 6) {
        multiplier *= 0.9;
      } else if (connection.downlink <= 1.5) {
        multiplier *= 1.22;
      }
    }

    if (typeof connection?.rtt === 'number' && Number.isFinite(connection.rtt) && connection.rtt > 250) {
      multiplier *= 1.1;
    }

    const dynamicThreshold = baseThreshold * multiplier;
    return Math.max(0.12, Math.min(1.5, dynamicThreshold));
  };

  const startupGateTimeoutMs = () => {
    if ((config.performance?.startupBufferSeconds ?? 0) >= 0.5) {
      return 4500;
    }
    const strategy = config.performance?.startupStrategy
      ?? (config.performance?.startupMode === 'fast-first-frame' ? 'aggressive' : 'balanced');
    return strategy === 'safe' ? 3500 : strategy === 'aggressive' ? 1200 : 2200;
  };

  const waitForStartupGate = async (): Promise<void> => {
    const video = containerEl.querySelector('video') as HTMLVideoElement | null;
    if (!video) {
      return;
    }

    const baseMinAhead = Math.max(0, startupGateThresholdSeconds());
    const timeoutMs = startupGateTimeoutMs();
    const started = Date.now();

    const requiredReadyState = HTMLMediaElement.HAVE_FUTURE_DATA;
    let lastReasonKey = '';

    const gateState = () => {
      const ahead = getBufferedAheadSeconds(video);
      const engineReadiness = core.getStartupReadiness();
      const mediaSourceOpen = !engineReadiness || engineReadiness.mediaSourceReadyState === null
        || engineReadiness?.mediaSourceReadyState === 'open';
      const sourceBuffersIdle = engineReadiness?.sourceBuffersUpdating !== true;
      const hasBufferedRange = video.buffered.length > 0;
      const readyEnough = video.readyState >= requiredReadyState;

      return {
        ahead,
        readyEnough,
        hasBufferedRange,
        mediaSourceOpen,
        sourceBuffersIdle,
        engineReadiness
      };
    };

    const adaptiveMinAhead = (state: ReturnType<typeof gateState>, waitedMs: number) => {
      let minAhead = baseMinAhead;

      // If decode pipeline is already healthy and we have an initial cushion,
      // relax startup ahead requirement to avoid long cold-start tails.
      if (video.readyState >= HTMLMediaElement.HAVE_ENOUGH_DATA && state.ahead >= 0.25) {
        minAhead = Math.min(minAhead, Math.max(0.2, baseMinAhead * 0.65));
      }

      // Tail guard: when startup has already waited a while and MSE is stable,
      // prefer a safe early start over extending the wait for extra buffer.
      if (waitedMs > 900 && state.hasBufferedRange && state.sourceBuffersIdle && state.mediaSourceOpen) {
        minAhead = Math.min(minAhead, 0.28);
      }

      return minAhead;
    };

    const gateReasons = (state: ReturnType<typeof gateState>, minAhead: number) => {
      const reasons: string[] = [];
      if (!state.hasBufferedRange) reasons.push('no_buffered_range');
      if (state.ahead < minAhead) reasons.push('insufficient_buffer_ahead');
      if (!state.readyEnough) reasons.push('ready_state_below_have_future_data');
      if (!state.mediaSourceOpen) reasons.push('media_source_not_open');
      if (!state.sourceBuffersIdle) reasons.push('source_buffer_updating');
      if ((state.engineReadiness?.appendQueueDepth ?? 0) > 0) reasons.push('append_queue_not_empty');
      if (state.engineReadiness?.appendWaitActive) reasons.push('append_wait_active');
      return reasons;
    };

    const emitGatePending = (state: ReturnType<typeof gateState>, waitedMs: number, minAhead: number) => {
      const reasons = gateReasons(state, minAhead);
      const reasonKey = reasons.join('|');
      if (!reasonKey || reasonKey === lastReasonKey) {
        return;
      }
      lastReasonKey = reasonKey;
      metricsCollector.onTelemetry('startup_gate_pending', Date.now(), {
        waitedMs,
        minAhead,
        baseMinAhead,
        ahead: state.ahead,
        readyState: video.readyState,
        reasons,
        mediaSourceReadyState: state.engineReadiness?.mediaSourceReadyState ?? null,
        sourceBuffersUpdating: state.engineReadiness?.sourceBuffersUpdating ?? null,
        appendQueueDepth: state.engineReadiness?.appendQueueDepth ?? null,
        appendWaitActive: state.engineReadiness?.appendWaitActive ?? null,
        appendBackpressureCount: state.engineReadiness?.appendBackpressureCount ?? null
      });
    };

    const initial = gateState();
    if (
      initial.hasBufferedRange
      && initial.readyEnough
      &&
      initial.ahead >= adaptiveMinAhead(initial, 0)
      && initial.mediaSourceOpen
      && initial.sourceBuffersIdle
    ) {
      metricsCollector.onTelemetry('startup_gate_ready', Date.now(), {
        minAhead: adaptiveMinAhead(initial, 0),
        baseMinAhead,
        ahead: initial.ahead,
        readyState: video.readyState,
        waitedMs: 0
      });
      return;
    }

    await new Promise<void>((resolve) => {
      let settled = false;
      let rafId: number | null = null;
      let timeoutId: number | null = null;

      const cleanup = () => {
        if (rafId !== null) {
          window.cancelAnimationFrame(rafId);
        }
        if (timeoutId !== null) {
          window.clearTimeout(timeoutId);
        }
        for (const eventName of ['progress', 'loadeddata', 'canplay', 'canplaythrough']) {
          video.removeEventListener(eventName, onGateSignal);
        }
      };

      const settle = (eventName: 'startup_gate_ready' | 'startup_gate_timeout', data: Record<string, number>) => {
        if (settled) {
          return;
        }
        settled = true;
        cleanup();
        metricsCollector.onTelemetry(eventName, Date.now(), data);
        resolve();
      };

      const checkGate = () => {
        if (settled || destroyed) {
          cleanup();
          resolve();
          return;
        }
        const elapsed = Date.now() - started;
        const state = gateState();
        const minAhead = adaptiveMinAhead(state, elapsed);
        const { ahead, readyEnough, hasBufferedRange, mediaSourceOpen, sourceBuffersIdle } = state;
        if (hasBufferedRange && readyEnough && ahead >= minAhead && mediaSourceOpen && sourceBuffersIdle) {
          settle('startup_gate_ready', {
            minAhead,
            baseMinAhead,
            ahead,
            readyState: video.readyState,
            waitedMs: elapsed
          });
          return;
        }
        emitGatePending(state, elapsed, minAhead);
        if (elapsed >= timeoutMs) {
          settle('startup_gate_timeout', {
            minAhead,
            baseMinAhead,
            ahead,
            readyState: video.readyState,
            waitedMs: elapsed
          });
          return;
        }
        rafId = window.requestAnimationFrame(checkGate);
      };

      const onGateSignal = () => {
        if (rafId !== null) window.cancelAnimationFrame(rafId);
        checkGate();
      };

      for (const eventName of ['progress', 'loadeddata', 'canplay', 'canplaythrough']) {
        video.addEventListener(eventName, onGateSignal);
      }
      timeoutId = window.setTimeout(checkGate, timeoutMs);
      checkGate();
    });
  };

  const installFirstFrameObserver = () => {
    frameObserverCleanup?.();
    frameObserverCleanup = null;

    const wireVideo = (video: HTMLVideoElement) => {
      if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
        const withCallback = video as HTMLVideoElement & {
          requestVideoFrameCallback: (cb: () => void) => number;
          cancelVideoFrameCallback?: (id: number) => void;
        };

        const callbackId = video.requestVideoFrameCallback((_time, frame) => {
          if (!metricsCollector.hasFirstFrame) {
            metricsCollector.onTelemetry('frame_presented', Date.now(), {
              decodeMs: typeof frame.processingDuration === "number" && Number.isFinite(frame.processingDuration) ? frame.processingDuration * 1000 : null,
              width: frame.width, height: frame.height, presentedFrames: frame.presentedFrames
            });
          }
          metricsCollector.onFirstFrame();
        });

        frameObserverCleanup = () => {
          withCallback.cancelVideoFrameCallback?.(callbackId);
        };
        return;
      }

      {
        let rafId: number | null = null;
        const startedAt = Date.now();
        const tick = () => {
          // Count first frame after play starts advancing media time.
          if (!video.paused && video.currentTime > 0 && video.readyState >= 2) {
            metricsCollector.onFirstFrame();
            return;
          }

          if (Date.now() - startedAt > 15000) {
            // No advancing frame was observed.
            return;
          }

          rafId = window.requestAnimationFrame(tick);
        };

        rafId = window.requestAnimationFrame(tick);

        const prevCleanup = frameObserverCleanup;
        frameObserverCleanup = () => {
          prevCleanup?.();
          if (rafId !== null) {
            window.cancelAnimationFrame(rafId);
          }
        };
      }
    };

    const directVideo = containerEl.querySelector('video');
    if (directVideo) {
      wireVideo(directVideo as HTMLVideoElement);
      return;
    }

    const observer = new MutationObserver(() => {
      const nextVideo = containerEl.querySelector('video');
      if (!nextVideo) return;
      observer.disconnect();
      wireVideo(nextVideo as HTMLVideoElement);
    });

    observer.observe(containerEl, { childList: true, subtree: true });
    frameObserverCleanup = () => {
      observer.disconnect();
    };
  };

  const media = containerEl.querySelector('video');
  const metadata = () => metricsCollector.onTelemetry('video_metadata_ready');
  const data = () => metricsCollector.onTelemetry('video_data_ready');
  media?.addEventListener('loadedmetadata', metadata);
  media?.addEventListener('loadeddata', data);

  let request = 0;
  let playIntent = 0;
  let pendingLoad: Promise<void> | null = null;
  type Prepared = {
    src: string;
    controller: AbortController;
    master?: ReturnType<typeof readMaster>;
    dash?: ReturnType<typeof readDash>;
    timer: ReturnType<typeof setTimeout>;
  };
  let prepared: Prepared | undefined;
  function discardChannel() {
    if (!prepared) return;
    clearTimeout(prepared.timer);
    prepared.controller.abort();
    prepared.dash?.abort();
    prepared = undefined;
  }

  async function prepareChannel(source: PlayerSource) {
    if (destroyed) throw new Error('Player has been destroyed');
    discardChannel();
    const network = (navigator as any).connection;
    if (document.hidden || network?.saveData || ['slow-2g', '2g', '3g'].includes(network?.effectiveType)) return;
    const format = source.type && source.type !== 'auto' ? source.type : detectSourceType(source.src, source.mimeType);
    if (format !== 'hls' && format !== 'dash') return;
    const ready = ensureEngineRegistered(source);
    if (source.drm || source.preroll || config.performance?.manifestFastPath === false || typeof fetch === 'undefined') return ready;
    const controller = new AbortController();
    prepared = { src: source.src, controller, timer: setTimeout(discardChannel, 5000) };
    if (format === 'hls') {
      prepared.master = readMaster(source.src, controller.signal, () => {}).then(data =>
        data?.text.includes('#EXT-X-STREAM-INF:') ? data : null);
    } else {
      prepared.dash = readDash(source.src, 0, false);
    }
    await Promise.all([ready, prepared.master, prepared.dash?.manifest]);
  }

  const loadSource = async (source: PlayerSource) => {
    if (destroyed) throw new Error('Player has been destroyed');
    const current = ++request;
    frameObserverCleanup?.();
    metricsCollector.resetForNewSource();
    metricsCollector.onSourceLoadRequested();
    const removeWarmup = warmSourceOrigin(source.src);
    cancelMaster?.();
    const format = source.type && source.type !== 'auto' ? source.type : detectSourceType(source.src, source.mimeType);
    const registration = ensureEngineRegistered(source);
    const hints: Array<() => void> = [];
    let loaded = false;
    const warm = prepared?.src === source.src && !source.drm && !source.preroll &&
      !(navigator as any).connection?.saveData && (format === 'hls' ? prepared.master : format === 'dash' && prepared.dash)
      ? prepared : undefined;
    if (warm) {
      clearTimeout(warm.timer);
      prepared = undefined;
    } else discardChannel();
    const controller = warm?.controller ?? new AbortController();
    let expiry: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {
      clearTimeout(expiry);
      controller.abort();
      while (hints.length) hints.pop()?.();
      if (cancelMaster === stop) {
        masters.delete(source);
        manifests.get(source)?.abort();
        manifests.delete(source);
        cancelMaster = undefined;
      }
    };
    cancelMaster = stop;
    // Fetch the master playlist while the engine loads. Variant hints target the lowest
    // rendition, so only send them when playback starts there.
    const early = config.performance?.manifestFastPath !== false && !source.drm
      && !(navigator as any).connection?.saveData && typeof fetch !== 'undefined';
    if (format === 'dash' && early) {
      const profile = config.abr?.startupProfile;
      manifests.set(source, warm?.dash ?? readDash(source.src, profile === 'fast' ? 350000 : profile === 'quality' ? 1400000 : 800000,
        config.performance?.firstSegmentPrefetch !== false));
    } else if (format === 'hls' && early) {
      masters.set(source, warm?.master ?? readMaster(source.src, controller.signal, url => {
        if (config.performance?.startupMode === 'fast-first-frame') hints.push(injectManifestPreload(url));
      }, config.performance?.firstSegmentPrefetch !== false && !document.hidden &&
        !['slow-2g', '2g', '3g'].includes((navigator as any).connection?.effectiveType)));
    } else if (format === 'hls' || format === 'dash') {
      hints.push(injectManifestPreload(source.src));
    }
    try {
      await registration;
      if (!destroyed && current === request) await core.load(source);
      loaded = true;
    } finally {
      removeWarmup();
      // HLS resolves on master parsing, before its child playlists have arrived.
      // Bound their lifetime and still cancel immediately on switch or destroy.
      if (loaded && format === 'hls' && masters.has(source) && current === request && !destroyed) {
        expiry = setTimeout(stop, 5000);
      } else if (!loaded || format !== 'dash') stop();
    }
  };
  const load = (source: PlayerSource) => {
    ++playIntent;
    const loading = loadSource(source);
    pendingLoad = loading;
    const clear = () => { if (pendingLoad === loading) pendingLoad = null; };
    void loading.then(clear, clear);
    return loading;
  };
  if (config.source) void load(config.source).catch(error => console.error('Autoload failed', error));

  async function requestPlay(fromControls: boolean) {
    const intent = ++playIntent;
    metricsCollector.onPlayCalled();
    if (pendingLoad) await pendingLoad;
    if (destroyed || intent !== playIntent) return;
    const perf = config.performance;
    // The browser already waits for playable data. Only hold play() for a cushion the app asked for.
    const immediate = perf?.startupBufferSeconds !== undefined
      ? perf.startupBufferSeconds === 0
      : perf?.startupStrategy !== 'safe' && perf?.startupStrategy !== 'balanced';
    // Preserve direct user gestures for native playback and browser autoplay policies.
    if (!fromControls && !immediate && core.getState().currentTime === 0) await waitForStartupGate();
    if (destroyed || intent !== playIntent) return;
    return core.play();
  }

  const instance: PlayerInstance = {
    load,
    prepareChannel,
    switchChannel: source => {
      load({ ...source, autoplay: false });
      return requestPlay(false);
    },
    previewSeek: time => { if (config.performance?.seekPrefetch) core.previewSeek(time); },
    play: () => requestPlay(false),
    pause: () => { ++playIntent; core.pause(); },
    destroy: async () => {
      if (destroyed) {
        return;
      }
      destroyed = true;
      discardChannel();
      cancelMaster?.();
      media?.removeEventListener('loadedmetadata', metadata);
      media?.removeEventListener('loadeddata', data);
      if (ui) ui.destroy();
      if (keyboard) keyboard.destroy();
      if (analyticsObserver) analyticsObserver.destroy();
      if (devtools) devtools.destroy();
      frameObserverCleanup?.();
      await core.destroy();
      headlessVideo?.remove();
      mountedTargets.delete(containerEl);
    },
    seek: (time: number) => core.seek(time),
    setVolume: (volume: number) => core.setVolume(volume),
    setMuted: (muted: boolean) => core.setMuted(muted),
    setPlaybackRate: (rate: number) => core.setPlaybackRate(rate),
    setIcons: icons => ui?.setIcons(icons),
    setToolbar: toolbar => ui?.setToolbar(toolbar),
    setTheme: (theme: any) => {
      if (features) features.applyTheme(containerEl.querySelector('.flux-player-wrapper') || containerEl, theme);
    },
    setQuality: (level: any) => core.setQuality(level),
    setSubtitle: (trackId: any) => core.setSubtitle(trackId),
    setAudioTrack: (trackId: any) => core.setAudioTrack(trackId),
    getState: () => core.getState(),
    getStats: () => core.getStats(),
    getStartupMetrics: () => metricsCollector.getStartupMetrics(),
    printStartupReport: () => metricsCollector.printStartupReport(),
    on: (event: string, cb: (...args: any[]) => void) => core.on(event, cb)
  };

  instance.setDevtoolsVisible = (visible: boolean) => {
    devtools?.setVisible(visible);
  };

  instance.isDevtoolsVisible = () => {
    return devtools?.isVisible() ?? false;
  };

  instance.getSessionTrace = () => {
    const analyticsTrace = analyticsObserver?.getSessionTrace() ?? [];
    const perfTrace = metricsCollector.getSessionTrace();
    return [...analyticsTrace, ...perfTrace].sort((a, b) => a.at - b.at);
  };

  core.on('telemetry', (payload: any) => {
    metricsCollector.onTelemetry(payload?.name || 'telemetry', payload?.at || Date.now(), payload?.data);
  });

  core.on('waiting', () => {
    metricsCollector.onWaiting();
  });

  core.on('playback_requested', () => metricsCollector.onPlayCalled());

  core.on('play', () => {
    installFirstFrameObserver();
    metricsCollector.onPlayCalled();
  });

  core.on('playing', () => {
    metricsCollector.onPlaying();
  });

  core.on('error', (error: any) => {
    metricsCollector.onError(error);
  });

  return instance;
}

import { trialOrder } from './utils/order';
import { createAdapter } from './adapters';
import {
  BenchmarkExecutionConfig,
  BenchmarkPlayer,
  BenchmarkRunResult,
  BenchmarkRunStartup
} from './adapters/types';
import { scenarioToSource } from './scenarios';
import { readEnvironment } from './utils/env';
import { BrowserMetricsCollector } from './utils/metrics';

const wait = (ms: number) => new Promise<void>((resolve) => window.setTimeout(resolve, ms));

const cpuBurn = (durationMs: number): Promise<void> => {
  return new Promise((resolve) => {
    const end = performance.now() + durationMs;
    const chunk = () => {
      const loopEnd = performance.now() + 18;
      while (performance.now() < loopEnd) {
        Math.sqrt(Math.random() * 1000);
      }
      if (performance.now() < end) {
        window.setTimeout(chunk, 4);
      } else {
        resolve();
      }
    };
    chunk();
  });
};

export const runBenchmarkSuite = async (
  config: BenchmarkExecutionConfig,
  host: HTMLElement,
  onProgress?: (message: string) => void
): Promise<BenchmarkRunResult[]> => {
  const source = scenarioToSource[config.scenario];
  const results: BenchmarkRunResult[] = [];
  const orderSeed = config.orderSeed ?? crypto.getRandomValues(new Uint32Array(1))[0];
  if (config.studioDiagnostic && (config.players.length !== 1 || config.players[0] !== 'flux')) {
    throw new Error('Studio settings are for single-player diagnostics only');
  }

  const players = config.players.filter(player => {
    if (player === 'hls.js') return source.typeHint === 'hls';
    if (player === 'dash.js') return source.typeHint === 'dash';
    if (player === 'native') return !!document.createElement('video').canPlayType(
      source.typeHint === 'hls' ? 'application/vnd.apple.mpegurl' :
        source.typeHint === 'dash' ? 'application/dash+xml' : 'video/mp4');
    return true;
  });
  if (!players.length) throw new Error('No selected player supports this source');
  for (let iteration = 1; iteration <= config.iterations; iteration += 1) {
    const order = trialOrder(players, iteration - 1, orderSeed);
    for (let index = 0; index < players.length; index++) {
      const player = order[index];
      const runId = `${config.scenario}-${player}-${Date.now()}-${iteration}`;
      onProgress?.(`Running ${player} | ${config.scenario} | iteration ${iteration}/${config.iterations}`);

      let hidden = document.hidden;
      const observeVisibility = () => { hidden ||= document.hidden; };
      document.addEventListener('visibilitychange', observeVisibility);
      const protocol = config.studioDiagnostic ? 'studio-diagnostic' : 'defaults-v2';
      const startedAt = performance.timeOrigin + performance.now();
      const startupBase: BenchmarkRunStartup = {
        player_created_at: startedAt,
        source_load_requested_at: null,
        manifest_request_started_at: null,
        manifest_received_at: null,
        manifest_parse_started_at: null,
        manifest_parse_completed_at: null,
        first_segment_request_started_at: null,
        first_segment_received_at: null,
        first_append_completed_at: null,
        play_called_at: null,
        first_frame_at: null,
        startup_completed_at: null
      };

      const collector = new BrowserMetricsCollector(startedAt);
      collector.start();

      let timer = 0;
      const timeout = new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('Startup exceeded 30 seconds')), 30000);
      });
      startupBase.source_load_requested_at = startedAt;
      const adapter = createAdapter(player as BenchmarkPlayer, config.studioDiagnostic);
      try {
        const setup = adapter.setup(host, source);

        // Some SDKs create their media element asynchronously.
        if (!adapter.getVideoElement()) await Promise.race([setup, timeout]);
        const video = adapter.getVideoElement();
        if (!video) {
          throw new Error(`Adapter ${player} did not provide a video element`);
        }

        const frameMethod = 'requestVideoFrameCallback' in HTMLVideoElement.prototype ? 'callback' : 'clock';
        let playingMs: number | undefined;
        video.addEventListener('playing', () => {
          playingMs = performance.timeOrigin + performance.now() - startedAt;
        }, { once: true });
        let metadataMs: number | undefined;
        let loadedDataMs: number | undefined;
        video.addEventListener('loadedmetadata', () => {
          metadataMs = performance.timeOrigin + performance.now() - startedAt;
        }, { once: true });
        video.addEventListener('loadeddata', () => {
          loadedDataMs = performance.timeOrigin + performance.now() - startedAt;
        }, { once: true });
        let firstFrameAt: number | null = null;
        collector.attachVideo(video, () => firstFrameAt);

        const first = collector.waitForFirstFrame(video, 30000).then(at => {
          firstFrameAt = at;
          return video.videoHeight;
        });
        const play = setup.then(() => {
          if (!timer) return;
          startupBase.play_called_at = performance.timeOrigin + performance.now();
          return adapter.play();
        });
        const [initialHeight] = await Promise.race([Promise.all([first, play]), timeout]);
        window.clearTimeout(timer);
        startupBase.first_frame_at = firstFrameAt;
        startupBase.startup_completed_at = firstFrameAt;

        const initialTime = video.currentTime;
        const shouldBurnCpu = config.scenario === 'cpu-pressure';
        if (shouldBurnCpu) {
          await Promise.all([
            wait(config.playbackWindowMs),
            cpuBurn(config.playbackWindowMs)
          ]);
        } else {
          await wait(config.playbackWindowMs);
        }

        const advancedSeconds = video.currentTime - initialTime;
        const startup = collector.buildStartup(startupBase);
        const finalized = collector.finalize(startup.first_frame_at);

        results.push({
          player, initialHeight, metadataMs, loadedDataMs, playbackWindowMs: config.playbackWindowMs,
          metadataToFrameMs: metadataMs === undefined || firstFrameAt === null
            ? undefined : firstFrameAt - startedAt - metadataMs,
          scenario: config.scenario,
          source: source.src,
          runId,
          iteration,
          cacheMode: config.cacheMode,
          networkProfile: config.networkProfile,
          startedAt,
          endedAt: Date.now(),
          startup,
          playback: finalized.playback,
          protocol, orderSeed, slot: index, hidden, frameMethod, playingMs, advancedSeconds,
          mainThread: finalized.mainThread,
          diagnostics: {
            ...(adapter.getDiagnostics?.() ?? {}),
            engineStartup: adapter.getStartupMetrics?.(),
            sessionTrace: adapter.getSessionTrace?.() ?? []
          },
          environment: readEnvironment(config.networkProfile, config.cacheMode)
        });
      } catch (error) {
        results.push({
          player, scenario: config.scenario, source: source.src, runId, iteration,
          cacheMode: config.cacheMode, networkProfile: config.networkProfile,
          startedAt, endedAt: Date.now(), startup: startupBase, playbackWindowMs: config.playbackWindowMs,
          hidden, orderSeed, slot: index, protocol,
          failure: player === 'bitmovin' ? 'SDK playback failed' : String(error),
          ...collector.finalize(null), environment: readEnvironment(config.networkProfile, config.cacheMode)
        });
      } finally {
        window.clearTimeout(timer);
        timer = 0;
        document.removeEventListener('visibilitychange', observeVisibility);
        await adapter.destroy();
        host.innerHTML = '';
      }
    }
  }

  return results;
};

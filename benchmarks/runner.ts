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

const extractFluxStartup = (startup: Record<string, unknown> | null): Partial<BenchmarkRunStartup> => {
  if (!startup) return {};
  const num = (key: string): number | null => {
    const value = startup[key];
    return typeof value === 'number' ? value : null;
  };

  return {
    player_created_at: num('playerCreatedAt') ?? Date.now(),
    source_load_requested_at: num('sourceLoadRequestedAt'),
    manifest_request_started_at: num('manifestRequestStartedAt'),
    manifest_received_at: num('manifestReceivedAt'),
    manifest_parse_started_at: num('manifestParseStartedAt'),
    manifest_parse_completed_at: num('manifestParseCompletedAt'),
    first_segment_request_started_at: num('firstSegmentRequestStartedAt'),
    first_segment_received_at: num('firstSegmentReceivedAt'),
    first_append_completed_at: num('firstAppendCompletedAt'),
    play_called_at: num('playCalledAt'),
    first_frame_at: num('firstFrameAt'),
    startup_completed_at: num('startupCompletedAt')
  };
};

export const runBenchmarkSuite = async (
  config: BenchmarkExecutionConfig,
  host: HTMLElement,
  onProgress?: (message: string) => void
): Promise<BenchmarkRunResult[]> => {
  const source = scenarioToSource[config.scenario];
  const results: BenchmarkRunResult[] = [];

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
    for (let index = 0; index < players.length; index++) {
      const player = players[(index + iteration - 1) % players.length];
      const runId = `${config.scenario}-${player}-${Date.now()}-${iteration}`;
      onProgress?.(`Running ${player} | ${config.scenario} | iteration ${iteration}/${config.iterations}`);

      const adapter = createAdapter(player as BenchmarkPlayer);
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
      try {
        startupBase.source_load_requested_at = performance.timeOrigin + performance.now();

        const setup = adapter.setup(host, source);

        // Some SDKs create their media element asynchronously.
        if (!adapter.getVideoElement()) await Promise.race([setup, timeout]);
        const video = adapter.getVideoElement();
        if (!video) {
          throw new Error(`Adapter ${player} did not provide a video element`);
        }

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

        const shouldBurnCpu = config.scenario === 'cpu-pressure';
        if (shouldBurnCpu) {
          await Promise.all([
            wait(config.playbackWindowMs),
            cpuBurn(config.playbackWindowMs)
          ]);
        } else {
          await wait(config.playbackWindowMs);
        }

        const fluxStartup = extractFluxStartup(adapter.getStartupMetrics?.() ?? null);
        const startup = collector.buildStartup({
          ...startupBase,
          ...fluxStartup,
          player_created_at: startupBase.player_created_at,
          source_load_requested_at: startupBase.source_load_requested_at,
          play_called_at: startupBase.play_called_at,
          first_frame_at: startupBase.first_frame_at,
          startup_completed_at: startupBase.startup_completed_at
        });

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
          playback: {
            ...finalized.playback,
            bitrate_over_time:
              player === 'flux' && Array.isArray((adapter.getStartupMetrics?.() as any)?.bitrateOverTime)
                ? (((adapter.getStartupMetrics?.() as any)?.bitrateOverTime as any[]) || [])
                    .filter((row) => typeof row?.at === 'number' && typeof row?.bitrate === 'number')
                    .map((row) => ({ at: row.at, bitrate: row.bitrate }))
                : finalized.playback.bitrate_over_time
          },
          mainThread: finalized.mainThread,
          diagnostics: {
            ...(adapter.getDiagnostics?.() ?? {}),
            sessionTrace: adapter.getSessionTrace?.() ?? []
          },
          environment: readEnvironment(config.networkProfile, config.cacheMode)
        });
      } catch (error) {
        results.push({
          player, scenario: config.scenario, source: source.src, runId, iteration,
          cacheMode: config.cacheMode, networkProfile: config.networkProfile,
          startedAt, endedAt: Date.now(), startup: startupBase, playbackWindowMs: config.playbackWindowMs,
          failure: player === 'bitmovin' ? 'SDK playback failed' : String(error),
          ...collector.finalize(null), environment: readEnvironment(config.networkProfile, config.cacheMode)
        });
      } finally {
        window.clearTimeout(timer);
        timer = 0;
        await adapter.destroy();
        host.innerHTML = '';
      }
    }
  }

  return results;
};

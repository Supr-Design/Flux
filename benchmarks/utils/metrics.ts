import {
  BenchmarkRunMainThread,
  BenchmarkRunPlayback,
  BenchmarkRunStartup
} from '../adapters/types';

const manifestRegex = /\.m3u8($|\?)|\.mpd($|\?)/i;
const segmentRegex = /\.mp4($|\?)|\.m4s($|\?)|\.ts($|\?)|seg-|chunk-|fragment/i;

const nowMs = () => performance.timeOrigin + performance.now();
const delta = (from: number | null, to: number | null): number | undefined => {
  if (typeof from !== 'number' || typeof to !== 'number') return undefined;
  return to - from;
};

type ResourcePoint = {
  start: number | null;
  end: number | null;
};

export class BrowserMetricsCollector {
  private startedAtAbs: number;
  private stopped = false;
  private longTasks: PerformanceEntry[] = [];
  private resources: PerformanceResourceTiming[] = [];
  private waitingSince: number | null = null;
  private firstRebufferAt: number | null = null;
  private playback: BenchmarkRunPlayback = {
    total_rebuffer_count: 0,
    total_rebuffer_duration: 0,
    time_to_first_rebuffer: null,
    dropped_video_frames: null,
    total_video_frames: null,
    corrupted_video_frames: null,
    current_quality_over_time: [],
    bitrate_over_time: []
  };
  private qualityTimer: number | null = null;
  private cleanupVideo: Array<() => void> = [];
  private longTaskObserver?: PerformanceObserver;
  private resourceObserver?: PerformanceObserver;

  constructor(startedAtAbs: number) {
    this.startedAtAbs = startedAtAbs;
  }

  start(): void {
    if ('PerformanceObserver' in window) {
      if ((PerformanceObserver as any).supportedEntryTypes?.includes('longtask')) {
        this.longTaskObserver = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            if (performance.timeOrigin + entry.startTime >= this.startedAtAbs && !this.stopped) {
              this.longTasks.push(entry);
            }
          }
        });
        this.longTaskObserver.observe({ type: 'longtask', buffered: true });
      }

      if ((PerformanceObserver as any).supportedEntryTypes?.includes('resource')) {
        this.resourceObserver = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const resource = entry as PerformanceResourceTiming;
            if (performance.timeOrigin + resource.startTime >= this.startedAtAbs && !this.stopped) {
              this.resources.push(resource);
            }
          }
        });
        this.resourceObserver.observe({ type: 'resource', buffered: true });
      }
    }
  }

  attachVideo(video: HTMLVideoElement, firstFrameAtRef: () => number | null): void {
    const onWaiting = () => {
      if (firstFrameAtRef() === null || video.seeking || this.waitingSince !== null) return;
      this.waitingSince = nowMs();
      this.playback.total_rebuffer_count += 1;
      if (this.firstRebufferAt === null && firstFrameAtRef() !== null) {
        this.firstRebufferAt = this.waitingSince;
      }
    };

    const onPlaying = () => {
      if (this.waitingSince === null) return;
      const duration = nowMs() - this.waitingSince;
      this.playback.total_rebuffer_duration += Math.max(0, duration);
      this.waitingSince = null;
    };

    video.addEventListener('waiting', onWaiting);
    video.addEventListener('playing', onPlaying);
    this.cleanupVideo.push(() => video.removeEventListener('waiting', onWaiting));
    this.cleanupVideo.push(() => video.removeEventListener('playing', onPlaying));

    this.qualityTimer = window.setInterval(() => {
      const at = nowMs();
      this.playback.current_quality_over_time.push({
        at,
        level: video.videoHeight ? `${video.videoHeight}p` : 'unknown'
      });

      const quality = video.getVideoPlaybackQuality?.();
      if (quality) {
        this.playback.dropped_video_frames = quality.droppedVideoFrames ?? null;
        this.playback.total_video_frames = quality.totalVideoFrames ?? null;
        this.playback.corrupted_video_frames = (quality as any).corruptedVideoFrames ?? null;
      }
    }, 500);
  }

  async waitForFirstFrame(video: HTMLVideoElement, timeoutMs: number): Promise<number> {
    const start = Date.now();

    if ('requestVideoFrameCallback' in HTMLVideoElement.prototype) {
      return await new Promise<number>((resolve, reject) => {
        const timer = window.setTimeout(() => {
          reject(new Error('Timed out waiting for requestVideoFrameCallback'));
        }, timeoutMs);

        video.requestVideoFrameCallback(() => {
          window.clearTimeout(timer);
          resolve(nowMs());
        });
      });
    }

    return await new Promise<number>((resolve, reject) => {
      const timeout = window.setTimeout(() => {
        cleanup();
        reject(new Error('Timed out waiting for first frame fallback'));
      }, timeoutMs);

      const onPlayable = () => {
        if (video.readyState >= 2 && video.currentTime > 0) {
          cleanup();
          resolve(nowMs());
        }
      };

      const onTick = () => {
        if (Date.now() - start > timeoutMs) {
          cleanup();
          reject(new Error('Timed out waiting for first frame tick fallback'));
          return;
        }
        onPlayable();
        if (video.readyState < 2) {
          window.requestAnimationFrame(onTick);
        }
      };

      const cleanup = () => {
        window.clearTimeout(timeout);
        video.removeEventListener('timeupdate', onPlayable);
        video.removeEventListener('playing', onPlayable);
      };

      video.addEventListener('timeupdate', onPlayable);
      video.addEventListener('playing', onPlayable);
      window.requestAnimationFrame(onTick);
    });
  }

  buildStartup(partial: BenchmarkRunStartup): BenchmarkRunStartup {
    const resourceManifest = this.pickResource(manifestRegex);
    const resourceSegment = this.pickResource(segmentRegex);

    const startup: BenchmarkRunStartup = {
      ...partial,
      manifest_request_started_at: partial.manifest_request_started_at ?? resourceManifest.start,
      manifest_received_at: partial.manifest_received_at ?? resourceManifest.end,
      first_segment_request_started_at: partial.first_segment_request_started_at ?? resourceSegment.start,
      first_segment_received_at: partial.first_segment_received_at ?? resourceSegment.end
    };

    startup.manifestFetchMs = delta(startup.manifest_request_started_at, startup.manifest_received_at);

    startup.manifestParseMs = delta(startup.manifest_parse_started_at, startup.manifest_parse_completed_at);

    startup.firstSegmentMs = delta(startup.first_segment_request_started_at, startup.first_segment_received_at);

    startup.totalLoadToFirstFrameMs = delta(startup.source_load_requested_at, startup.first_frame_at);
    startup.playCallToFirstFrameMs = delta(startup.play_called_at, startup.first_frame_at);
    startup.manifestToFirstFrameMs = delta(startup.manifest_received_at, startup.first_frame_at);

    // Keep legacy fields for compatibility, but make them unambiguous: end-to-end startup.
    startup.timeToFirstFrameMs = startup.totalLoadToFirstFrameMs;
    startup.startupCompleteMs =
      delta(startup.source_load_requested_at, startup.startup_completed_at)
      ?? startup.totalLoadToFirstFrameMs;

    return startup;
  }

  finalize(firstFrameAt: number | null): {
    playback: BenchmarkRunPlayback;
    mainThread: BenchmarkRunMainThread;
  } {
    this.stopped = true;
    this.longTaskObserver?.disconnect();
    this.resourceObserver?.disconnect();

    if (this.waitingSince !== null) {
      this.playback.total_rebuffer_duration += Math.max(0, nowMs() - this.waitingSince);
      this.waitingSince = null;
    }

    if (this.qualityTimer !== null) {
      window.clearInterval(this.qualityTimer);
      this.qualityTimer = null;
    }

    for (const clean of this.cleanupVideo) {
      clean();
    }
    this.cleanupVideo = [];

    if (this.firstRebufferAt !== null && firstFrameAt !== null) {
      this.playback.time_to_first_rebuffer = this.firstRebufferAt - firstFrameAt;
    }

    const longTaskDurations = this.longTasks.map((entry) => entry.duration);

    return {
      playback: this.playback,
      mainThread: {
        long_task_count: longTaskDurations.length,
        long_task_total_duration: longTaskDurations.reduce((acc, value) => acc + value, 0),
        largest_long_task_duration: longTaskDurations.length > 0 ? Math.max(...longTaskDurations) : 0
      }
    };
  }

  private pickResource(pattern: RegExp): ResourcePoint {
    const matches = this.resources.filter((entry) => pattern.test(entry.name));
    if (matches.length === 0) {
      return { start: null, end: null };
    }

    const first = matches.reduce((acc, entry) => (entry.startTime < acc.startTime ? entry : acc));
    return {
      start: performance.timeOrigin + first.startTime,
      end: performance.timeOrigin + first.responseEnd
    };
  }
}

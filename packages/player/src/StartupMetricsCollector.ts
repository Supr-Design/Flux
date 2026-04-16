import { SessionTraceEvent, StartupMetrics } from '@flux/core';

const now = () => Date.now();

type StartupMetricKey = Exclude<
  keyof StartupMetrics,
  | 'playerCreatedAt'
  | 'startupDurationMs'
  | 'totalRebufferCount'
  | 'totalRebufferDurationMs'
  | 'retryEvents'
  | 'errorEvents'
  | 'bitrateOverTime'
  | 'startupStallCount'
  | 'startupStallMs'
  | 'sourceLoadToFirstFrameMs'
  | 'playToFirstFrameMs'
  | 'manifestToFirstFrameMs'
>;

export class StartupMetricsCollector {
  private startedAt = now();
  private waitingStartedAt: number | null = null;
  private startupStallStartedAt: number | null = null;
  private awaitingFirstFrameAfterPlay = false;
  private seenTelemetry = new Set<string>();

  private startup: StartupMetrics = this.createStartup(this.startedAt);

  private sessionTrace: SessionTraceEvent[] = [];

  private createStartup(createdAt: number): StartupMetrics {
    return {
      playerCreatedAt: createdAt,
      sourceLoadRequestedAt: null,
      manifestRequestStartedAt: null,
      manifestReceivedAt: null,
      manifestParseStartedAt: null,
      manifestParseCompletedAt: null,
      firstSegmentRequestStartedAt: null,
      firstSegmentReceivedAt: null,
      firstAppendCompletedAt: null,
      playCalledAt: null,
      firstFrameAt: null,
      startupCompletedAt: null,
      startupDurationMs: null,
      sourceLoadToFirstFrameMs: null,
      playToFirstFrameMs: null,
      manifestToFirstFrameMs: null,
      totalRebufferCount: 0,
      totalRebufferDurationMs: 0,
      startupStallCount: 0,
      startupStallMs: 0,
      retryEvents: 0,
      errorEvents: 0,
      bitrateOverTime: []
    };
  }

  resetForNewSource(): void {
    this.startedAt = now();
    this.waitingStartedAt = null;
    this.startupStallStartedAt = null;
    this.awaitingFirstFrameAfterPlay = false;
    this.seenTelemetry.clear();
    this.startup = this.createStartup(this.startedAt);
    this.sessionTrace = [];
  }

  mark(name: StartupMetricKey, at: number = now()): void {
    const current = this.startup[name];
    if (current === null) {
      this.startup[name] = at as never;
    }
  }

  onSourceLoadRequested(): void {
    this.mark('sourceLoadRequestedAt');
    this.pushTrace('source_load_requested', 'lifecycle', undefined);
  }

  onPlayCalled(): void {
    if (this.startup.playCalledAt !== null) {
      return;
    }
    this.mark('playCalledAt');
    this.awaitingFirstFrameAfterPlay = true;
    this.pushTrace('play_called', 'playback', undefined);
  }

  onFirstFrame(): void {
    if (!this.awaitingFirstFrameAfterPlay) {
      return;
    }
    if (this.startup.firstFrameAt !== null) {
      return;
    }
    this.mark('firstFrameAt');
    if (this.startup.playCalledAt !== null && this.startup.firstFrameAt !== null && this.startup.startupCompletedAt === null) {
      this.finalizeStartup(this.startup.firstFrameAt);
    }
  }

  private finalizeStartup(at: number): void {
    if (this.startup.startupCompletedAt !== null) {
      return;
    }

    this.startup.startupCompletedAt = at;
    const playStart = this.startup.playCalledAt;

    if (playStart !== null) {
      if (at < playStart) {
        return;
      }
      this.startup.startupDurationMs = at - playStart;
    } else {
      const sourceStart = this.startup.sourceLoadRequestedAt ?? this.startedAt;
      if (at < sourceStart) {
        return;
      }
      this.startup.startupDurationMs = at - sourceStart;
    }

    this.awaitingFirstFrameAfterPlay = false;
    this.pushTrace('startup_completed', 'lifecycle', { startupDurationMs: this.startup.startupDurationMs });
  }

  onWaiting(): void {
    // Only track one stall at a time.
    if (this.waitingStartedAt !== null || this.startupStallStartedAt !== null) {
      return;
    }
    const t = now();
    if (this.startup.firstFrameAt === null) {
      // Pre-first-frame: browser stalling while buffering during startup.
      // This is expected and must NOT be counted as a user-visible rebuffer.
      this.startupStallStartedAt = t;
      this.startup.startupStallCount += 1;
      this.pushTrace('startup_stall_start', 'qoe', { startupStallCount: this.startup.startupStallCount });
    } else {
      // Post-first-frame: genuine mid-playback rebuffer.
      this.waitingStartedAt = t;
      this.startup.totalRebufferCount += 1;
      this.pushTrace('rebuffer_start', 'qoe', { totalRebufferCount: this.startup.totalRebufferCount });
    }
  }

  onPlaying(): void {
    if (this.startupStallStartedAt !== null) {
      this.startup.startupStallMs += now() - this.startupStallStartedAt;
      this.startupStallStartedAt = null;
      this.pushTrace('startup_stall_end', 'qoe', { startupStallMs: this.startup.startupStallMs });
    }
    if (this.waitingStartedAt !== null) {
      const duration = now() - this.waitingStartedAt;
      this.startup.totalRebufferDurationMs += duration;
      this.waitingStartedAt = null;
      this.pushTrace('rebuffer_end', 'qoe', {
        totalRebufferDurationMs: this.startup.totalRebufferDurationMs
      });
    }
    // Fallback path only while we're waiting for the post-play first frame.
    if (this.awaitingFirstFrameAfterPlay && this.startup.firstFrameAt === null) {
      this.onFirstFrame();
    }
  }

  onTelemetry(name: string, at: number = now(), data?: any): void {
    const startupMap: Record<string, StartupMetricKey> = {
      manifest_request_started: 'manifestRequestStartedAt',
      manifest_received: 'manifestReceivedAt',
      manifest_parse_started: 'manifestParseStartedAt',
      manifest_parse_completed: 'manifestParseCompletedAt',
      first_segment_request_started: 'firstSegmentRequestStartedAt',
      first_segment_received: 'firstSegmentReceivedAt',
      first_append_completed: 'firstAppendCompletedAt'
    };

    const startupKey = startupMap[name];
    if (startupKey && !this.seenTelemetry.has(name)) {
      this.seenTelemetry.add(name);
      this.mark(startupKey, at);
    }

    if (typeof data?.bitrate === 'number' && Number.isFinite(data.bitrate)) {
      this.startup.bitrateOverTime.push({ at, bitrate: data.bitrate });
    }

    if (name.toLowerCase().includes('retry')) {
      this.startup.retryEvents += 1;
    }

    this.pushTrace(name, 'lifecycle', data);
  }

  onError(error: any): void {
    this.startup.errorEvents += 1;
    this.pushTrace('error', 'error', error);
  }

  getStartupMetrics(): StartupMetrics {
    const s = this.startup;
    const diff = (a: number | null, b: number | null): number | null =>
      a !== null && b !== null ? a - b : null;

    return {
      ...s,
      sourceLoadToFirstFrameMs: diff(s.firstFrameAt, s.sourceLoadRequestedAt),
      playToFirstFrameMs:       diff(s.firstFrameAt, s.playCalledAt),
      manifestToFirstFrameMs:   diff(s.firstFrameAt, s.manifestReceivedAt),
      startupStallCount: s.startupStallCount,
      startupStallMs: s.startupStallMs,
      bitrateOverTime: [...s.bitrateOverTime]
    };
  }

  getSessionTrace(): SessionTraceEvent[] {
    return [...this.sessionTrace];
  }

  printStartupReport(): void {
    const m = this.getStartupMetrics();
    const ms = (v: number | null) => (v === null ? 'n/a' : `${Math.round(v)}ms`);
    const fromCreated = (t: number | null) => (t === null ? null : t - m.playerCreatedAt);

    console.group('[Flux] Startup Report');
    console.table({
      startupDuration: ms(m.startupDurationMs),
      manifestRequestToReceived: ms(
        m.manifestRequestStartedAt && m.manifestReceivedAt
          ? m.manifestReceivedAt - m.manifestRequestStartedAt
          : null
      ),
      parseDuration: ms(
        m.manifestParseStartedAt && m.manifestParseCompletedAt
          ? m.manifestParseCompletedAt - m.manifestParseStartedAt
          : null
      ),
      firstSegmentNetwork: ms(
        m.firstSegmentRequestStartedAt && m.firstSegmentReceivedAt
          ? m.firstSegmentReceivedAt - m.firstSegmentRequestStartedAt
          : null
      ),
      firstAppendToFrame: ms(
        m.firstAppendCompletedAt && m.firstFrameAt
          ? m.firstFrameAt - m.firstAppendCompletedAt
          : null
      ),
      rebufferCount: m.totalRebufferCount,
      rebufferDuration: ms(m.totalRebufferDurationMs),
      retryEvents: m.retryEvents,
      errorEvents: m.errorEvents
    });
    console.log('Timeline (ms from player create):', {
      sourceLoadRequested: fromCreated(m.sourceLoadRequestedAt),
      manifestRequestStarted: fromCreated(m.manifestRequestStartedAt),
      manifestReceived: fromCreated(m.manifestReceivedAt),
      manifestParseStarted: fromCreated(m.manifestParseStartedAt),
      manifestParseCompleted: fromCreated(m.manifestParseCompletedAt),
      firstSegmentRequestStarted: fromCreated(m.firstSegmentRequestStartedAt),
      firstSegmentReceived: fromCreated(m.firstSegmentReceivedAt),
      firstAppendCompleted: fromCreated(m.firstAppendCompletedAt),
      playCalled: fromCreated(m.playCalledAt),
      firstFrame: fromCreated(m.firstFrameAt),
      startupCompleted: fromCreated(m.startupCompletedAt)
    });
    console.groupEnd();
  }

  private pushTrace(event: string, category: SessionTraceEvent['category'], payload: any): void {
    const at = now();
    this.sessionTrace.push({
      at,
      sinceStartMs: at - this.startedAt,
      event,
      category,
      payload
    });
  }
}

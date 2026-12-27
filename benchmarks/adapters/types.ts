export type BenchmarkPlayer = 'flux' | 'videojs' | 'shaka' | 'native' | 'hls.js' | 'dash.js' | 'bitmovin';

export type BenchmarkScenarioId =
  | 'mp4-progressive'
  | 'hls-vod'
  | 'hls-matched'
  | 'dash-matched'
  | 'dash-indexed'
  | 'dash-indexed-matched'
  | 'dash-vod'
  | 'hls-live'
  | 'throttled-network'
  | 'cpu-pressure';

export type BenchmarkCacheMode = 'cold' | 'warm' | 'session';

export type BenchmarkNetworkProfile = 'unthrottled' | 'fast-4g' | 'slow-4g' | 'poor';

export interface BenchmarkSource {
  key: 'mp4' | 'hlsVod' | 'dashVod' | 'hlsLive';
  src: string;
  mimeType?: string;
  typeHint?: 'mp4' | 'hls' | 'dash' | 'auto';
  live?: boolean;
}

export interface BenchmarkAdapter {
  name: string;
  setup(container: HTMLElement, source: BenchmarkSource): Promise<void>;
  play(): Promise<void>;
  destroy(): Promise<void>;
  getVideoElement(): HTMLVideoElement | null;
  getDiagnostics?(): Record<string, unknown>;
  getStartupMetrics?(): Record<string, unknown> | null;
  getSessionTrace?(): Array<Record<string, unknown>>;
}

export interface BenchmarkRunStartup {
  player_created_at: number;
  source_load_requested_at: number | null;
  manifest_request_started_at: number | null;
  manifest_received_at: number | null;
  manifest_parse_started_at: number | null;
  manifest_parse_completed_at: number | null;
  first_segment_request_started_at: number | null;
  first_segment_received_at: number | null;
  first_append_completed_at: number | null;
  play_called_at: number | null;
  first_frame_at: number | null;
  startup_completed_at: number | null;
  manifestFetchMs?: number;
  manifestParseMs?: number;
  firstSegmentMs?: number;
  /** source_load_requested_at -> first_frame_at */
  totalLoadToFirstFrameMs?: number;
  /** play_called_at -> first_frame_at */
  playCallToFirstFrameMs?: number;
  /** manifest_received_at -> first_frame_at */
  manifestToFirstFrameMs?: number;
  /** Legacy field retained for compatibility; now mirrors totalLoadToFirstFrameMs. */
  timeToFirstFrameMs?: number;
  /** Legacy field retained for compatibility; now mirrors totalLoadToFirstFrameMs. */
  startupCompleteMs?: number;
}

export interface BenchmarkRunPlayback {
  total_rebuffer_count: number;
  total_rebuffer_duration: number;
  time_to_first_rebuffer: number | null;
  dropped_video_frames: number | null;
  total_video_frames: number | null;
  corrupted_video_frames: number | null;
  current_quality_over_time: Array<{ at: number; level: string | number }>;
  bitrate_over_time: Array<{ at: number; bitrate: number }>;
}

export interface BenchmarkRunMainThread {
  long_task_count: number;
  long_task_total_duration: number;
  largest_long_task_duration: number;
}

export interface BenchmarkEnvironment {
  browser: string;
  os?: string;
  viewport: { width: number; height: number };
  networkProfile: BenchmarkNetworkProfile;
  cacheMode: BenchmarkCacheMode;
  hardwareConcurrency?: number;
  effectiveType?: string;
}

export interface BenchmarkRunResult {
  player: BenchmarkPlayer;
  scenario: BenchmarkScenarioId;
  source: string;
  runId: string;
  iteration: number;
  cacheMode: BenchmarkCacheMode;
  networkProfile: BenchmarkNetworkProfile;
  startedAt: number;
  endedAt: number;
  startup: BenchmarkRunStartup;
  playback: BenchmarkRunPlayback;
  mainThread: BenchmarkRunMainThread;
  failure?: string;
  initialHeight?: number;
  protocol?: 'defaults-v2' | 'studio-diagnostic';
  hidden?: boolean;
  orderSeed?: number;
  slot?: number;
  frameMethod?: 'callback' | 'clock';
  playingMs?: number;
  advancedSeconds?: number;
  metadataMs?: number;
  loadedDataMs?: number;
  metadataToFrameMs?: number;
  playbackWindowMs?: number;
  diagnostics?: Record<string, unknown>;
  environment: BenchmarkEnvironment;
}

export interface BenchmarkExecutionConfig {
  players: BenchmarkPlayer[];
  scenario: BenchmarkScenarioId;
  iterations: number;
  cacheMode: BenchmarkCacheMode;
  networkProfile: BenchmarkNetworkProfile;
  autoplayMuted: boolean;
  studioDiagnostic?: boolean;
  orderSeed?: number;
  playbackWindowMs: number;
}

export interface BenchmarkSummaryStats {
  count: number;
  min: number;
  max: number;
  mean: number;
  median: number;
  p90: number;
  p95: number;
  stdDev: number;
}

export interface BenchmarkComparisonRow {
  scenario: BenchmarkScenarioId;
  baseline: BenchmarkPlayer;
  fluxMedianMs: number;
  baselineMedianMs: number;
  fluxP95Ms: number;
  baselineP95Ms: number;
  fluxRebufferMean: number;
  baselineRebufferMean: number;
  fluxLongTaskMean: number;
  baselineLongTaskMean: number;
  verdict: 'WIN' | 'TIE' | 'LOSE' | 'UNRANKED';
}

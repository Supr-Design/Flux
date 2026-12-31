export type SourceType = 'auto' | 'mp4' | 'webm' | 'hls' | 'dash';

export interface PlayerSource {
  /** Prefer a codec when DASH offers parallel video tracks. Falls back to available tracks. */
  preferredVideoCodec?: 'avc' | 'hevc';
  /** Equivalent clear streams on alternate HTTPS origins, in retry order. */
  fallbackSrcs?: string[];
  /** DASH EME license endpoints. Supply short-lived client credentials at runtime. */
  drm?: Partial<Record<'com.widevine.alpha' | 'com.microsoft.playready', {
    serverURL: string;
    httpRequestHeaders?: Record<string, string>;
  }>> & { 'org.w3.clearkey'?: { clearkeys: Record<string, string> } };
  /** Direct media URL for one client-side pre-roll per source load. */
  preroll?: { src: string };
  midrolls?: { at: number; src: string }[];
  src: string;
  type?: SourceType;
  mimeType?: string;
  poster?: string;
  thumbnailVtt?: string;
  autoplay?: boolean;
  muted?: boolean;
  loop?: boolean;
  title?: string;
}

export interface SourceMetadata {
  adBreakTimes?: number[];
  src: string;
  requestedType: SourceType;
  detectedType: SourceType;
  mimeType: string | null;
  title: string | null;
  poster: string | null;
  thumbnailVtt: string | null;
}

export interface ThemeOverrideConfig {
  [key: string]: string | Record<string, string>;
}

export interface ToolbarConfig {
  hidden?: Array<'play' | 'volume' | 'settings' | 'pip' | 'fullscreen'>;
  buttons?: Array<{
    label: string;
    onClick: (player: Pick<PlayerInstance, 'getState' | 'seek' | 'setMuted'>) => void;
  }>;
}

export type PlayerIconName = 'play' | 'pause' | 'replay' | 'volume' | 'mute' | 'settings' | 'pip' | 'fullscreen' | 'fullscreenExit';
/** Image URLs for built-in controls. Unspecified icons use the default artwork. */
export type PlayerIcons = Partial<Record<PlayerIconName, string>>;

export interface UIConfig {
  icons?: PlayerIcons;
  toolbar?: ToolbarConfig;
  headless?: boolean;
  target?: string | HTMLElement;
  seekOnDrag?: boolean;
  [key: string]: any;
}

export interface AnalyticsConfig {
  adapter?: (event: string, payload: any) => void;
  [key: string]: any;
}

export interface PerformanceConfig {
  startupMode?: 'balanced' | 'fast-first-frame';
  startupStrategy?: 'aggressive' | 'balanced' | 'safe';
  startupBufferSeconds?: number;
  manifestFastPath?: boolean;
  /** Overlap HLS fMP4 initialization and first media ranges on clear VOD. On by default. */
  firstSegmentPrefetch?: boolean;
  /** Allow one predicted HLS range on timeline dwell. Off by default. */
  seekPrefetch?: boolean;
}

export interface AbrConfig {
  startupProfile?: 'fast' | 'balanced' | 'quality';
  upgradeAggression?: 'low' | 'medium' | 'high';
  rebufferSafetyBias?: 'low' | 'medium' | 'high';
}

export interface AutoInitConfig {
  enabled?: boolean;
  selector?: string;
}

export interface PlayerConfig {
  source: PlayerSource;
  theme?: string | ThemeOverrideConfig;
  ui?: UIConfig;
  analytics?: AnalyticsConfig;
  devtools?: boolean;
  performance?: PerformanceConfig;
  abr?: AbrConfig;
  autoInit?: AutoInitConfig;
}

export interface TrackModel {
  id: string;
  label: string;
  language?: string;
  selected: boolean;
  kind?: string;
}

export interface QualityModel {
  id: string | number;
  label: string;
  bitrate?: number;
  width?: number;
  height?: number;
  selected: boolean;
}

export interface PlayerStateSnapshot {
  status: 'idle' | 'loading' | 'ready' | 'playing' | 'paused' | 'buffering' | 'ended' | 'error';
  currentTime: number;
  duration: number;
  paused: boolean;
  ended: boolean;
  buffering: boolean;
  muted: boolean;
  volume: number;
  playbackRate: number;
  buffered: { start: number; end: number }[];
  selectedQuality: string | number | 'auto';
  availableQualities: QualityModel[];
  selectedSubtitle: string | null;
  availableSubtitles: TrackModel[];
  selectedAudioTrack: string;
  availableAudioTracks: TrackModel[];
  engineType: string;
  readyState: number;
  error: ErrorModel | null;
  isLive: boolean;
  isDvr: boolean;
  source: SourceMetadata | null;
}

export type PlayerStatsSnapshot = PlayerStateSnapshot;

export interface ErrorModel {
  code: string;
  message: string;
  engine: string;
  recoverable: boolean;
  originalError?: any;
}

export interface StartupReadinessSnapshot {
  mediaSourceReadyState: string | null;
  sourceBuffersUpdating: boolean | null;
  bufferAheadSeconds: number | null;
  videoReadyState: number | null;
  appendQueueDepth?: number | null;
  appendWaitActive?: boolean | null;
  appendBackpressureCount?: number | null;
  // Backward-compatible aliases.
  appendQueueBlocked?: boolean | null;
  appendCollisions?: number | null;
}

export interface SessionTraceEvent {
  at: number;
  sinceStartMs: number;
  event: string;
  category: 'lifecycle' | 'playback' | 'qoe' | 'error' | 'track';
  payload: any;
}

export interface StartupMetrics {
  playerCreatedAt: number;
  sourceLoadRequestedAt: number | null;
  manifestRequestStartedAt: number | null;
  manifestReceivedAt: number | null;
  manifestParseStartedAt: number | null;
  manifestParseCompletedAt: number | null;
  firstSegmentRequestStartedAt: number | null;
  firstSegmentReceivedAt: number | null;
  firstAppendCompletedAt: number | null;
  playCalledAt: number | null;
  firstFrameAt: number | null;
  startupCompletedAt: number | null;
  /** play() called → first frame rendered */
  startupDurationMs: number | null;
  /** source load requested → first frame rendered */
  sourceLoadToFirstFrameMs: number | null;
  /** play() called → first frame rendered (alias of startupDurationMs, always explicit) */
  playToFirstFrameMs: number | null;
  /** manifest received → first frame rendered */
  manifestToFirstFrameMs: number | null;
  totalRebufferCount: number;
  totalRebufferDurationMs: number;
  /** Stalls that occurred before the first frame — startup buffering, not rebuffers */
  startupStallCount: number;
  startupStallMs: number;
  retryEvents: number;
  errorEvents: number;
  bitrateOverTime: Array<{ at: number; bitrate: number }>;
}

export interface PlayerInstance {
  prepareChannel(source: PlayerSource): Promise<void>;
  switchChannel(source: PlayerSource): Promise<void>;
  load(source: PlayerSource): Promise<void>;
  play(): Promise<void>;
  pause(): void;
  destroy(): Promise<void>;
  previewSeek?(time: number): void;
  seek(time: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  setPlaybackRate(rate: number): void;
  setIcons(icons: PlayerIcons): void;
  setToolbar(toolbar: ToolbarConfig): void;
  setTheme(theme: string | ThemeOverrideConfig): void;
  setQuality(level: string | number | "auto"): void;
  setSubtitle(trackId: string | null): void;
  setAudioTrack(trackId: string): void;
  getState(): PlayerStateSnapshot;
  getStats(): PlayerStatsSnapshot;
  getStartupMetrics?(): StartupMetrics;
  printStartupReport?(): void;
  on(event: string, cb: (...args: any[]) => void): () => void;
  setDevtoolsVisible?(visible: boolean): void;
  isDevtoolsVisible?(): boolean;
  getSessionTrace?(): SessionTraceEvent[];
}

export interface EngineEvents {
  play: void;
  pause: void;
  playing: void;
  ended: void;
  seeked: { currentTime: number };
  timeupdate: { currentTime: number };
  durationchange: { duration: number; isLive?: boolean };
  volumechange: { volume: number; muted: boolean };
  ratechange: { playbackRate: number };
  progress: { buffered: { start: number; end: number }[] };
  qualitychange: { level: string | number | 'auto' };
  trackschange: {
    qualities: QualityModel[];
    subtitles: TrackModel[];
    audioTracks: TrackModel[];
  };
  telemetry: {
    name: string;
    at: number;
    data?: any;
  };
  error: { error: ErrorModel };
  ready: void;
  waiting: void;
}

export interface IEngine {
  readonly id: string;
  readonly isNative: boolean;
  canPlayType(type: string): boolean;
  canPlaySource(source: string): boolean;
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
  
  // Attach to physical video element
  attach(video: HTMLVideoElement): void;

  /** Optional: pre-warm the underlying library (dynamic import + any init work) before load() is called. */
  preload?(): Promise<void>;

  /** Optional: expose engine-specific startup readiness so play() can wait for stable MSE state. */
  getStartupReadiness?(): StartupReadinessSnapshot | null;
  
  on<K extends keyof EngineEvents>(event: K, cb: (payload: EngineEvents[K]) => void): () => void;
  off<K extends keyof EngineEvents>(event: K, cb: (payload: EngineEvents[K]) => void): void;
}

/** A bounded map + media request owned by one HLS load. End is exclusive. */
export interface EarlyHlsRange {
  url: string;
  end: number;
  started: number;
  control: AbortController;
  takeOwnership(): void;
  response: Promise<Response | null>;
}

/** Startup data requested while the DASH library is still downloading. */
export interface EarlyDash {
  manifest: Promise<{ url: string; text: string } | null>;
  /** Setup data and index of each predicted file, by URL. */
  ranges: Map<string, { init: string; index: string; data: Promise<ArrayBuffer | null> }>;
  abort(): void;
}

// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { DashEngine } from './DashEngine';

const sdk = vi.hoisted(() => {
  const listeners = new Map<string, Set<(event?: unknown) => void>>();
  const fire = (event: string, payload?: unknown) => listeners.get(event)?.forEach(handler => handler(payload));
  return {
    fire,
    attachSource: vi.fn(),
    getTracksFor: vi.fn((_type: string) => [] as any[]),
    setCurrentTrack: vi.fn(),
    getManifest: vi.fn(),
    setCustomInitialTrackSelectionFunction: vi.fn(),
    isDynamic: () => false,
    getCurrentRepresentationForType: () => ({ id: 'a' }),
    setRepresentationForTypeByIndex: vi.fn(),
    getRepresentationsByType: vi.fn(() => [] as Array<{ id: string; bandwidth: number }>),
    getSettings: () => ({ streaming: { abr: { autoSwitchBitrate: { video: true } } } }),
    setProtectionData: vi.fn(),
    initialize: vi.fn(() => fire('ready')),
    on: (event: string, handler: () => void) => {
      if (!listeners.has(event)) listeners.set(event, new Set());
      listeners.get(event)!.add(handler);
    },
    off: (event: string, handler: () => void) => listeners.get(event)?.delete(handler),
    updateSettings: vi.fn(),
    destroy: vi.fn(() => listeners.clear())
  };
});
vi.mock('dashjs', () => ({
  MediaPlayer: Object.assign(() => ({ create: () => sdk }), {
    events: { TRACK_CHANGE_RENDERED: 'track', FRAGMENT_LOADING_COMPLETED: 'segment', MANIFEST_LOADED: 'manifest', CAN_PLAY: 'canPlay', PERIOD_SWITCH_COMPLETED: 'period', STREAM_INITIALIZED: 'ready', PLAYBACK_METADATA_LOADED: 'metadata', ERROR: 'error' }
  })
}));

test.each(['com.widevine.alpha', 'com.microsoft.playready'])('configures %s before attaching the manifest', async system => {
  vi.clearAllMocks();
  const engine = new DashEngine();
  engine.attach(document.createElement('video'));
  const drm = { [system]: { serverURL: 'https://license.example.test/', httpRequestHeaders: { Authorization: 'test-only' } } };
  await engine.load({ src: 'film.mpd', drm });
  expect(sdk.setProtectionData).toHaveBeenCalledWith(drm);
  expect(sdk.setProtectionData.mock.invocationCallOrder[0]).toBeLessThan(sdk.initialize.mock.invocationCallOrder[0]);
  await engine.destroy();
});

test('reuses the DASH ladder and invalidates it on manifest, period and title changes', async () => {
  vi.clearAllMocks();
  const engine = new DashEngine();
  sdk.getRepresentationsByType.mockReturnValue([{id:'first', bandwidth:300000}]);
  engine.attach(document.createElement('video'));
  await engine.load({src:'first.mpd'});
  sdk.fire('canPlay');
  expect(sdk.getRepresentationsByType).toHaveBeenCalledTimes(1);
  sdk.fire('manifest');
  sdk.fire('canPlay');
  expect(sdk.getRepresentationsByType).toHaveBeenCalledTimes(2);
  sdk.fire('period');
  expect(sdk.getRepresentationsByType).toHaveBeenCalledTimes(3);
  await engine.load({src:'second.mpd'});
  expect(sdk.getRepresentationsByType).toHaveBeenCalledTimes(4);
  await engine.destroy();
});

test('handles each failed request once and retains position on the selected mirror', async () => {
  vi.clearAllMocks();
  const engine = new DashEngine();
  const video = document.createElement('video');
  engine.attach(video);
  sdk.initialize.mockImplementationOnce(() => {
    sdk.fire('error', { error: { code: 25, message: 'film.mpd is not available' } });
    sdk.fire('error', { error: { code: 11, message: 'Failed loading manifest' } });
    sdk.fire('ready');
  });
  await engine.load({ src: 'film.mpd', fallbackSrcs: ['https://b.test/movie.mpd'] });
  expect(sdk.attachSource).toHaveBeenCalledTimes(1);
  video.currentTime = 23;
  sdk.fire('error', { error: { code: 27, message: 'a.mp4 is not available' } });
  await Promise.resolve();
  expect(sdk.attachSource).toHaveBeenLastCalledWith('https://b.test/movie.mpd', 23);
  await engine.destroy();
});

test.each([10, 24, 32])('limits DASH fast replacement to a guarded recovery with %i seconds available', async deadline => {
  const engine = new DashEngine();
  const video = document.createElement('video');
  Object.defineProperty(video, 'paused', { value: false });
  engine.attach(video);
  sdk.getRepresentationsByType.mockReturnValue([{ id: 'a', bandwidth: 300000 }, { id: 'b', bandwidth: 700000 }]);
  engine.setRuntimeConfig({ bufferPolicy: {
    finish: vi.fn(), enableAdaptiveReserve: vi.fn(), observeVideo: () => ({ deadline, recoveryBudget: 1200000 })
  } as any });
  await engine.load({ src: 'film.mpd' });
  vi.clearAllMocks();
  sdk.fire('segment', { request: { mediaType: 'video', type: 'MediaSegment', duration: 4,
    startDate: 1, endDate: 501, representation: { id: 'a', bandwidth: 300000 } } });
  expect(sdk.setRepresentationForTypeByIndex).toHaveBeenCalledWith('video', 1, false);
  const calls = sdk.updateSettings.mock.calls.map(([settings]) => settings.streaming.buffer.fastSwitchEnabled);
  expect(calls).toEqual(deadline === 32 ? [true, false] : []);
  await engine.destroy();
});

test.each(['manual', 'refill', 'seek', 'short buffer', 'double speed'])('restores the DASH ceiling on %s', async action => {
  const engine = new DashEngine();
  const video = document.createElement('video');
  Object.defineProperty(video, 'paused', { value: false });
  engine.attach(video);
  if (action === 'double speed') video.playbackRate = 2;
  sdk.getRepresentationsByType.mockReturnValue([{ id: 'a', bandwidth: 300001 }, { id: 'b', bandwidth: 700000 }]);
  engine.setRuntimeConfig({ bufferPolicy: {
    finish: vi.fn(), enableAdaptiveReserve: vi.fn(),
    check: () => ({ deadline: 6, remaining: 9, target: 48 }),
    observeVideo: () => ({ deadline: action === 'refill' ? 15 : 8, seconds: 1, risk: false,
      target: action === 'short buffer' ? 10 : 16 })
  } as any });
  await engine.load({ src: 'film.mpd' });
  vi.clearAllMocks();
  video.dispatchEvent(new Event('timeupdate'));
  video.dispatchEvent(new Event('timeupdate'));
  if (action === 'manual') engine.setQuality(1);
  else if (action === 'seek') engine.seek(1);
  else sdk.fire('segment', { request: { mediaType: 'video', type: 'MediaSegment', duration: 4,
    startDate: 1, endDate: 501, representation: { id: 'a', bandwidth: 300001 } } });
  const limits = sdk.updateSettings.mock.calls.flatMap(([settings]) => settings.streaming.abr?.maxBitrate?.video ?? []);
  expect(limits).toEqual([301, -1]);
  await engine.destroy();
});

test('safety-first DASH switches at segment boundaries even with fast startup', async () => {
  vi.clearAllMocks();
  const engine = new DashEngine();
  engine.attach(document.createElement('video'));
  engine.setRuntimeConfig({ performance: { startupMode: 'fast-first-frame' }, abr: { rebufferSafetyBias: 'high' } });
  await engine.load({ src: 'film.mpd' });
  const config = sdk.updateSettings.mock.calls[0][0].streaming;
  expect(config.buffer.fastSwitchEnabled).toBe(false);
  expect(config.abr.rules.droppedFramesRule.active).toBe(true);
  expect(config.abr.autoSwitchBitrate.video).toBe(true);
  await engine.destroy();
});

test('high safety limits automatic DASH resolution but keeps manual UHD available', async () => {
  vi.clearAllMocks();
  const levels = [
    { id: 'a', bandwidth: 500000, width: 640 },
    { id: 'b', bandwidth: 16000000, width: 3840 }
  ];
  sdk.getRepresentationsByType.mockReturnValue(levels);
  const engine = new DashEngine();
  engine.attach(document.createElement('video'));
  engine.setRuntimeConfig({ abr: { rebufferSafetyBias: 'high' } });
  await engine.load({ src: 'film.mpd' });
  expect(sdk.updateSettings.mock.calls[0][0].streaming.abr.usePixelRatioInLimitBitrateByPortal).toBe(true);
  const limits = () => sdk.updateSettings.mock.calls.flatMap(([s]) => s.streaming.abr?.limitBitrateByPortal ?? []);
  sdk.fire('track', { mediaType: 'audio' });
  expect(sdk.getRepresentationsByType).toHaveBeenCalledTimes(1);
  expect(limits()).toEqual([true]);
  engine.setQuality(1);
  expect(limits()).toEqual([true, false]);
  expect(sdk.setRepresentationForTypeByIndex).toHaveBeenCalledWith('video', 1);
  engine.setQuality('auto');
  expect(limits()).toEqual([true, false, true]);
  await engine.destroy();
});

test('prefers the requested DASH codec without losing other languages or fallback video', async () => {
  vi.clearAllMocks();
  const engine = new DashEngine();
  engine.attach(document.createElement('video'));
  await engine.load({ src: 'film.mpd', preferredVideoCodec: 'avc' });
  const select = sdk.setCustomInitialTrackSelectionFunction.mock.calls[0][0];
  const avc = { type: 'video', codec: 'video/mp4;codecs="avc1.64001f"' };
  const hevc = { type: 'video', codec: 'video/mp4;codecs="hev1.2.4.L63.90"' };
  const audio = [{ type: 'audio', lang: 'en' }, { type: 'audio', lang: 'et' }];
  expect(select([hevc, avc])).toEqual([avc]);
  expect(select([hevc])).toEqual([hevc]);
  expect(select(audio)).toBe(audio);
  await engine.destroy();
});

test('keeps audio playing until the last requested language is ready and cancels on destroy', async () => {
  vi.clearAllMocks();
  const tracks = [{ index: 0 }, { index: 1 }];
  sdk.getTracksFor.mockImplementation(type => type === 'audio' ? tracks : []);
  sdk.getManifest.mockReturnValue({ type: 'static', mediaPresentationDuration: 60, url: 'https://media.test/v.mpd',
    Period: [{ AdaptationSet: tracks.map(({ index }) => ({
      Representation: [{ id: String(index), mimeType: 'audio/mp4', bandwidth: 130000 }],
      SegmentTemplate: { media: '$RepresentationID$/$Number$.m4s', initialization: '$RepresentationID$/init.mp4', duration: 4 }
    })) }] });
  const engine = new DashEngine();
  const video = document.createElement('video');
  Object.defineProperty(video, 'paused', { value: false });
  engine.attach(video);
  engine.setRuntimeConfig({ abr: { rebufferSafetyBias: 'high' } });
  const requests = vi.fn(async (_url: string, _opts: RequestInit) => new Response('audio'));
  vi.stubGlobal('fetch', requests);
  try {
    await engine.load({ src: 'film.mpd' });
    engine.setAudioTrack('0');
    engine.setAudioTrack('1');
    expect(requests.mock.calls[0][1].signal?.aborted).toBe(true);
    expect(sdk.setCurrentTrack).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(sdk.setCurrentTrack).toHaveBeenCalledWith(tracks[1]));
    engine.setAudioTrack('0');
    await engine.destroy();
    expect(requests.mock.calls.at(-1)?.[1].signal?.aborted).toBe(true);
    expect(sdk.setCurrentTrack).toHaveBeenCalledTimes(1);
  } finally {
    vi.unstubAllGlobals();
    sdk.getTracksFor.mockReturnValue([]);
  }
});

// @vitest-environment jsdom
import { beforeEach, expect, test, vi } from 'vitest';
import { HlsEngine } from './HlsEngine';

type Handler = (event: string, data?: any) => void;

class FakeHls {
  static instances: FakeHls[] = [];
  static levelCount = 1;
  static DefaultConfig = { loader: class {} };
  static ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' };
  static Events = new Proxy({}, { get: (_target, name) => String(name) }) as Record<string, string>;
  static isSupported() { return true; }

  handlers = new Map<string, Handler[]>();
  levels: Array<{ height: number; bitrate: number }> = [];
  subtitleTracks = [];
  audioTracks = [];
  autoLevelCapping = -1;
  startLevel: number;

  constructor(public config: { startLevel: number; startFragPrefetch?: boolean; fLoader?: unknown }) {
    this.startLevel = config.startLevel;
    const restart = vi.fn();
    this.startLoad = restart;
    FakeHls.restarts.set(this, restart);
    FakeHls.instances.push(this);
  }
  on(event: string, handler: Handler) {
    this.handlers.set(event, [...(this.handlers.get(event) ?? []), handler]);
  }
  loadSource() {
    queueMicrotask(() => {
      this.levels = Array.from({ length: FakeHls.levelCount }, (_, i) => ({ height: 240 + i * 120, bitrate: 1 + i }));
      for (const handler of this.handlers.get('MANIFEST_PARSED') ?? []) handler('MANIFEST_PARSED');
    });
  }
  attachMedia() {}
  loadingEnabled = true;
  static restarts = new WeakMap<FakeHls, ReturnType<typeof vi.fn>>();
  startLoad: (position?: number) => void;
  resumeBuffering = vi.fn();
  fire(event: string, data?: any) {
    for (const handler of this.handlers.get(event) ?? []) handler(event, data);
  }
  destroy() {}
}

const startLevelFor = async (levelCount: number, startupProfile: 'fast' | 'balanced' | 'quality' = 'balanced') => {
  FakeHls.levelCount = levelCount;
  const engine = new HlsEngine();
  await engine.preload({ default: FakeHls } as any);
  engine.setRuntimeConfig({ abr: { startupProfile } });
  engine.attach(document.createElement('video'));
  await engine.load({ src: 'film.m3u8' });
  const { startLevel } = FakeHls.instances[0];
  await engine.destroy();
  return startLevel;
};

beforeEach(() => {
  FakeHls.instances = [];
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined);
});

test('starts a single-quality stream on its only level', async () => {
  expect(await startLevelFor(1)).toBe(0);
});

test('keeps the balanced start one level up when the stream has one', async () => {
  expect(await startLevelFor(2)).toBe(1);
  FakeHls.instances = [];
  expect(await startLevelFor(3)).toBe(1);
});

test('leaves the fast and quality profiles unchanged', async () => {
  expect(await startLevelFor(1, 'fast')).toBe(0);
  FakeHls.instances = [];
  expect(await startLevelFor(1, 'quality')).toBe(-1);
});

test('requests the first segment without waiting for the media source', async () => {
  await startLevelFor(1);
  expect(FakeHls.instances[0].config.startFragPrefetch).toBe(true);
});

test('overlaps the first segment by default and honours an opt-out', async () => {
  await startLevelFor(1);
  expect(FakeHls.instances[0].config.fLoader).toBeTypeOf('function');

  const engine = new HlsEngine();
  await engine.preload({ default: FakeHls } as any);
  engine.setRuntimeConfig({ performance: { firstSegmentPrefetch: false } });
  engine.attach(document.createElement('video'));
  await engine.load({ src: 'film.m3u8' });
  expect(FakeHls.instances[1].config.fLoader).toBeUndefined();
  await engine.destroy();
});

test.each(['drm', 'data saver'])('skips custom fragment loading for %s', async mode => {
  vi.stubGlobal('navigator', {connection:{saveData:mode === 'data saver'}});
  const engine = new HlsEngine();
  try {
    await engine.preload({default:FakeHls} as any);
    engine.attach(document.createElement('video'));
    await engine.load({src:'film.m3u8', drm:mode === 'drm' ? {} : undefined});
    expect(FakeHls.instances[0].config.fLoader).toBeUndefined();
  } finally {
    vi.unstubAllGlobals();
    await engine.destroy();
  }
});

test.each([true, false])('only nudges recovery in automatic mode (auto=%s)', async auto => {
  const engine = new HlsEngine();
  const video = document.createElement('video');
  Object.defineProperty(video, 'paused', {value:false});
  await engine.preload({default:FakeHls} as any);
  engine.setRuntimeConfig({bufferPolicy:{
    finish:vi.fn(), enableAdaptiveReserve:vi.fn(), observeVideo:() => ({recoveryBudget:5})
  } as any});
  engine.attach(video);
  FakeHls.levelCount = 3;
  await engine.load({src:'film.m3u8'});
  const hls = FakeHls.instances[0];
  Object.assign(hls.levels[0], {details:{live:false}});
  Object.assign(hls, {maxAutoLevel:2, nextAutoLevel:0, autoLevelEnabled:auto});
  const frag = {type:'main', sn:2, level:0, duration:4, stats:{loaded:100,loading:{start:0,end:10}}};
  for (const handler of hls.handlers.get('FRAG_LOADED')!) handler('FRAG_LOADED',{frag});
  expect((hls as any).nextAutoLevel).toBe(auto ? 1 : 0);
  Object.assign(hls.levels[1], {details:{live:false}});
  Object.assign(hls, {nextAutoLevel:0});
  for (const handler of hls.handlers.get('FRAG_LOADED')!) handler('FRAG_LOADED',{frag:{...frag,level:1}});
  expect((hls as any).nextAutoLevel).toBe(0);
  await engine.destroy();
});

test('releases audio waiting for the video timeline without a scheduler delay', async () => {
  const engine = new HlsEngine();
  await engine.preload({ default: FakeHls } as any);
  engine.attach(document.createElement('video'));
  await engine.load({ src: 'film.m3u8' });
  const hls = FakeHls.instances[0];
  const tick = vi.fn();
  Object.assign(hls, { audioStreamController: { tick } });
  const report = async (id: string) => {
    for (const handler of hls.handlers.get('INIT_PTS_FOUND')!) handler('INIT_PTS_FOUND', { id });
    await Promise.resolve();
  };
  await report('audio');
  expect(tick).not.toHaveBeenCalled();
  await report('main');
  expect(tick).toHaveBeenCalledOnce();
  await engine.destroy();
  await report('main');
  expect(tick).toHaveBeenCalledOnce();
});

test.each([0, 1, 2])('respects the next automatic HLS level (%i) when refilling', async next => {
  const engine = new HlsEngine();
  const video = document.createElement('video');
  Object.defineProperties(video, {
    paused: { value: false },
    buffered: { value: { length: 1, start: () => 0, end: () => 36 } }
  });
  await engine.preload({ default: FakeHls } as any);
  engine.setRuntimeConfig({ bufferPolicy: {
    finish: vi.fn(), enableAdaptiveReserve: vi.fn(), observeVideo: () => ({ seconds: 1 })
  } as any });
  engine.attach(video);
  FakeHls.levelCount = 3;
  await engine.load({ src: 'film.m3u8' });
  const hls = FakeHls.instances[0];
  const trigger = vi.fn();
  Object.assign(hls, { trigger, maxAutoLevel: 2, nextAutoLevel: next, autoLevelEnabled: true });
  for (const l of hls.levels) Object.assign(l, { details: { live: false } });
  for (let sn = 4; sn <= 8; sn++) {
    const frag = { type: 'main', sn, level: sn === 8 ? 1 : 0, start: sn * 4, end: sn * 4 + 4,
      duration: 4, stats: { loaded: 100, loading: { start: 0, end: 10 } } };
    for (const event of ['FRAG_LOADED', 'FRAG_BUFFERED']) {
      for (const handler of hls.handlers.get(event)!) handler(event, { frag });
    }
  }
  expect(trigger.mock.calls.filter(call => call[0] === 'BUFFER_FLUSHING')).toHaveLength(next > 0 ? 1 : 0);
  await engine.destroy();
});

test('labels HLS as live from its playlist until the event ends', async () => {
  const engine = new HlsEngine();
  const video = document.createElement('video');
  Object.defineProperties(video, { duration: { value: 612 }, readyState: { value: 4 } });
  await engine.preload({ default: FakeHls } as any);
  engine.attach(video);
  await engine.load({ src: 'live.m3u8' });
  const hls = FakeHls.instances[0];
  const changes: unknown[] = [];
  engine.on('durationchange', change => changes.push(change));

  Object.assign(hls, { latestLevelDetails: { live: true } });
  hls.fire('LEVEL_UPDATED', { details: { live: true } });
  video.dispatchEvent(new Event('durationchange'));
  expect(changes).toEqual([{ duration: 612, isLive: true }]);

  hls.fire('LEVEL_UPDATED', { details: { live: true } });
  hls.fire('LEVEL_UPDATED', { details: { live: false } });
  expect(changes.slice(1)).toEqual([{ duration: 612, isLive: false }]);
  await engine.destroy();
});

test('keeps startup requests when hls.js restarts loading before the first segment is buffered', async () => {
  const start = async () => {
    const engine = new HlsEngine();
    await engine.preload({ default: FakeHls } as any);
    engine.attach(document.createElement('video'));
    await engine.load({ src: 'film.m3u8' });
    const hls = FakeHls.instances.at(-1)!;
    // The engine wraps startLoad on the instance, so keep the library's own method reachable.
    return { engine, hls, frag: { type: 'main', sn: 0, level: 0 }, restarts: () => FakeHls.restarts.get(hls)! };
  };
  const { engine, hls, frag, restarts } = await start();
  hls.startLoad(-1);
  hls.startLoad(0);
  expect(restarts()).toHaveBeenCalledTimes(2);

  hls.fire('FRAG_LOADING', { frag });
  hls.startLoad(0);
  expect(restarts()).toHaveBeenCalledTimes(2);
  expect(hls.resumeBuffering).toHaveBeenCalledOnce();
  hls.startLoad(30);
  hls.loadingEnabled = false;
  hls.startLoad(0);
  expect(restarts()).toHaveBeenCalledTimes(4);
  await engine.destroy();

  for (const [event, data] of [['FRAG_BUFFERED', { frag }], ['MEDIA_DETACHING', {}],
    ['ERROR', { fatal: true, type: 'networkError', details: 'fragLoadError' }]] as const) {
    const next = await start();
    next.hls.fire('FRAG_LOADING', { frag });
    next.hls.fire(event, data);
    next.restarts().mockClear();
    next.hls.startLoad(0);
    expect(next.restarts(), event).toHaveBeenCalledOnce();
    await next.engine.destroy();
  }
});

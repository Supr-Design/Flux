// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { DashEngine } from './DashEngine';

const sdk = vi.hoisted(() => {
  const listeners = new Map<string, Set<() => void>>();
  const fire = (event: string) => listeners.get(event)?.forEach(handler => handler());
  return {
    fire,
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
    events: { MANIFEST_LOADED: 'manifest', CAN_PLAY: 'canPlay', PERIOD_SWITCH_COMPLETED: 'period', STREAM_INITIALIZED: 'ready', PLAYBACK_METADATA_LOADED: 'metadata', ERROR: 'error' }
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

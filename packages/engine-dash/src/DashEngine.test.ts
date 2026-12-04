// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { DashEngine } from './DashEngine';

const sdk = vi.hoisted(() => {
  const listeners = new Map<string, () => void>();
  return {
    setProtectionData: vi.fn(),
    initialize: vi.fn(() => listeners.get('ready')?.()),
    on: (event: string, handler: () => void) => listeners.set(event, handler),
    off: (event: string) => listeners.delete(event),
    updateSettings: vi.fn(),
    destroy: vi.fn()
  };
});
vi.mock('dashjs', () => ({
  MediaPlayer: Object.assign(() => ({ create: () => sdk }), {
    events: { STREAM_INITIALIZED: 'ready', PLAYBACK_METADATA_LOADED: 'metadata', ERROR: 'error' }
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

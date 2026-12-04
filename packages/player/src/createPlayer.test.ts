// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createPlayer } from './createPlayer';
import { autoInitFluxPlayers } from './autoInit';

beforeEach(() => {
  document.body.innerHTML = '<div id="player"></div>';
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createPlayer integration', () => {
  test('creates player and supports devtools toggle API', async () => {
    const player = createPlayer('#player', {
      source: { src: 'https://example.com/video.mp4', type: 'mp4' },
      devtools: true
    });

    await vi.waitFor(() => {
      expect(player.getState().source?.src).toContain('video.mp4');
    });
    expect(player.isDevtoolsVisible?.()).toBe(true);
    expect(Array.isArray(player.getSessionTrace?.())).toBe(true);
    expect(player.getStartupMetrics?.().playerCreatedAt).toBeTypeOf('number');

    player.setDevtoolsVisible?.(false);
    expect(player.isDevtoolsVisible?.()).toBe(false);

    player.printStartupReport?.();

    await player.destroy();
    expect(document.querySelector('#player')?.innerHTML).toBe('');
  });

  test('auto initializes players from data attributes', async () => {
    document.body.innerHTML = '<div id="host" data-flux-player data-src="https://example.com/video.mp4" data-type="mp4"></div>';

    const instances = autoInitFluxPlayers();
    expect(instances.length).toBe(1);
    expect((document.getElementById('host') as HTMLElement).dataset.fluxMounted).toBe('true');

    await vi.waitFor(() => {
      expect(instances[0].getState().source?.src).toContain('video.mp4');
    });

    await instances[0].destroy();
  });
});

test('headless destroy removes its video before remount', async () => {
  const config = { source: { src: 'film.mp4' }, ui: { headless: true } };
  const first = createPlayer('#player', config);
  await first.destroy();
  const second = createPlayer('#player', config);
  expect(document.querySelectorAll('#player video')).toHaveLength(1);
  await second.destroy();
});

test('a DRM configuration is rejected for native content and excluded from events', async () => {
  const player = createPlayer('#player', { source: { src: 'film.mp4' }, ui: { headless: true } });
  const loading = vi.fn();
  player.on('source_loading', loading);
  await expect(player.load({
    src: 'protected.mp4',
    drm: { 'com.widevine.alpha': { serverURL: 'https://license.example.test', httpRequestHeaders: { Authorization: 'test-token' } } }
  })).rejects.toThrow('requires DASH');
  expect(loading.mock.calls.at(-1)?.[0]).not.toHaveProperty('drm');
  await player.destroy();
});

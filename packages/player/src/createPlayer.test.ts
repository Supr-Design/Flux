// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createPlayer } from './createPlayer';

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

    player.setDevtoolsVisible?.(false);
    expect(player.isDevtoolsVisible?.()).toBe(false);

    await player.destroy();
    expect(document.querySelector('#player')?.innerHTML).toBe('');
  });
});

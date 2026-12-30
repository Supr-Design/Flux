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

test('icon configuration supports partial overrides, failed images and reset', async () => {
  const player = createPlayer('#player', {
    source: { src: 'film.mp4' },
    ui: { icons: { play: '/icons/play.svg', settings: '/icons/settings.png' } }
  });
  const play = document.querySelector('.flux-btn-play')!;
  const settings = document.querySelector('.flux-btn-settings')!;
  expect(play.querySelector('img')?.getAttribute('src')).toBe('/icons/play.svg');
  expect(document.querySelector('.flux-player-big-play img')?.getAttribute('src')).toBe('/icons/play.svg');
  expect(document.querySelector('.flux-btn-fullscreen svg')).toBeTruthy();
  settings.querySelector('img')!.dispatchEvent(new Event('error'));
  expect(settings.querySelector('svg')).toBeTruthy();
  player.setIcons({ settings: '/other.svg' });
  expect(play.querySelector('svg')).toBeTruthy();
  expect(settings.querySelector('img')?.getAttribute('src')).toBe('/other.svg');
  player.setIcons({});
  expect(settings.querySelector('svg')).toBeTruthy();
  await player.destroy();
});

test('play starts immediately by default and waits only for a requested cushion', async () => {
  const play = vi.mocked(HTMLMediaElement.prototype.play);
  const first = createPlayer('#player', { source: { src: 'film.mp4' }, ui: { headless: true } });
  await first.load({ src: 'film.mp4', type: 'mp4' });
  await first.play();
  expect(play).toHaveBeenCalledTimes(1);
  expect(first.getSessionTrace?.().some(e => String(e.event).startsWith('startup_gate'))).toBe(false);
  await first.destroy();

  play.mockClear();
  const second = createPlayer('#player', { source: { src: 'film.mp4' }, ui: { headless: true }, performance: { startupStrategy: 'safe' } });
  await second.load({ src: 'film.mp4', type: 'mp4' });
  void second.play();
  await new Promise(resolve => setTimeout(resolve, 50));
  expect(play).not.toHaveBeenCalled();
  expect(second.getSessionTrace?.().some(e => e.event === 'startup_gate_pending')).toBe(true);
  await second.destroy();
});

test.each(['balanced', 'safe'] as const)('fast mode honors %s unless the app requests zero seconds', async startupStrategy => {
  const play = vi.mocked(HTMLMediaElement.prototype.play);
  for (const startupBufferSeconds of [undefined, 0]) {
    play.mockClear();
    const player = createPlayer('#player', { source: { src: 'film.mp4' }, ui: { headless: true },
      performance: { startupMode: 'fast-first-frame', startupStrategy, startupBufferSeconds } });
    await player.load({ src: 'film.mp4', type: 'mp4' });
    void player.play();
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(play).toHaveBeenCalledTimes(startupBufferSeconds === 0 ? 1 : 0);
    await player.destroy();
  }
});

test.each(['controls', 'autoplay', 'aggressive'])('keeps %s playback immediate', async mode => {
  const player = createPlayer('#player', {source: {src:'film.mp4'}, performance:{
    startupStrategy: mode === 'aggressive' ? 'aggressive' : 'safe'
  }});
  const play = vi.mocked(HTMLMediaElement.prototype.play);
  play.mockClear();
  await player.load({src:'film.mp4',type:'mp4',autoplay:mode === 'autoplay'});
  if (mode === 'controls') document.querySelector<HTMLButtonElement>('.flux-btn-play')!.click();
  if (mode === 'aggressive') void player.play();
  await vi.waitFor(() => expect(play).toHaveBeenCalledTimes(1), {timeout:250});
  expect(player.getSessionTrace?.().some(e => e.event === 'startup_gate_pending')).toBe(false);
  await player.destroy();
});

test('playback-only entry mounts a bare video and exposes startup milestones', async () => {
  const { createPlayer: playback } = await import('./playback');
  const player = playback('#player', { source: { src: 'movie.mp4' } });
  await player.load({ src: 'movie.mp4', type: 'mp4' });
  const video = document.querySelector<HTMLVideoElement>('#player > video')!;
  expect(video).toBeTruthy();
  expect(document.querySelector('#player button')).toBeNull();
  video.dispatchEvent(new Event('loadedmetadata'));
  video.dispatchEvent(new Event('loadeddata'));
  expect(player.getSessionTrace?.().map(e => e.event)).toEqual(expect.arrayContaining(['video_metadata_ready','video_data_ready']));
  await player.destroy();
  expect(document.querySelector('#player > video')).toBeNull();
});

test('channel switching respects pause while the load is pending', async () => {
  const player = createPlayer('#player', { source: { src: 'first.mp4' } });
  await vi.waitFor(() => expect(player.getState().source?.src).toBe('first.mp4'));
  const change = player.switchChannel({ src: 'next.mp4' });
  player.pause();
  await change;
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  expect(player.getState().source?.src).toBe('next.mp4');
  await player.destroy();
  await expect(player.prepareChannel({ src: 'test.mpd' })).rejects.toThrow('destroyed');
});

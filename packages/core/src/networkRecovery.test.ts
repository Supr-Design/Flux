// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { NetworkRecovery } from './networkRecovery';

const source = { src: 'https://a.test/x?token=original', fallbackSrcs: [
  'http://insecure.test/', 'invalid', 'https://user:pass@b.test/', 'https://b.test/x', 'https://b.test/x'
] };

test('uses only explicit HTTPS mirrors once and excludes protected playback and denied requests', () => {
  const recovery = new NetworkRecovery();
  const reload = vi.fn();
  recovery.reset(source);
  expect(recovery.recover(403, reload)).toBe(false);
  expect(recovery.recover(500, reload)).toBe(true);
  expect(reload).toHaveBeenCalledWith('https://b.test/x');
  expect(recovery.recover(404, reload)).toBe(false);
  recovery.reset({ ...source, drm: {} });
  expect(recovery.recover(503, reload)).toBe(false);
  expect(reload).toHaveBeenCalledTimes(1);
});

test('offline retries coalesce and cannot restart a superseded title', () => {
  const offline = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
  try {
    const recovery = new NetworkRecovery();
    const reload = vi.fn();
    recovery.reset(source);
    recovery.recover(0, reload);
    recovery.recover(0, reload);
    expect(reload).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('online'));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(reload).toHaveBeenCalledWith();
    recovery.recover(0, reload);
    recovery.reset();
    window.dispatchEvent(new Event('online'));
    expect(reload).toHaveBeenCalledTimes(1);
  } finally { offline.mockRestore(); }
});

test('restores active playback on reattach unless the viewer has paused', () => {
  const recovery = new NetworkRecovery();
  const video = document.createElement('video');
  const play = vi.spyOn(video, 'play').mockResolvedValue();
  const paused = vi.spyOn(video, 'paused', 'get').mockReturnValue(false);
  recovery.beforeReattach(video);
  paused.mockReturnValue(true);
  video.dispatchEvent(new Event('canplay'));
  expect(play).toHaveBeenCalledOnce();
  paused.mockReturnValue(false);
  recovery.beforeReattach(video);
  recovery.cancelPlayback();
  paused.mockReturnValue(true);
  video.dispatchEvent(new Event('canplay'));
  expect(play).toHaveBeenCalledOnce();
});

test('skips aliases of an expired stream and keeps distinct signed backup URLs', () => {
  const recovery = new NetworkRecovery();
  const retry = vi.fn();
  recovery.reset({ src: 'https://origin.test:443/x?token=a', fallbackSrcs: [
    'https://origin.test/x?token=a#again', 'https://origin.test/x?token=b', 'https://origin.test/x?token=b#again'
  ] });
  expect(recovery.recover(410, retry)).toBe(true);
  expect(retry).toHaveBeenCalledExactlyOnceWith('https://origin.test/x?token=b');
  expect(recovery.recover(410, retry)).toBe(false);
});

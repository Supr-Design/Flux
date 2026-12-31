import { expect, test, vi } from 'vitest';
import { audioWindow, warmAudio } from './audioSwitch';

function source() {
  const template = {
    initialization: '$RepresentationID$/init.mp4', media: '$RepresentationID$/$Number%04d$.m4s',
    timescale: 24000, duration: 95232, startNumber: 1
  };
  const rep = { id: '17', mimeType: 'audio/mp4', bandwidth: 130749 };
  const set = { Representation: [rep], SegmentTemplate: template };
  const manifest = { type: 'static', url: 'https://media.test/path/film.mpd', mediaPresentationDuration: 60,
    Period: [{ AdaptationSet: [{}, set] }] };
  return { manifest, set, template };
}

test('uses audio timestamps, including the next segment across an audio boundary', () => {
  const { manifest } = source();
  expect(audioWindow(manifest, 1, 19.9)).toEqual([
    'https://media.test/path/17/init.mp4',
    'https://media.test/path/17/0006.m4s',
    'https://media.test/path/17/0007.m4s'
  ]);
  expect(audioWindow(manifest, 1, 59.9)).toEqual([]);
});

test('leaves unsupported or protected tracks to dash.js', () => {
  for (const field of [{ BaseURL: ['other/'] }, { ContentProtection: [{}] }]) {
    const { manifest, set } = source();
    Object.assign(set, field);
    expect(audioWindow(manifest, 1, 2)).toEqual([]);
  }
  const { manifest, template } = source();
  expect(audioWindow(undefined, 1, 0)).toEqual([]);
  expect(audioWindow(manifest, 0, 0)).toEqual([]);
  template.media = '//other.test/$Number$.mp4';
  expect(audioWindow(manifest, 1, 0)).toEqual([]);
  template.media = '$Number$.mp4';
  Object.assign(template, { SegmentTimeline: {} });
  expect(audioWindow(manifest, 1, 0)).toEqual([]);
});

test('finishes slow transfers and catches up when playback crosses a boundary', async () => {
  const controller = new AbortController();
  const request = vi.fn(async (_url: string) => {
    await new Promise(resolve => setTimeout(resolve, 1800));
    return new Response('segment');
  });
  vi.useFakeTimers();
  vi.stubGlobal('fetch', request);
  try {
    const ready = warmAudio(['init', '5', '6'], controller, () => ['init', '6', '7']);
    await vi.advanceTimersByTimeAsync(1800);
    expect(controller.signal.aborted).toBe(false);
    expect(request.mock.calls.map(([url]) => url)).toEqual(['init', '5', '6', '7']);
    await vi.advanceTimersByTimeAsync(1800);
    await ready;
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

test('releases a blocked switch to dash.js at the deadline', async () => {
  const controller = new AbortController();
  vi.useFakeTimers();
  vi.stubGlobal('fetch', () => new Promise((_, reject) => {
    controller.signal.addEventListener('abort', () => reject(new Error('timeout')));
  }));
  try {
    const ready = warmAudio(['init'], controller, () => []);
    await vi.advanceTimersByTimeAsync(6000);
    await ready;
    expect(controller.signal.aborted).toBe(true);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

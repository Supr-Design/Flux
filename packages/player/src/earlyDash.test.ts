// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { afterEach, expect, test, vi } from 'vitest';
import { readDash, startupTargets } from './earlyDash';

const base = 'https://cdn.example.test/films/matched.mpd';
const film = readFileSync('apps/demo/public/films/sintel/matched.mpd', 'utf8');
const video = { url: 'https://cdn.example.test/films/v240.mp4', init: '0-875', index: '876-1075', end: 1075 };
const audio = { url: 'https://cdn.example.test/films/Stereo.mp4', init: '0-767', index: '768-955', end: 955 };

afterEach(() => vi.unstubAllGlobals());

test('predicts the first files of an on-demand package', () => {
  expect(startupTargets(film, base, 800000)).toEqual([video, audio]);
});

test('picks the rendition dash.js starts with', () => {
  const rep = (id: string, rate: number) => `<Representation id="${id}" bandwidth="${rate}"><BaseURL>${id}.mp4</BaseURL><SegmentBase indexRange="10-20"><Initialization range="0-9"/></SegmentBase></Representation>`;
  const ladder = `<MPD type="static"><Period><AdaptationSet contentType="video">${rep('high', 2000000)}${rep('low', 300000)}${rep('mid', 700000)}</AdaptationSet></Period></MPD>`;
  expect(startupTargets(ladder, base, 800000)[0].url).toContain('mid.mp4');
  expect(startupTargets(ladder, base, 100000)[0].url).toContain('low.mp4');
});

test('leaves live, protected, multi-language, multi-CDN and malformed manifests to dash.js', () => {
  expect(startupTargets(film.replace('type="static"', 'type="dynamic"'), base, 800000)).toEqual([]);
  expect(startupTargets(film.replace('<Representation id="0"', '<ContentProtection/><Representation id="0"'), base, 800000)).toEqual([]);
  expect(startupTargets(film.replaceAll('contentType="video"', 'contentType="audio"'), base, 800000)).toEqual([]);
  expect(startupTargets(film.replace('<Period', '<BaseURL>a/</BaseURL><BaseURL>b/</BaseURL><Period'), base, 800000)).toEqual([]);
  expect(startupTargets('<MPD', base, 800000)).toEqual([]);
});

test('never reads a whole file from a server that ignores ranges', async () => {
  let signal!: AbortSignal;
  const body = vi.fn();
  vi.stubGlobal('fetch', async (url: string, options: RequestInit) => {
    if (url === base) return { ok: true, url, text: async () => film };
    signal = options.signal!;
    return { status: 200, headers: new Headers(), arrayBuffer: body };
  });
  const early = readDash(base, 800000, true);
  expect(await early.manifest).toEqual({ url: base, text: film });
  expect(await early.ranges.get(video.url)!.data).toBeNull();
  expect(signal.aborted).toBe(true);
  expect(body).not.toHaveBeenCalled();
});

test('returns nothing for live or failed manifests and can skip ranges', async () => {
  vi.stubGlobal('fetch', async () => ({ ok: true, url: base, text: async () => film.replace('type="static"', 'type="dynamic"') }));
  expect(await readDash(base, 800000, true).manifest).toBeNull();
  vi.stubGlobal('fetch', async () => { throw new TypeError('offline'); });
  expect(await readDash(base, 800000, true).manifest).toBeNull();
  vi.stubGlobal('fetch', async () => ({ ok: true, url: base, text: async () => film }));
  const early = readDash(base, 800000, false);
  expect(await early.manifest).toBeTruthy();
  expect(early.ranges.size).toBe(0);
});

test.each(['bytes 0-1075/1', 'bytes 0-1075/1075', 'bytes 0-1075/6010extra', 'bytes 0-1075/'])(
  'discard invalid setup range %s before consuming the body', async header => {
    const body = vi.fn();
    vi.stubGlobal('fetch', async (url: string) => url === base
      ? { ok: true, url, text: async () => film }
      : { status: 206, headers: new Headers({ 'Content-Range': header }), arrayBuffer: body });
    const early = readDash(base, 800000, true);
    await early.manifest;
    expect(await early.ranges.get(video.url)!.data).toBeNull();
    expect(body).not.toHaveBeenCalled();
    early.abort();
  }
);

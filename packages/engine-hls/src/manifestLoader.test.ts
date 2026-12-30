// @vitest-environment jsdom
import { expect, test, vi } from 'vitest';
import { manifestLoader, type MasterRequest } from './manifestLoader';

test('borrows the exact playlist once, with normal loading for failed reads and refreshes', async () => {
  const load = vi.fn();
  // Install the default loader on the prototype as hls.js does.
  class Loader {
    stats = { loading: {} };
    load(...args: unknown[]) { load(...args); }
  }
  const url = 'https://cdn.test/master.m3u8';
  const video = 'https://cdn.test/video.m3u8?token=one';
  const audio = 'https://cdn.test/audio.m3u8';
  const data = { url, text: '#EXTM3U', size: 7, started: 0, first: 1, end: 2, response: { status: 200 } as Response };
  const playlists = new Map<string, MasterRequest>([[video, Promise.resolve({ ...data, url: video })], [audio, Promise.resolve(null)]]);
  const Startup = manifestLoader(Loader, url, Promise.resolve({ ...data, playlists }));
  const onSuccess = vi.fn();
  async function read(type: string, url: string) {
    new Startup().load({ type, url }, {}, { onSuccess });
    await Promise.resolve();
  }
  await read('manifest', url);
  await read('level', video + '2');
  await read('level', video);
  await read('level', video);
  await read('audioTrack', audio);
  expect(onSuccess.mock.calls.map(call => call[0].url)).toEqual([url, video]);
  expect(load.mock.calls.map(call => call[0].url)).toEqual([video + '2', video, audio]);
});

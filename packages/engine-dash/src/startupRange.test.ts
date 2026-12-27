import { afterEach, expect, test, vi } from 'vitest';
import { startupRange } from './startupRange';

const file = Uint8Array.from({ length: 1076 }, (_, i) => i % 251);
const bytes = (start: number, end: number) => file.slice(start, end + 1).buffer;
const representation = { range: '0-875', indexRange: '876-1075' };
const url = 'https://cdn.example.test/v240.mp4';
const request = (range: string, rep: object = representation) => ({
  url, credentials: 'omit', headers: { Range: `bytes=${range}` } as Record<string, string>,
  customData: { request: { range, representation: rep } }
});

afterEach(() => vi.unstubAllGlobals());

test('fetches index and initialization together and serves the second from memory', async () => {
  const startup = startupRange();
  const index = await startup.onRequest(request('876-1075'));
  expect(index.headers.Range).toBe('bytes=0-1075');
  const response = await startup.onResponse({ request: index, status: 206, headers: { 'content-range': 'bytes 0-1075/6000' }, data: bytes(0, 1075) });
  expect(response.data).toEqual(bytes(876, 1075));

  const init = await startup.onRequest(request('0-875'));
  expect(init.url).toMatch(/^blob:/);
  expect(init.headers.Range).toBeUndefined();
  // A content policy can block the blob transfer. The bytes still arrive.
  const local = await startup.onResponse({ request: init, status: 0, data: undefined, url: '' });
  expect(local).toMatchObject({ status: 200, url, data: bytes(0, 875) });

  // Later requests use the network normally.
  expect((await startup.onRequest(request('0-875'))).url).toBe(url);
  expect((await startup.onRequest(request('876-1075'))).headers.Range).toBe('bytes=876-1075');
});

test('a rejected or short merged range repeats the original request at once', async () => {
  for (const reply of [{ status: 416, data: undefined }, { status: 206, data: bytes(0, 10) }]) {
    const fetcher = vi.fn(async () => new Response(bytes(876, 1075), { status: 206 }));
    vi.stubGlobal('fetch', fetcher);
    const startup = startupRange();
    const index = await startup.onRequest(request('876-1075'));
    const response = await startup.onResponse({ request: index, ...reply });
    expect(fetcher).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({ headers: { Range: 'bytes=876-1075' } }));
    expect(response).toMatchObject({ status: 206, data: bytes(876, 1075) });
    expect((await startup.onRequest(request('0-875'))).url).toBe(url);
  }
});

test('does not download again when a server ignores ranges', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const startup = startupRange();
  const index = await startup.onRequest(request('876-1075'));
  const whole = new ArrayBuffer(5000);
  expect((await startup.onResponse({ request: index, status: 200, data: whole })).data).toBe(whole);
  expect(fetcher).not.toHaveBeenCalled();
});

test('leaves distant, large, unknown and media ranges alone', async () => {
  const cases: Array<[string, object]> = [
    ['9000-9100', { range: '0-875', indexRange: '9000-9100' }],
    ['876-2000000', { range: '0-875', indexRange: '876-2000000' }],
    ['10-1075', { range: '5-9', indexRange: '10-1075' }],
    ['876-1075', { range: null, indexRange: '876-1075' }],
    ['1076-59672', representation]
  ];
  for (const [range, rep] of cases) {
    const sent = await startupRange().onRequest(request(range, rep));
    expect(sent.headers.Range).toBe(`bytes=${range}`);
    expect(sent.url).toBe(url);
  }
});

test('clearing the player stops merging and reuse', async () => {
  const startup = startupRange();
  const index = await startup.onRequest(request('876-1075'));
  await startup.onResponse({ request: index, status: 206, headers: { 'content-range': 'bytes 0-1075/6000' }, data: bytes(0, 1075) });
  startup.clear();
  expect((await startup.onRequest(request('0-875'))).url).toBe(url);
});

test.each(['bytes 5-1080/6000', '', 'malformed'])('retries ambiguous merged offsets (%s) with original credentials', async header => {
  const startup = startupRange();
  const index = await startup.onRequest(request('876-1075'));
  const fetcher = vi.fn(async () => new Response(bytes(876, 1075), { status: 206, headers: { 'Content-Range': 'bytes 876-1075/6000' } }));
  vi.stubGlobal('fetch', fetcher);
  const reply = await startup.onResponse({ request: index, status: 206, headers: { 'Content-Range': header }, data: bytes(0, 1075) });
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(url, expect.objectContaining({ credentials: 'omit' }));
  expect(reply.data).toEqual(bytes(876, 1075));
});

test.each([true, false])('ignores late responses after cleanup (local %s)', async local => {
  const startup = startupRange();
  const index = await startup.onRequest(request('876-1075'));
  const response = { request: index, status: 206, headers: { 'content-range': 'bytes 0-1075/6000' }, data: bytes(0, 1075) };
  if (local) await startup.onResponse(response);
  const late = local ? { request: await startup.onRequest(request('0-875')), status: 0 } : response;
  startup.clear();
  expect(await startup.onResponse(late)).toMatchObject({ status: 0, data: undefined });
});

test('aborts outstanding retries on source replacement', async () => {
  const startup = startupRange();
  const index = await startup.onRequest(request('876-1075'));
  let signal!: AbortSignal;
  vi.stubGlobal('fetch', (_url: string, options: RequestInit) => {
    signal = options.signal!;
    return new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled'))));
  });
  const late = startup.onResponse({ request: index, status: 416 });
  startup.clear();
  expect(signal.aborted).toBe(true);
  expect(await late).toMatchObject({ status: 0, data: undefined });
});

test('bounds a hanging retry and rejects a later result', async () => {
  vi.useFakeTimers();
  try {
    vi.stubGlobal('fetch', (_: string, options: RequestInit) =>
      new Promise((_resolve, reject) => options.signal?.addEventListener('abort', () => reject(new Error('timeout')))));
    const startup = startupRange();
    const index = await startup.onRequest(request('876-1075'));
    const pending = startup.onResponse({request:index, status:416});
    await vi.advanceTimersByTimeAsync(5000);
    expect(await pending).toMatchObject({status:0, data:undefined});
  } finally {
    vi.useRealTimers();
  }
});

test('keeps signed URLs intact and rejects a wrong retry offset even with the right length', async () => {
  const startup = startupRange();
  const signed = url + '?signature=a%2Fb';
  const index = await startup.onRequest({...request('876-1075'), url:signed});
  const fetcher = vi.fn(async () => new Response(bytes(0, 199), {status:206,headers:{'Content-Range':'bytes 0-199/6000'}}));
  vi.stubGlobal('fetch', fetcher);
  const result = await startup.onResponse({request:index, status:416});
  expect(fetcher).toHaveBeenCalledWith(signed, expect.anything());
  expect(result).toMatchObject({status:0,data:undefined});
});

const early = (data: ArrayBuffer | null, manifest: { url: string; text: string } | null = { url: 'https://cdn.example.test/b.mpd', text: '<MPD/>' }) => ({
  manifest: Promise.resolve(manifest),
  ranges: new Map([[url, { init: '0-875', index: '876-1075', data: Promise.resolve(data) }]]),
  abort: vi.fn()
});
const mpd = () => ({ url: 'https://cdn.example.test/a.mpd', headers: {}, customData: { request: { type: 'MPD' } } });

test('serves a manifest and startup ranges fetched before the library arrived', async () => {
  const startup = startupRange(early(bytes(0, 1075)));
  const manifest = await startup.onRequest(mpd());
  expect(manifest.url).toMatch(/^blob:/);
  // Relative media URLs must resolve against the redirected manifest.
  expect(await startup.onResponse({ request: manifest, status: 0 }))
    .toMatchObject({ status: 200, data: '<MPD/>', url: 'https://cdn.example.test/b.mpd' });
  expect((await startup.onRequest(mpd())).url).toBe('https://cdn.example.test/a.mpd');

  const index = await startup.onRequest(request('876-1075'));
  expect(await startup.onResponse({ request: index, status: 0 })).toMatchObject({ data: bytes(876, 1075) });
  const init = await startup.onRequest(request('0-875'));
  expect(await startup.onResponse({ request: init, status: 0 })).toMatchObject({ data: bytes(0, 875) });
});

test('failed early requests fall back to the originals without another combined attempt', async () => {
  const source = early(null, null);
  const startup = startupRange(source);
  expect((await startup.onRequest(mpd())).url).toBe('https://cdn.example.test/a.mpd');
  expect((await startup.onRequest(request('876-1075'))).headers.Range).toBe('bytes=876-1075');
  startup.clear();
  expect(source.abort).toHaveBeenCalledOnce();
});

test('an early manifest does not enable range merging when it is turned off', async () => {
  const startup = startupRange(early(bytes(0, 1075)), false);
  expect((await startup.onRequest(mpd())).url).toMatch(/^blob:/);
  expect((await startup.onRequest(request('876-1075'))).headers.Range).toBe('bytes=876-1075');
});

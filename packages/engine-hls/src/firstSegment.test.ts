import { expect, test, vi } from 'vitest';
import type { HlsConfig } from 'hls.js';
import { firstSegmentLoader } from './firstSegment';

function fixture(live = false, encrypted = false, sameFile = false, url = 'movie.mp4', parallel = true, end = 400, onMap = vi.fn()) {
  const init = { type: 'main', sn: 'initSegment', level: 0 };
  const frag = { type: 'main', sn: 0, url, initSegment: init, encrypted,
    byteRangeStartOffset: 200, byteRangeEndOffset: end };
  const load = vi.fn();
  const destroy = vi.fn();
  // Use prototype methods so the subclass can intercept normal engine requests.
  class Base {
    load(...args: unknown[]) { load(...args); }
    destroy() { destroy(); }
    stats = {};
  }
  const { FirstLoader, clear } = firstSegmentLoader(Base, () => ({ live, fragments: [frag] }), onMap, parallel);
  const next = () => new FirstLoader({} as HlsConfig);
  const onSuccess = vi.fn();
  next().load({ frag: init, url: sameFile ? url : 'init.mp4', rangeStart: 0, rangeEnd: 100 }, {}, { onSuccess });
  const context = { frag, url: frag.url, rangeStart: 200, rangeEnd: 400 };
  return { load, destroy, clear, next, context, onSuccess };
}

test('ignores live and encrypted media', () => {
  expect(fixture(true).load).toHaveBeenCalledTimes(1);
  expect(fixture(false, true).load).toHaveBeenCalledTimes(1);
});

test('falls back to the normal loader after speculative failure', async () => {
  const { load, context, next } = fixture();
  expect(load.mock.calls[1][0]).toMatchObject(context);
  load.mock.calls[1][2].onError();
  next().load(context, {}, {});
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(3));
  expect(load.mock.calls[2][0]).toBe(context);
});

test('a different range discards pending data and uses the requested range', () => {
  const { load, destroy, next, context } = fixture();
  next().load({ ...context, rangeStart: 300 }, {}, {});
  expect(destroy).toHaveBeenCalledOnce();
  expect(load.mock.calls[2][0].rangeStart).toBe(300);
});

test('destroying a source cancels unused speculation once', () => {
  const { clear, destroy } = fixture();
  clear();
  clear();
  expect(destroy).toHaveBeenCalledOnce();
});

test('splits a single range and leaves the file index out of both fragments', async () => {
  const { load, context, next, onSuccess } = fixture(false, false, true);
  expect(load.mock.calls[0][0]).toMatchObject({ rangeStart: 0, rangeEnd: 400 });
  const bytes = Uint8Array.from({ length: 400 }, (_, i) => i);
  load.mock.calls[0][2].onSuccess({ code: 206, data: bytes.buffer }, {}, {}, {});
  await vi.waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
  expect(onSuccess.mock.calls[0][0].data).toEqual(bytes.slice(0, 100).buffer);
  next().load(context, {}, { onSuccess });
  await vi.waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(2));
  expect(onSuccess.mock.calls[1][0].data).toEqual(bytes.slice(200).buffer);
  expect(load).toHaveBeenCalledOnce();
});

test.each([[200, 400], [206, 399]])('rejects unexpected combined responses (%i, %i bytes)', async (code, size) => {
  const { load, onSuccess } = fixture(false, false, true);
  load.mock.calls[0][2].onSuccess({ code, data: new ArrayBuffer(size) }, {}, {}, {});
  await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  expect(load.mock.calls[1][0]).toMatchObject({ rangeStart: 0, rangeEnd: 100 });
  expect(onSuccess).not.toHaveBeenCalled();
});

test('a complete response needs no extra decoder setup', async () => {
  const onMap = vi.fn();
  vi.stubGlobal('fetch', vi.fn(async () => new Response(new Uint8Array(400), {
    status: 206, headers: { 'Content-Range': 'bytes 0-399/800' }
  })));
  try {
    const { onSuccess } = fixture(false, false, true, 'https://example.org/movie.mp4', true, 400, onMap);
    await vi.waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
    expect(onMap).toHaveBeenCalledWith(expect.anything(), undefined);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('streams a complete initialization map before the media range finishes', async () => {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({ start(controller) { stream = controller; } });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body, {
    status: 206, headers: { 'Content-Range': 'bytes 0-399/800' }
  })));
  try {
    const { load, next, context, onSuccess } = fixture(false, false, true, 'https://example.org/movie.mp4');
    stream.enqueue(new Uint8Array(110).fill(3));
    await vi.waitFor(() => expect(onSuccess).toHaveBeenCalledOnce());
    expect(onSuccess.mock.calls[0][0].data).toEqual(new Uint8Array(100).fill(3).buffer);
    next().load(context, {}, { onSuccess });
    stream.enqueue(new Uint8Array(290).fill(4));
    stream.close();
    await vi.waitFor(() => expect(onSuccess).toHaveBeenCalledTimes(2));
    expect(onSuccess.mock.calls[1][0].data).toEqual(new Uint8Array(200).fill(4).buffer);
    expect(load).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

test('avoids competing parallel downloads on slow connections and large known ranges', () => {
  expect(fixture(false, false, false, 'movie.mp4', false).load).toHaveBeenCalledTimes(1);
  expect(fixture(false, false, false, 'movie.mp4', true, 2 ** 21).load).toHaveBeenCalledTimes(1);
  expect(fixture(false, false, true, 'movie.mp4', false).load.mock.calls[0][0].rangeEnd).toBe(400);
});

test.each([206, 200])('uses a predicted range only on an exact partial response (%i)', async status => {
  const load = vi.fn();
  class Base {
    stats = {};
    load(...args: unknown[]) { load(...args); }
    destroy() {}
  }
  const frag = { type: 'main', sn: 9, url: 'a.mp4', start: 36, end: 40, initSegment: {},
    byteRangeStartOffset: 100, byteRangeEndOffset: 104 };
  const ctx = { frag, url: frag.url, rangeStart: 100, rangeEnd: 104 };
  const service = firstSegmentLoader(Base, () => ({ live: false, fragments: [frag] }));
  const next = () => new service.FirstLoader({} as HlsConfig);
  const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(new Uint8Array(4), {
    status, headers: { 'Content-Range': 'bytes 100-103/300' }
  }));
  try {
    next().load({ ...ctx, frag: { ...frag, sn: 1 } }, {}, {});
    service.preview(0, 37);
    service.preview(0, 38);
    expect(request).toHaveBeenCalledOnce();
    const onSuccess = vi.fn();
    next().load(ctx, {}, { onSuccess });
    await vi.waitFor(() => expect(onSuccess.mock.calls.length + load.mock.calls.length).toBe(2));
    expect(onSuccess).toHaveBeenCalledTimes(status === 206 ? 1 : 0);
  } finally {
    service.clear();
    request.mockRestore();
  }
});

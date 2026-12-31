import { type EarlyHlsRange, matchesContentRange } from '@flux/core';
import type { FragmentLoaderContext, LoaderCallbacks, LoaderConfiguration, HlsConfig } from 'hls.js';

type Context = FragmentLoaderContext;
type Callbacks = LoaderCallbacks<Context>;
type Success = Parameters<Callbacks['onSuccess']>;
type Pending = { context: Context; loader: any; result: Promise<Success | null> };

// When EXT-X-MAP and the first media range share a file, an index
// between them can be discarded after one network round trip. Never fetch a large gap.
function combinedEnd(init: Context, media: Context) {
  const start = media.rangeStart ?? 0;
  const end = media.rangeEnd ?? 0;
  const initEnd = init.rangeEnd ?? 0;
  if (init.url !== media.url || init.rangeStart !== 0 || initEnd <= 0 ||
      start < initEnd || start - initEnd > 4096 || end <= start || end > 1024 * 1024) return 0;
  return end;
}

function sliceRange(data: Success, ctx: Context): Success {
  const [response, stats, , network] = data;
  const bytes = (response.data as ArrayBuffer).slice(ctx.rangeStart, ctx.rangeEnd);
  // The engine mutates per-fragment parse, buffer and timing statistics.
  return [{ ...response, data: bytes }, {
    ...stats, loaded: bytes.byteLength, total: bytes.byteLength,
    loading: { ...stats.loading }, parsing: { ...stats.parsing }, buffering: { ...stats.buffering }
  }, ctx, network];
}

/** Overlap the first clear fMP4 request per track with EXT-X-MAP. Use the engine's own
 * loader and exact range semantics, even when the CDN disables caching. */
export function firstSegmentLoader(Base: any, details: (level: number, track: string) => any,
  onMap?: (ctx: Context, data?: Uint8Array) => void, parallel = true, ranges?: Map<string, EarlyHlsRange>): { FirstLoader: new (config: HlsConfig) => any; clear: () => void; preview: (level: number, time: number) => void } {
  const attempted = new Set<string>();
  const requests = new Map<string, Pending>();

  let canPredict = false;
  let hint: Pending | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let nextHint = 0;
  function dropHint() {
    clearTimeout(expiry);
    hint?.loader.destroy();
    hint = undefined;
  }

  function preview(level: number, time: number) {
    if (!parallel || !canPredict || hint || performance.now() < nextHint || requests.has('main')) return;
    const playlist = details(level, 'main');
    if (!playlist || playlist.live) return;
    const frag = playlist.fragments?.find((f: Context['frag']) => f.start <= time && f.end > time);
    if (!frag?.initSegment || frag.initSegment.encrypted || frag.encrypted || frag.gap || !frag.url) return;
    const rangeStart = frag.byteRangeStartOffset;
    const rangeEnd = frag.byteRangeEndOffset;
    if (!(rangeStart >= 0 && rangeEnd > rangeStart && rangeEnd - rangeStart <= 1024 * 1024)) return;
    const context: Context = { frag, url: frag.url, headers: {}, part: null, responseType: 'arraybuffer', rangeStart, rangeEnd };
    const controller = new AbortController();
    const abort = () => controller.abort();
    const start = performance.now();
    // Inspect headers before reading. A server ignoring Range could send the whole movie.
    const download = async (): Promise<Success | null> => {
      const response = await fetch(context.url, {
        headers: { Range: `bytes=${rangeStart}-${rangeEnd - 1}` }, signal: controller.signal
      });
      if (response.status !== 206 || !response.body ||
          !matchesContentRange(response.headers.get('Content-Range'), rangeStart, rangeEnd - 1)) {
        abort();
        return null;
      }
      const reader = response.body.getReader();
      const bytes = new Uint8Array(rangeEnd - rangeStart);
      let offset = 0;
      let first = 0;
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        if (!offset) first = performance.now();
        bytes.set(chunk.value, offset);
        offset += chunk.value.length;
      }
      if (offset !== bytes.length) return null;
      const stats = { loaded: offset, total: offset, loading: { start, first, end: performance.now() } };
      return [{ code: 206, data: bytes.buffer, url: response.url }, stats as Success[1], context, response];
    };
    const timer = setTimeout(abort, 4000);
    const result = download().catch(() => { abort(); return null; }).finally(() => clearTimeout(timer));
    hint = { context, loader: { abort, destroy: abort }, result };
    nextHint = performance.now() + 5000;
    expiry = setTimeout(dropHint, 4000);
  }

  function clear() {
    ranges?.forEach(range => range.control.abort());
    ranges?.clear();
    dropHint();
    canPredict = false;
    for (const request of requests.values()) request.loader?.destroy();
    requests.clear();
  }

  function firstMedia(init: Context): Context | undefined {
    const playlist = details(init.frag.level, init.frag.type);
    const frag = playlist?.fragments?.[0];
    if (!frag || playlist.live || frag.initSegment !== init.frag || init.frag.encrypted || frag.encrypted ||
        frag.gap || playlist.startTimeOffset > 0 || !frag.url) return;
    attempted.add(init.frag.type);
    return {
      frag, part: null, responseType: 'arraybuffer', url: frag.url, headers: {},
      rangeStart: frag.byteRangeStartOffset || 0, rangeEnd: frag.byteRangeEndOffset || 0
    };
  }

  function start(context: Context, config: LoaderConfiguration, settings: HlsConfig): Pending {
    const loader = new Base(settings);
    const result = new Promise<Success | null>(resolve => {
      const fail = () => resolve(null);
      loader.load(context, config, {
        onSuccess: (...args: Success) => resolve(args),
        onError: fail, onTimeout: fail, onAbort: fail
      });
    }).catch(() => null);
    return { context, loader, result };
  }

  // Deliver the map as soon as its complete bytes arrive. This lets MSE
  // initialize the decoder while the rest of the same HTTP response downloads.
  function streamMap(init: Context, media: Context, end: number, cfg: LoaderConfiguration,
    stats: Success[1]): Pending {
    const candidate = ranges?.get(init.url);
    ranges?.delete(init.url);
    const early = candidate?.end === end ? candidate : undefined;
    if (early) early.takeOwnership();
    else candidate?.control.abort();
    const control = early?.control ?? new AbortController();
    const cancel = () => control.abort();
    const loader = { abort: cancel, destroy: cancel };
    const timer = setTimeout(cancel, cfg.timeout || 10000);
    let completeMap!: (data: Success | null) => void;
    const result = new Promise<Success | null>(resolve => { completeMap = resolve; });
    const started = early?.started ?? performance.now();
    const download = async (): Promise<Success | null> => {
      const response = early ? await early.response : await fetch(init.url, {
        headers: { Range: `bytes=0-${end - 1}` }, signal: control.signal
      });
      if (!response) throw new Error('Unavailable startup range');
      const range = response.headers.get('Content-Range');
      if (response.status !== 206 || !response.body ||
          (range && !matchesContentRange(range, 0, end - 1))) throw new Error('Invalid range');
      const reader = response.body.getReader();
      const bytes = new Uint8Array(end);
      let offset = 0;
      let first = 0;
      const snapshot = (): Success => [
        { code: 206, url: response.url, data: bytes.buffer },
        { ...stats, loading: { start: started, first, end: performance.now() } }, init, response
      ];
      for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
        const { value } = chunk;
        if (!first) first = performance.now();
        bytes.set(value, offset);
        const previous = offset;
        offset += value.length;
        if (previous < init.rangeEnd! && offset >= init.rangeEnd!) {
          if (range && !control.signal.aborted) {
            // If the whole fragment arrived together, normal demuxing can
            // initialize MSE immediately. Avoid a second initialization append.
            onMap?.(init, offset < end ? bytes.slice(0, init.rangeEnd) : undefined);
          }
          completeMap(sliceRange(snapshot(), init));
        }
      }
      if (offset !== end) throw new Error('Incomplete range');
      return sliceRange(snapshot(), media);
    };
    const remaining = download().catch(() => {
      cancel();
      completeMap(null);
      return null;
    }).finally(() => clearTimeout(timer));
    requests.set(init.frag.type, { context: media, loader, result: remaining });
    // Ownership of cancellation transfers to the media request on map delivery.
    return { context: init, loader: { abort: cancel }, result };
  }

  class FirstLoader extends Base {
    private borrowed?: any;
    private abortBorrowed?: () => void;
    private cancelled = false;
    constructor(private settings: HlsConfig) { super(settings); }

    load(ctx: Context, cfg: LoaderConfiguration, cb: Callbacks) {
      const track = ctx.frag.type;
      if (track === 'main' && !ctx.part) {
        canPredict = !this.settings.xhrSetup && !this.settings.fetchSetup && typeof fetch !== 'undefined';
      }
      if ((track !== 'main' && track !== 'audio') || ctx.part) return super.load(ctx, cfg, cb);
      if (ctx.frag.sn === 'initSegment') {
        const media = !attempted.has(track) && firstMedia(ctx);
        if (!media) return super.load(ctx, cfg, cb);
        const end = combinedEnd(ctx, media);
        if (!end) {
          super.load(ctx, cfg, cb);
          // Avoid competing with the map on slow links or duplicating a large unknown range.
          if (parallel && media.url !== ctx.url && (media.rangeEnd ?? 0) - (media.rangeStart ?? 0) <= 1024 * 1024) {
            requests.set(track, start(media, cfg, this.settings));
          }
          return;
        }
        if (/^https?:/.test(ctx.url) && typeof ReadableStream !== 'undefined' && typeof fetch === 'function'
            && !this.settings.xhrSetup && !this.settings.fetchSetup) {
          return this.consume(streamMap(ctx, media, end, cfg, this.stats), ctx, cfg, cb);
        }
        const combined = start({ ...ctx, rangeEnd: end }, cfg, this.settings);
        const result = combined.result.then(data => {
          if (this.cancelled || !data) return null;
          const [response, , , network] = data;
          const range = network?.getResponseHeader?.('Content-Range');
          if (range && !matchesContentRange(range, 0, end - 1)) return null;
          if (response.code !== 206 || !(response.data instanceof ArrayBuffer)
              || response.data.byteLength !== end) return null;
          // Retain only the matching media range, never the intervening index.
          requests.set(track, {
            context: media, result: Promise.resolve(sliceRange(data, media)), loader: undefined
          });
          return sliceRange(data, ctx);
        });
        return this.consume({ ...combined, result }, ctx, cfg, cb);
      }
      attempted.add(track);
      const predicted = hint && hint.context.frag === ctx.frag;
      const pending = predicted ? hint : requests.get(track);
      if (predicted) {
        clearTimeout(expiry);
        hint = undefined;
      }
      requests.delete(track);
      const match = pending?.context;
      if (!pending || !match || match.frag !== ctx.frag || match.url !== ctx.url ||
          match.rangeStart !== ctx.rangeStart || match.rangeEnd !== ctx.rangeEnd) {
        pending?.loader?.destroy();
        return super.load(ctx, cfg, cb);
      }
      return this.consume(pending, ctx, cfg, cb);
    }

    private consume({ loader, result }: Pending, ctx: Context, cfg: LoaderConfiguration, cb: Callbacks) {
      this.borrowed = loader;
      this.context = ctx;
      this.abortBorrowed = () => cb.onAbort?.(this.stats, ctx, null);
      result.then(data => {
        if (this.cancelled) return;
        this.abortBorrowed = undefined;
        if (!data) {
          loader?.destroy?.();
          this.borrowed = undefined;
          return super.load(ctx, cfg, cb);
        }
        const [response, stats, , network] = data;
        Object.assign(this.stats, stats);
        cb.onProgress?.(this.stats, ctx, response.data as ArrayBuffer, network);
        if (!this.cancelled) cb.onSuccess(response, this.stats, ctx, network);
      });
    }

    abort() {
      this.cancelled = true;
      const notify = this.abortBorrowed;
      this.abortBorrowed = undefined;
      this.borrowed?.abort();
      notify?.();
      super.abort();
    }

    destroy() {
      this.cancelled = true;
      this.abortBorrowed = undefined;
      this.borrowed?.destroy?.();
      super.destroy();
    }
  }
  return { FirstLoader, clear, preview };
}

import type { EarlyHlsRange } from '@flux/core';
import type { LoaderCallbacks, LoaderConfiguration, PlaylistLoaderContext } from 'hls.js';

type Result = {
  url: string; text: string; started: number; first: number;
  end: number; size: number; response: Response;
  range?: EarlyHlsRange;
  playlists?: Map<string, MasterRequest>;
};

export type MasterRequest = Promise<Result | null>;

/** Consume a load-scoped request exactly once. All other requests, including
 * live refreshes, use the library loader. */
export function manifestLoader(Base: any, src: string, request: MasterRequest, ranges?: Map<string, EarlyHlsRange>): any {
  let available = true;
  let playlists: Map<string, MasterRequest> | undefined;
  return class extends Base {
    private stop?: () => void;

    load(ctx: PlaylistLoaderContext, cfg: LoaderConfiguration, cb: LoaderCallbacks<PlaylistLoaderContext>) {
      const url = new URL(ctx.url, document.baseURI).href;
      const master = available && ctx.type === 'manifest' && url === new URL(src, document.baseURI).href;
      const pending = master ? request : (ctx.type === 'level' || ctx.type === 'audioTrack') && playlists?.get(url);
      if (!pending) return super.load(ctx, cfg, cb);
      if (master) available = false;
      else playlists?.delete(url);
      this.context = ctx;
      let active = true;
      const timer = setTimeout(() => {
        if (!active) return;
        this.stop?.();
        super.load(ctx, cfg, cb);
      }, cfg.timeout || 10000);
      this.stop = () => {
        active = false;
        clearTimeout(timer);
        this.stop = undefined;
      };
      pending.then(result => {
        if (!active) return;
        this.stop?.();
        if (!result) return super.load(ctx, cfg, cb);
        if (master) playlists = result.playlists;
        if (result.range) ranges?.set(result.range.url, result.range);
        this.stats.loaded = this.stats.total = result.size;
        Object.assign(this.stats.loading, { start: result.started, first: result.first, end: result.end });
        cb.onSuccess({ url: result.url, data: result.text, code: result.response.status },
          this.stats, ctx, result.response);
      });
    }
    abort() { this.stop?.(); super.abort(); }
    destroy() { this.stop?.(); super.destroy(); }
  };
}

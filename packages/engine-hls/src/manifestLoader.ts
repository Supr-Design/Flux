import type { LoaderCallbacks, LoaderConfiguration, PlaylistLoaderContext } from 'hls.js';

type Result = {
  url: string; text: string; started: number; first: number;
  end: number; size: number; response: Response;
};

export type MasterRequest = Promise<Result | null>;

/** Consume a load-scoped request exactly once. All other requests, including
 * live refreshes, use the library loader. */
export function manifestLoader(Base: any, src: string, request: MasterRequest): any {
  let available = true;
  return class extends Base {
    private stop?: () => void;

    load(ctx: PlaylistLoaderContext, cfg: LoaderConfiguration, cb: LoaderCallbacks<PlaylistLoaderContext>) {
      if (!available || ctx.type !== 'manifest' || new URL(ctx.url, document.baseURI).href !== new URL(src, document.baseURI).href) {
        return super.load(ctx, cfg, cb);
      }
      available = false;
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
      request.then(result => {
        if (!active) return;
        this.stop?.();
        if (!result) return super.load(ctx, cfg, cb);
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

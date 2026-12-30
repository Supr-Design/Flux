/** Speculate only on simple, same-origin HLS variants. The engine still owns
 * playlist parsing, codec selection, redirects, retries and live refreshes. */
export function startupPlaylists(text: string, base: string): string[] {
  if (!text.startsWith('#EXTM3U') || !text.includes('#EXT-X-STREAM-INF:') ||
      /#EXT-X-(SESSION-KEY|DEFINE|CONTENT-STEERING|I-FRAMES-ONLY)/.test(text)) return [];
  const lines = text.split(/\r?\n/).map(line => line.trim());
  let lowest = Infinity;
  let variant = '';
  let audio = '';
  for (const [i, line] of lines.entries()) {
    if (!line.startsWith('#EXT-X-STREAM-INF:')) continue;
    const rate = Number(/[:,]BANDWIDTH=(\d+)/.exec(line)?.[1]);
    if (rate > 0 && rate < lowest && lines[i + 1] && !lines[i + 1].startsWith('#')) {
      lowest = rate;
      variant = lines[i + 1];
      audio = /[:,]AUDIO="([^"]+)"/.exec(line)?.[1] ?? '';
    }
  }
  const tracks = audio ? lines.filter(line => line.startsWith('#EXT-X-MEDIA:') &&
    /[:,]TYPE=AUDIO(?:,|$)/.test(line) && /[:,]GROUP-ID="([^"]+)"/.exec(line)?.[1] === audio) : [];
  const selected = tracks.find(line => /[:,]DEFAULT=YES(?:,|$)/.test(line))
    ?? tracks.find(line => /[:,]AUTOSELECT=YES(?:,|$)/.test(line)) ?? tracks[0];
  const urls = new Set<string>();
  for (const path of [variant, /[:,]URI="([^"]+)"/.exec(selected ?? '')?.[1]]) {
    if (!path) continue;
    try {
      const url = new URL(path, base);
      if (url.origin === new URL(base).origin && /^https?:$/.test(url.protocol) &&
          !url.username && !url.password && url.href !== base) urls.add(url.href);
    } catch { /* Leave invalid URIs to the manifest parser. */ }
  }
  return [...urls];
}

export interface EarlyManifest {
  url: string;
  started: number;
  first: number;
  end: number;
  text: string;
  size: number;
  response: Response;
  playlists?: Map<string, Promise<EarlyManifest | null>>;
}

export function readMaster(src: string, signal: AbortSignal, hint: (url: string) => void,
    overlapSingle = false): Promise<EarlyManifest | null> {
  const started = performance.now();
  return fetch(src, { signal, priority: 'high' }).then(async response => {
    const first = performance.now();
    if (!response.ok) return null;
    const text = await response.text();
    const end = performance.now();
    if (signal.aborted || !text.startsWith('#EXTM3U')) return null;
    const playlists = new Map<string, Promise<EarlyManifest | null>>();
    if (text.length <= 256 * 1024) {
      const single = overlapSingle && text.split('#EXT-X-STREAM-INF:').length === 2;
      for (const url of startupPlaylists(text, response.url)) {
        if (single) playlists.set(url, readMaster(url, signal, () => {}));
        else hint(url);
      }
    }
    return { url: response.url, started, first, end, text, response, playlists, size: new TextEncoder().encode(text).length };
  }).catch(() => null);
}

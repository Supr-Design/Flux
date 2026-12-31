import { matchesContentRange, type EarlyHlsRange } from '@flux/core';

// Only predict the contiguous first range of clear, byte-range VOD.
// The engine independently checks its parsed request before consuming it.
export function firstPlaylistRange(text: string, base: string) {
  if (!text.includes('#EXT-X-ENDLIST') || text.split('#EXT-X-MAP:').length !== 2 ||
      /#EXT-X-(KEY|SESSION|START|DISCONTINUITY|GAP|DEFINE|PART|SKIP|STREAM-INF)/.test(text)) return;
  const map = /^#EXT-X-MAP:URI="([^"]+)",BYTERANGE="(\d+)@0"\r?$/m.exec(text);
  const segment = /^#EXTINF:[^\n]*\n#EXT-X-BYTERANGE:(\d+)@(\d+)\r?\n([^\r\n#]+)/m.exec(text);
  if (!map || !segment || segment.index !== text.indexOf('#EXTINF:') || map.index > segment.index ||
      map[1] !== segment[3].trim()) return;
  const init = Number(map[2]), start = Number(segment[2]), end = start + Number(segment[1]);
  if (!init || start < init || start - init > 4096 || end <= start || end > 1024 * 1024) return;
  try {
    const url = new URL(map[1], base);
    if (/^https?:$/.test(url.protocol) && url.origin === new URL(base).origin && !url.username && !url.password)
      return { url: url.href, end };
  } catch { /* Leave malformed playlists to the engine. */ }
}

function prefetchRange(text: string, base: string, signal: AbortSignal): EarlyHlsRange | undefined {
  const range = firstPlaylistRange(text, base);
  if (!range) return;
  const control = new AbortController();
  const abort = () => control.abort();
  signal.addEventListener('abort', abort, { once: true });
  // After handoff, the fragment loader owns cancellation and timeout.
  const takeOwnership = () => signal.removeEventListener('abort', abort);
  const started = performance.now();
  const response = fetch(range.url, {
    headers: { Range: `bytes=0-${range.end - 1}` }, signal: control.signal, redirect: 'error'
  }).then(res => {
    if (res.status === 206 && matchesContentRange(res.headers.get('Content-Range'), 0, range.end - 1)) return res;
    control.abort();
    return null;
  }).catch(() => null);
  return { ...range, started, control, takeOwnership, response };
}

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
  range?: EarlyHlsRange;
  playlists?: Map<string, Promise<EarlyManifest | null>>;
}

export function readMaster(src: string, signal: AbortSignal, hint: (url: string) => void,
    overlapSingle = false, child = false): Promise<EarlyManifest | null> {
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
      const predict = single && text.split(/\r?\n/).filter(line =>
        line.startsWith('#EXT-X-MEDIA:') && /[:,]TYPE=AUDIO(?:,|$)/.test(line)).length <= 1;
      for (const url of startupPlaylists(text, response.url)) {
        if (single) playlists.set(url, readMaster(url, signal, () => {}, false, predict));
        else hint(url);
      }
    }
    const range = child && !document.hidden && !(navigator as any).connection?.saveData && text.length <= 256 * 1024 && response.url === src
      ? prefetchRange(text, src, signal) : undefined;
    return { url: response.url, range, started, first, end, text, response, playlists, size: new TextEncoder().encode(text).length };
  }).catch(() => null);
}

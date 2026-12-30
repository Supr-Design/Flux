import { matchesContentRange } from '@flux/core';
import type { EarlyDash } from '@flux/core';

const MAX_GAP = 4096;
const MAX_BYTES = 1024 * 1024;
const TIMEOUT = 8000;

interface Target { url: string; init: string; index: string; end: number }

const children = (node: Element, name: string) => [...node.children].filter(child => child.localName === name);

/** Predict the first files of a simple on-demand package. Anything unusual is left to dash.js. */
export function startupTargets(text: string, base: string, videoBitrate: number): Target[] {
  const mpd = new DOMParser().parseFromString(text, 'text/xml').documentElement;
  if (mpd.localName !== 'MPD' || mpd.getAttribute('type') === 'dynamic') return [];
  const period = children(mpd, 'Period')[0];
  if (!period) return [];
  const sets = children(period, 'AdaptationSet');
  if (sets.some(set => children(set, 'ContentProtection').length)) return [];
  const targets: Target[] = [];
  for (const kind of ['video', 'audio']) {
    const matching = sets.filter(set => {
      const type = set.getAttribute('contentType') ?? set.getAttribute('mimeType')
        ?? children(set, 'Representation')[0]?.getAttribute('mimeType');
      return type?.startsWith(kind);
    });
    // Several sets mean a language or codec choice, which belongs to dash.js.
    if (matching.length !== 1) continue;
    const reps = children(matching[0], 'Representation')
      .map(rep => ({ rep, rate: Number(rep.getAttribute('bandwidth')) }))
      .sort((a, b) => a.rate - b.rate);
    if (!reps.length || (kind === 'audio' && reps.length > 1)) continue;
    const { rep } = reps.filter(({ rate }) => rate <= videoBitrate).at(-1) ?? reps[0];
    const segment = children(rep, 'SegmentBase')[0];
    const init = segment && children(segment, 'Initialization')[0];
    const index = segment?.getAttribute('indexRange') ?? '';
    const range = init?.getAttribute('range') ?? '';
    const a = /^0-(\d+)$/.exec(range);
    const b = /^(\d+)-(\d+)$/.exec(index);
    if (!a || !b || init.hasAttribute('sourceURL') || children(rep, 'ContentProtection').length) continue;
    const gap = Number(b[1]) - Number(a[1]) - 1;
    const end = Number(b[2]);
    if (gap < 0 || gap > MAX_GAP || end < Number(b[1]) || end >= MAX_BYTES) continue;
    try {
      let url = base;
      let single = true;
      for (const node of [mpd, period, matching[0], rep]) {
        const bases = children(node, 'BaseURL');
        if (bases.length > 1) single = false;
        if (bases[0]) url = new URL(bases[0].textContent!.trim(), url).href;
      }
      if (single && url !== base && /^https?:/.test(url)) targets.push({ url, init: range, index, end });
    } catch { /* Leave invalid URLs to dash.js. */ }
  }
  return targets;
}

/** Fetch the manifest, then the first index and setup data, while dash.js is still downloading. */
export function readDash(src: string, videoBitrate: number, prefetch: boolean): EarlyDash {
  const controller = new AbortController();
  const signal = controller.signal;
  const timer = setTimeout(() => controller.abort(), TIMEOUT);
  const ranges: EarlyDash['ranges'] = new Map();

  const readRange = async ({ url, end }: Target) => {
    // Stop before the body when a server ignores ranges and offers the whole file.
    const stop = new AbortController();
    const abort = () => stop.abort();
    signal.addEventListener('abort', abort, { once: true });
    try {
      const response = await fetch(url, { headers: { Range: `bytes=0-${end}` }, signal: stop.signal });
      if (response.status !== 206 || !matchesContentRange(response.headers.get('Content-Range'), 0, end)) {
        abort();
        return null;
      }
      const data = await response.arrayBuffer();
      return data.byteLength === end + 1 ? data : null;
    } catch {
      return null;
    } finally {
      signal.removeEventListener('abort', abort);
    }
  };

  const manifest = (async () => {
    try {
      const response = await fetch(src, { signal, priority: 'high' });
      if (!response.ok) return null;
      const text = await response.text();
      // A live manifest must be current when dash.js starts its clock, so let dash.js fetch it.
      if (signal.aborted || !/<MPD[\s>]/.test(text) || /<MPD[^>]*\stype\s*=\s*["']dynamic/.test(text)) return null;
      const url = response.url || src;
      if (prefetch && text.length <= 256 * 1024) {
        for (const target of startupTargets(text, url, videoBitrate)) {
          ranges.set(target.url, { init: target.init, index: target.index, data: readRange(target) });
        }
      }
      return { url, text };
    } catch {
      return null;
    }
  })();
  void manifest.then(() => Promise.all([...ranges.values()].map(range => range.data))).then(() => clearTimeout(timer));

  return { manifest, ranges, abort: () => { clearTimeout(timer); controller.abort(); } };
}

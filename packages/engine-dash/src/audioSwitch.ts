// Only predict URLs for unambiguous, single-period VOD. Leave timelines,
// alternative base URLs and multi-bitrate audio to the dash.js scheduler.
export function audioWindow(manifest: any, index: number, time: number): string[] {
  const period = manifest?.Period?.[0];
  const set = period?.AdaptationSet?.[index];
  const rep = set?.Representation?.[0];
  const template = rep?.SegmentTemplate ?? set?.SegmentTemplate;
  if (manifest?.type !== 'static' || manifest.Period?.length !== 1 || period.start ||
      set?.Representation?.length !== 1 || !rep?.mimeType?.startsWith('audio/') ||
      [manifest, period, set, rep].some(node => node.BaseURL?.length || node.ContentProtection?.length) ||
      !template || template.SegmentTimeline || template.presentationTimeOffset ||
      !Number.isFinite(time) || time < 0 || !/^[\w-]+$/.test(String(rep.id ?? ''))) return [];
  const duration = template.duration / (template.timescale ?? 1);
  const start = Number(template.startNumber ?? 1);
  if (!(duration >= 1 && duration <= 10) || !Number.isSafeInteger(start) ||
      !(rep.bandwidth > 0 && rep.bandwidth <= 384000)) return [];
  const segment = Math.floor(time / duration);
  if ((segment + 1) * duration >= manifest.mediaPresentationDuration) return [];
  const paths = [template.initialization, template.media, template.media];
  if (!paths.every(path => typeof path === 'string') || !/\$Number(?:%0[1-9]d)?\$/.test(template.media)) return [];
  try {
    const base = new URL(manifest.url);
    if (!/^https?:$/.test(base.protocol)) return [];
    const urls = paths.map((path, i) => {
      const relative = path.replaceAll('$RepresentationID$', String(rep.id))
        .replace(/\$Number(?:%0([1-9])d)?\$/g, (_: string, digits: string) =>
          String(start + segment + i - 1).padStart(Number(digits), '0'));
      if (!/^[\w./-]+$/.test(relative) || relative.startsWith('/') || relative.includes('..')) return '';
      return new URL(relative, base).href;
    });
    return urls.every(Boolean) ? urls : [];
  } catch {
    return [];
  }
}

// Populate the normal HTTP cache without holding the media in JS. Never
// delay the native switch indefinitely if the CDN is slow or uncacheable.
export async function warmAudio(urls: string[], controller: AbortController, current: () => string[]) {
  const timer = setTimeout(() => controller.abort(), 6000);
  const load = async (url: string) => {
    const response = await fetch(url, { signal: controller.signal, redirect: 'error', priority: 'high' });
    if (!response.ok || !response.body) throw new Error('Audio prefetch unavailable');
    const reader = response.body.getReader();
    let bytes = 0;
    while (!controller.signal.aborted) {
      const chunk = await reader.read();
      if (chunk.done) return;
      bytes += chunk.value.byteLength;
      if (bytes > 512 * 1024) throw new Error('Audio segment too large');
    }
  };
  try {
    await Promise.all(urls.map(load));
    // The playhead can cross a segment boundary while downloads are in flight.
    // Fill only the missing part of the new window, within the same deadline.
    if (!controller.signal.aborted) {
      await Promise.all(current().filter(url => !urls.includes(url)).map(load));
    }
  } catch {
    controller.abort();
  } finally {
    clearTimeout(timer);
  }
}

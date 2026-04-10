import { SourceType } from './types';

const MIME_TO_SOURCE: Array<{ pattern: RegExp; type: SourceType }> = [
  { pattern: /application\/(vnd\.apple\.mpegurl|x-mpegurl)/i, type: 'hls' },
  { pattern: /application\/dash\+xml/i, type: 'dash' },
  { pattern: /video\/mp4/i, type: 'mp4' },
  { pattern: /video\/webm/i, type: 'webm' }
];

function detectFromMimeType(mimeType?: string | null): SourceType {
  if (!mimeType) return 'auto';
  for (const mapping of MIME_TO_SOURCE) {
    if (mapping.pattern.test(mimeType)) {
      return mapping.type;
    }
  }
  return 'auto';
}

function getPathLikeUrl(src: string): string {
  try {
    const parsed = new URL(src);
    return `${parsed.pathname}${parsed.search}`.toLowerCase();
  } catch {
    return src.toLowerCase();
  }
}

export function detectSourceType(src: string, mimeType?: string | null): SourceType {
  const fromMime = detectFromMimeType(mimeType);
  if (fromMime !== 'auto') {
    return fromMime;
  }

  const url = getPathLikeUrl(src);
  if (url.includes('.m3u8')) return 'hls';
  if (url.includes('.mpd')) return 'dash';
  if (url.includes('.webm')) return 'webm';
  if (url.includes('.mp4')) return 'mp4';

  // Some CDNs expose format in query params instead of path extension.
  if (/(format|type)=(m3u8|hls)/i.test(url)) return 'hls';
  if (/(format|type)=(mpd|dash)/i.test(url)) return 'dash';

  return 'auto';
}

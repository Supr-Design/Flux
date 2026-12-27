import type { EarlyDash } from '@flux/core';

/** Fields used from dash.js request and response interceptors. */
interface MediaRequest {
  url: string;
  credentials?: string;
  headers?: Record<string, string>;
  customData?: { request?: { type?: string; range?: string | null; representation?: { range?: unknown; indexRange?: unknown } | null } };
}
interface MediaResponse {
  url?: string;
  status?: number;
  data?: unknown;
  headers?: Headers | Record<string, string>;
  request?: MediaRequest;
}

const MAX_GAP = 4096;
const MAX_BYTES = 1024 * 1024;

function parseRange(value: unknown): [number, number] | null {
  const match = /^(\d+)-(\d+)$/.exec(String(value ?? ''));
  return match ? [Number(match[1]), Number(match[2])] : null;
}

function contentRange(headers: MediaResponse['headers']) {
  if (headers instanceof Headers) return headers.get('Content-Range');
  return Object.entries(headers ?? {}).find(([key]) => key.toLowerCase() === 'content-range')?.[1];
}

function matches(value: string | null | undefined, start: number, end: number) {
  const m = /^bytes (\d+)-(\d+)\/(\d+|\*)$/i.exec(value?.trim() ?? '');
  return m && Number(m[1]) === start && Number(m[2]) === end &&
    (m[3] === '*' || Number(m[3]) > end);
}

function discard<T extends MediaResponse>(response: T): T {
  response.status = 0;
  response.data = undefined;
  return response;
}

/**
 * dash.js reads the segment index, then the initialization data, in two round trips. On-demand
 * packages store them side by side at the start of the file, so widen the index request to cover
 * both and answer the initialization request from memory. Each file is attempted once.
 */
export function startupRange(early?: EarlyDash, merge = true) {
  let manifestTaken = false;
  const attempted = new Set<string>();
  const widened = new WeakMap<MediaRequest, { url: string; range: string; initEnd: number; start: number; end: number }>();
  const initData = new Map<string, ArrayBuffer>();
  const served = new WeakMap<MediaRequest, { url: string; data: ArrayBuffer | string; blobUrl: string }>();
  const blobUrls = new Set<string>();
  const retries = new Set<AbortController>();
  let active = true;

  const release = (blobUrl: string) => {
    if (blobUrls.delete(blobUrl)) URL.revokeObjectURL(blobUrl);
  };

  // Interceptors cannot skip the transfer, so point it at the bytes already in memory.
  const serve = <T extends MediaRequest>(request: T, data: ArrayBuffer | string, url = request.url): T => {
    const blobUrl = URL.createObjectURL(new Blob([data]));
    blobUrls.add(blobUrl);
    served.set(request, { url, data, blobUrl });
    request.url = blobUrl;
    if (request.headers) delete request.headers.Range;
    return request;
  };

  const onRequest = async <T extends MediaRequest>(request: T): Promise<T> => {
    const info = request.customData?.request;
    if (info?.type === 'MPD' && early && !manifestTaken) {
      manifestTaken = true;
      const manifest = await early.manifest;
      return active && manifest ? serve(request, manifest.text, manifest.url) : request;
    }
    if (!merge) return request;
    const range = String(info?.range ?? '');
    const init = parseRange(info?.representation?.range);
    if (!active || !init || !range || !request.headers) return request;

    if (range === String(info?.representation?.range)) {
      const key = `${request.url} ${range}`;
      const data = initData.get(key);
      if (!data) return request;
      initData.delete(key);
      return serve(request, data);
    }

    const index = parseRange(info?.representation?.indexRange);
    if (!index || range !== String(info?.representation?.indexRange) || attempted.has(request.url)) return request;
    const [initStart, initEnd] = init;
    const [start, end] = index;
    if (initStart !== 0 || start <= initEnd || start - initEnd - 1 > MAX_GAP || end < start || end >= MAX_BYTES) return request;
    attempted.add(request.url);
    const ahead = early?.ranges.get(request.url);
    if (ahead?.index === range && ahead.init === String(info?.representation?.range)) {
      const data = await ahead.data;
      if (!active) return request;
      if (data) {
        initData.set(`${request.url} 0-${initEnd}`, data.slice(0, initEnd + 1));
        return serve(request, data.slice(start));
      }
      // This file already refused or missed a combined range. Send the original request.
      return request;
    }
    widened.set(request, { url: request.url, range, initEnd, start, end });
    request.headers.Range = `bytes=0-${end}`;
    return request;
  };

  const onResponse = async <T extends MediaResponse>(response: T): Promise<T> => {
    const request = response.request;
    if (!request) return response;

    const local = served.get(request);
    if (local) {
      served.delete(request);
      release(local.blobUrl);
      if (!active) return discard(response);
      // Use the bytes directly, so a policy that blocks blob requests has no effect.
      response.url = local.url;
      response.status = 200;
      response.data = local.data;
      return response;
    }

    const merged = widened.get(request);
    if (!merged) return response;
    widened.delete(request);
    const { url, range, initEnd, start, end } = merged;
    if (!active) return discard(response);
    // Never split an unverifiable partial response, even if its length looks right.
    if (response.status === 206 && matches(contentRange(response.headers), 0, end) && response.data instanceof ArrayBuffer && response.data.byteLength === end + 1) {
      initData.set(`${url} 0-${initEnd}`, response.data.slice(0, initEnd + 1));
      response.data = response.data.slice(start);
      return response;
    }
    // A server that ignores ranges sends the whole file, exactly as it would have for the index alone.
    if (response.status === 200) return response;
    // Repeat the original request now. The library would otherwise wait a second before retrying.
    const headers = { ...request.headers, Range: `bytes=${range}` };
    request.headers = headers;
    const controller = new AbortController();
    retries.add(controller);
    const timeout = setTimeout(() => controller.abort(), 5000);
    const credentials = request.credentials;
    try {
      const retry = await fetch(url, {
        headers, signal: controller.signal,
        credentials: credentials === 'include' || credentials === 'omit' ? credentials : 'same-origin'
      });
      const actual = retry.headers.get('Content-Range');
      if (retry.status === 206 && actual && !matches(actual, start, end)) {
        controller.abort();
        return discard(response);
      }
      const data = retry.ok ? await retry.arrayBuffer() : undefined;
      if (!active || controller.signal.aborted ||
          (retry.status === 206 && data?.byteLength !== end - start + 1)) return discard(response);
      response.status = retry.status;
      response.data = data;
      response.url = retry.url || url;
      response.headers = Object.fromEntries(retry.headers.entries());
    } catch {
      return discard(response);
    } finally {
      clearTimeout(timeout);
      retries.delete(controller);
    }
    return response;
  };

  const clear = () => {
    active = false;
    early?.abort();
    for (const retry of retries) retry.abort();
    retries.clear();
    initData.clear();
    for (const blobUrl of [...blobUrls]) release(blobUrl);
  };

  return { onRequest, onResponse, clear };
}

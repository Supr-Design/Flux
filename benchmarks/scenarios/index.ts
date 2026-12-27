import { BenchmarkScenarioId, BenchmarkSource } from '../adapters/types';

export const benchmarkSources: Record<BenchmarkSource['key'], BenchmarkSource> = {
  mp4: {
    key: 'mp4',
    src: new URL('../films/bunny/trailer.mp4', location.href).href,
    mimeType: 'video/mp4',
    typeHint: 'mp4',
    live: false
  },
  hlsVod: {
    key: 'hlsVod',
    src: new URL('../films/sintel/master.m3u8', location.href).href,
    typeHint: 'hls',
    live: false
  },
  dashVod: {
    key: 'dashVod',
    src: new URL('../films/sintel/trailer.mpd', location.href).href,
    typeHint: 'dash',
    live: false
  },
  hlsLive: {
    key: 'hlsLive',
    src: 'https://cmafref.akamaized.net/cmaf/live-ull/2006350/akambr/out.m3u8',
    typeHint: 'hls',
    live: true
  }
};

export const scenarioToSource: Record<BenchmarkScenarioId, BenchmarkSource> = {
  'mp4-progressive': benchmarkSources.mp4,
  'hls-vod': benchmarkSources.hlsVod,
  'dash-vod': benchmarkSources.dashVod,
  'hls-matched': {
    ...benchmarkSources.hlsVod, src: new URL('../films/sintel/matched.m3u8', location.href).href
  },
  'dash-matched': {
    ...benchmarkSources.dashVod, src: new URL('../films/sintel/matched.mpd', location.href).href
  },
  'dash-indexed': {
    ...benchmarkSources.dashVod, src: new URL('../films/sintel/trailer-indexed.mpd', location.href).href
  },
  'dash-indexed-matched': {
    ...benchmarkSources.dashVod, src: new URL('../films/sintel/matched-indexed.mpd', location.href).href
  },
  'hls-live': benchmarkSources.hlsLive,
  'throttled-network': benchmarkSources.hlsVod,
  'cpu-pressure': benchmarkSources.hlsVod
};

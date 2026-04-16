import { BenchmarkScenarioId, BenchmarkSource } from '../adapters/types';

export const benchmarkSources: Record<BenchmarkSource['key'], BenchmarkSource> = {
  mp4: {
    key: 'mp4',
    src: 'https://cdn.bitmovin.com/content/assets/art-of-motion-dash-hls-progressive/MI201109210084_mpeg-4_hd_high_1080p25_10mbits.mp4',
    mimeType: 'video/mp4',
    typeHint: 'mp4',
    live: false
  },
  hlsVod: {
    key: 'hlsVod',
    src: 'https://cdn.bitmovin.com/content/assets/art-of-motion-dash-hls-progressive/m3u8s/f08e80da-bf1d-4e3d-8899-f0f6155f6efa.m3u8',
    typeHint: 'hls',
    live: false
  },
  dashVod: {
    key: 'dashVod',
    src: 'https://cdn.bitmovin.com/content/assets/art-of-motion-dash-hls-progressive/mpds/f08e80da-bf1d-4e3d-8899-f0f6155f6efa.mpd',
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
  'hls-live': benchmarkSources.hlsLive,
  'throttled-network': benchmarkSources.hlsVod,
  'cpu-pressure': benchmarkSources.hlsVod
};

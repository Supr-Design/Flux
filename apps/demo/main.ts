import { createPlayer } from '@flux/player';
import '@flux/ui-default/styles/player.css';

const DEMO_SOURCES = {
  hls: 'https://cdn.bitmovin.com/content/assets/art-of-motion-dash-hls-progressive/m3u8s/f08e80da-bf1d-4e3d-8899-f0f6155f6efa.m3u8',
  dash: 'https://cdn.bitmovin.com/content/assets/art-of-motion-dash-hls-progressive/mpds/f08e80da-bf1d-4e3d-8899-f0f6155f6efa.mpd',
  mp4: 'https://cdn.bitmovin.com/content/assets/art-of-motion-dash-hls-progressive/MI201109210084_mpeg-4_hd_high_1080p25_10mbits.mp4',
  poster: 'https://cdn.bitmovin.com/content/assets/art-of-motion-dash-hls-progressive/poster.jpg',
  thumbnailVtt: 'https://cdn.bitmovin.com/content/assets/art-of-motion-dash-hls-progressive/thumbnails/f08e80da-bf1d-4e3d-8899-f0f6155f6efa.vtt',
};

// Sintel — multiple audio tracks & subtitles
const SINTEL_SOURCES = {
  hls: 'https://cdn.bitmovin.com/content/assets/sintel/hls/playlist.m3u8',
  dash: 'https://cdn.bitmovin.com/content/assets/sintel/sintel.mpd',
  poster: 'https://cdn.bitmovin.com/content/assets/sintel/poster.png',
};

const LIVE_SOURCES = {
  cmafDash: 'https://cmafref.akamaized.net/cmaf/live-ull/2006350/akambr/out.mpd'
};

const sourceInput = document.getElementById('sourceUrl') as HTMLInputElement;
const vttInput = document.getElementById('vttUrl') as HTMLInputElement;
const vttBadge = document.getElementById('vttBadge')!;
const toggleVttBtn = document.getElementById('toggleVtt') as HTMLButtonElement;
const qoePanel = document.getElementById('qoePanel')!;
const stateDump = document.getElementById('stateDump')!;

// Pre-fill inputs with default assets
sourceInput.value = DEMO_SOURCES.hls;
vttInput.value = DEMO_SOURCES.thumbnailVtt;

let vttEnabled = true;

const getVttUrl = (): string | undefined => {
  if (!vttEnabled) return undefined;
  const val = vttInput.value.trim();
  return val.length > 0 ? val : undefined;
};

const qoeState = {
  startupTimeMs: null as number | null,
  manifestLoadMs: null as number | null,
  firstFrameMs: null as number | null,
  rebufferCount: 0,
  totalRebufferMs: 0,
  bitrate: null as number | null,
  droppedFrames: null as number | null,
  lastError: null as string | null,
  recentEvents: [] as string[]
};

const formatMetric = (value: number | null, suffix = 'ms') => {
  if (value === null || Number.isNaN(value)) {
    return 'n/a';
  }
  return `${Math.round(value)}${suffix}`;
};

const formatBitrate = (bitrate: number | null) => {
  if (!bitrate) {
    return 'n/a';
  }
  return `${Math.round(bitrate / 1000)} kbps`;
};

const renderQoe = () => {
  qoePanel.innerText = [
    `Startup: ${formatMetric(qoeState.startupTimeMs)}`,
    `Manifest Load: ${formatMetric(qoeState.manifestLoadMs)}`,
    `First Frame: ${formatMetric(qoeState.firstFrameMs)}`,
    `Rebuffers: ${qoeState.rebufferCount}`,
    `Total Rebuffer: ${formatMetric(qoeState.totalRebufferMs)}`,
    `Bitrate: ${formatBitrate(qoeState.bitrate)}`,
    `Dropped Frames: ${qoeState.droppedFrames ?? 'n/a'}`,
    `Last Error: ${qoeState.lastError ?? 'none'}`,
    '',
    'Recent QoE Events:',
    ...(qoeState.recentEvents.length > 0 ? qoeState.recentEvents : ['none'])
  ].join('\n');
};

// Custom Theme Override
const redTheme = {
  colors: {
    brandPrimary: '#ef4444',
    background: '#1a0000',
    surface: 'rgba(50, 0, 0, 0.7)',
  }
};

const analyticsAdapter = (event: string, payload: any) => {
  const qoe = payload?.qoe;
  if (qoe) {
    qoeState.startupTimeMs = qoe.startupTimeMs ?? qoeState.startupTimeMs;
    qoeState.manifestLoadMs = qoe.manifestLoadMs ?? qoeState.manifestLoadMs;
    qoeState.firstFrameMs = qoe.firstFrameMs ?? qoeState.firstFrameMs;
    qoeState.rebufferCount = qoe.rebufferCount ?? qoeState.rebufferCount;
    qoeState.totalRebufferMs = qoe.totalRebufferMs ?? qoeState.totalRebufferMs;
    qoeState.bitrate = qoe.bitrate ?? qoeState.bitrate;
    qoeState.droppedFrames = qoe.droppedFrames ?? qoeState.droppedFrames;
  }

  if (event.startsWith('error')) {
    qoeState.lastError = payload?.message || payload?.code || 'unknown';
  }

  qoeState.recentEvents.unshift(`${event} ${JSON.stringify(payload)}`);
  if (qoeState.recentEvents.length > 8) {
    qoeState.recentEvents.length = 8;
  }

  renderQoe();
};

const player = createPlayer('#player', {
  source: {
    src: DEMO_SOURCES.hls,
    poster: DEMO_SOURCES.poster,
    thumbnailVtt: getVttUrl()
  },
  theme: 'dark',
  analytics: {
    adapter: analyticsAdapter
  },
  devtools: true
});

const loadSource = (src: string) => {
  sourceInput.value = src;
  player.load({ src, thumbnailVtt: getVttUrl() }).catch(console.error);
};

let devtoolsVisible = true;

// Update state dump
// Usually we wouldn't poll, we can listen to events
player.on('state:change', () => {
  stateDump.innerText = JSON.stringify(player.getState(), null, 2);
});

stateDump.innerText = JSON.stringify(player.getState(), null, 2);
renderQoe();

// Controls
document.getElementById('loadBtn')?.addEventListener('click', () => {
  loadSource(sourceInput.value);
});

document.getElementById('loadHls')?.addEventListener('click', () => {
  loadSource(DEMO_SOURCES.hls);
});

document.getElementById('loadDash')?.addEventListener('click', () => {
  loadSource(DEMO_SOURCES.dash);
});

document.getElementById('loadMp4')?.addEventListener('click', () => {
  loadSource(DEMO_SOURCES.mp4);
});

document.getElementById('loadSintelHls')?.addEventListener('click', () => {
  player.load({ src: SINTEL_SOURCES.hls, poster: SINTEL_SOURCES.poster, thumbnailVtt: getVttUrl() }).catch(console.error);
  sourceInput.value = SINTEL_SOURCES.hls;
});

document.getElementById('loadSintelDash')?.addEventListener('click', () => {
  player.load({ src: SINTEL_SOURCES.dash, poster: SINTEL_SOURCES.poster, thumbnailVtt: getVttUrl() }).catch(console.error);
  sourceInput.value = SINTEL_SOURCES.dash;
});

document.getElementById('loadLiveDash')?.addEventListener('click', () => {
  player.load({ src: LIVE_SOURCES.cmafDash, thumbnailVtt: getVttUrl() }).catch(console.error);
  sourceInput.value = LIVE_SOURCES.cmafDash;
});

document.getElementById('themeSelect')?.addEventListener('change', (e) => {
  const val = (e.target as HTMLSelectElement).value;
  if (val === 'custom') {
    player.setTheme(redTheme);
  } else {
    player.setTheme(val);
  }
});

document.getElementById('toggleDevtools')?.addEventListener('click', () => {
  devtoolsVisible = !devtoolsVisible;
  player.setDevtoolsVisible?.(devtoolsVisible);
});

toggleVttBtn.addEventListener('click', () => {
  vttEnabled = !vttEnabled;
  vttBadge.textContent = vttEnabled ? 'ON' : 'OFF';
  vttBadge.className = vttEnabled ? 'badge' : 'badge off';
  toggleVttBtn.textContent = vttEnabled ? 'Disable' : 'Enable';
  // Reload current source with updated VTT setting
  player.load({ src: sourceInput.value, thumbnailVtt: getVttUrl() }).catch(console.error);
});

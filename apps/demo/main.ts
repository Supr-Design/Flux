import { createPlayer } from '@flux/player';
// We also import the UI default styles or just let bundler discover if needed.
// Vite will statically analyze imports, so we need to inject CSS
import '@flux/ui-default/styles/player.css';

const sourceInput = document.getElementById('sourceUrl') as HTMLInputElement;
const qoePanel = document.getElementById('qoePanel')!;
const stateDump = document.getElementById('stateDump')!;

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
    src: sourceInput.value
  },
  theme: 'dark',
  analytics: {
    adapter: analyticsAdapter
  },
  devtools: true
});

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
  player.load({ src: sourceInput.value }).catch(console.error);
});

document.getElementById('loadHls')?.addEventListener('click', () => {
  // This stream has multiple audio tracks and subtitles
  sourceInput.value = 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8';
  player.load({ src: sourceInput.value }).catch(console.error);
});

document.getElementById('loadDash')?.addEventListener('click', () => {
  sourceInput.value = 'https://bitdash-a.akamaihd.net/content/sintel/sintel.mpd';
  player.load({ src: sourceInput.value }).catch(console.error);
});

document.getElementById('loadMp4')?.addEventListener('click', () => {
  sourceInput.value = 'http://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4';
  player.load({ src: sourceInput.value }).catch(console.error);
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

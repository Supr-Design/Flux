import { createPlayer } from '@flux/player';
import type { PlayerSource } from '@flux/core';
import '@flux/ui-default/styles/player.css';

const media = (name: string) => new URL('media/' + name, document.baseURI).href;
const DEMO_SOURCES = {
  hls: media('master.m3u8'),
  dash: media('afterglow.mpd'),
  mp4: media('afterglow.mp4'),
  poster: media('afterglow.jpg'),
  thumbnailVtt: media('afterglow.vtt'),
};

const SINTEL_SOURCES = {
  hls: 'https://cdn.bitmovin.com/content/assets/sintel/hls/playlist.m3u8',
  dash: 'https://cdn.bitmovin.com/content/assets/sintel/sintel.mpd',
  poster: 'https://cdn.bitmovin.com/content/assets/sintel/poster.png',
};

const LIVE_SOURCES = {
  cmafDash: 'https://cmafref.akamaized.net/cmaf/live-ull/2006350/akambr/out.mpd'
};

const AV1_SOURCES = {
  dash: 'https://storage.googleapis.com/bitmovin-demos/av1/stream.mpd'
};

const sourceInput = document.getElementById('sourceUrl') as HTMLInputElement;
const presetSelect = document.getElementById('presetSelect') as HTMLSelectElement;
const vttInput = document.getElementById('vttUrl') as HTMLInputElement;
const speedSelect = document.getElementById('speedSelect') as HTMLSelectElement;
const themeToggle = document.getElementById('themeToggle') as HTMLInputElement;
const devtoolsToggle = document.getElementById('devtoolsToggle') as HTMLInputElement;
const stateDump = document.getElementById('stateDump') as HTMLElement;
const eventLog = document.getElementById('eventLog') as HTMLElement;

const statusPlayback = document.getElementById('statusPlayback') as HTMLElement;
const statusTime = document.getElementById('statusTime') as HTMLElement;
const statusQuality = document.getElementById('statusQuality') as HTMLElement;
const statusAudio = document.getElementById('statusAudio') as HTMLElement;
const statusSubtitle = document.getElementById('statusSubtitle') as HTMLElement;
const statusLive = document.getElementById('statusLive') as HTMLElement;

const kpiStartup = document.getElementById('kpiStartup') as HTMLElement;
const kpiRebuffers = document.getElementById('kpiRebuffers') as HTMLElement;
const kpiBitrate = document.getElementById('kpiBitrate') as HTMLElement;
const kpiDropped = document.getElementById('kpiDropped') as HTMLElement;
const traceChart = document.getElementById('traceChart') as HTMLElement;
const traceFootnote = document.getElementById('traceFootnote') as HTMLElement;
const tabShowcase = document.getElementById('tabShowcase') as HTMLButtonElement;
const tabDocs = document.getElementById('tabDocs') as HTMLButtonElement;
const showcasePanel = document.getElementById('showcasePanel') as HTMLElement;
const docsPanel = document.getElementById('docsPanel') as HTMLElement;
const frameworkPills = Array.from(document.querySelectorAll('.framework-pill')) as HTMLButtonElement[];
const frameworkSnippets = Array.from(document.querySelectorAll('.framework-snippet')) as HTMLElement[];

const controlCard = document.getElementById('controlCard') as HTMLElement;
const statusCard = document.getElementById('statusCard') as HTMLElement;
const logCard = document.getElementById('logCard') as HTMLElement;
const traceCard = document.getElementById('traceCard') as HTMLElement;

// Pre-fill inputs with default assets
sourceInput.value = DEMO_SOURCES.hls;
vttInput.value = DEMO_SOURCES.thumbnailVtt;
presetSelect.value = 'hls';
speedSelect.value = '1';

const getVttUrl = (): string | undefined => {
  const val = vttInput.value.trim();
  return val.length > 0 ? val : undefined;
};

const PRESET_MAP: Record<string, string> = {
  hls: DEMO_SOURCES.hls,
  dash: DEMO_SOURCES.dash,
  mp4: DEMO_SOURCES.mp4,
  ad: DEMO_SOURCES.mp4,
  av1: AV1_SOURCES.dash,
  live: LIVE_SOURCES.cmafDash,
  custom: '',
  'sintel-hls': SINTEL_SOURCES.hls,
  'sintel-dash': SINTEL_SOURCES.dash,
};

const qoeState = {
  startupTimeMs: null as number | null,
  manifestLoadMs: null as number | null,
  /** sourceLoadRequested → firstFrame */
  sourceLoadToFirstFrameMs: null as number | null,
  /** playCalled → firstFrame */
  playToFirstFrameMs: null as number | null,
  /** manifestReceived → firstFrame */
  manifestToFirstFrameMs: null as number | null,
  rebufferCount: 0,
  totalRebufferMs: 0,
  bitrate: null as number | null,
  droppedFrames: null as number | null,
  lastError: null as string | null
};

const bitrateHistory: number[] = [];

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

const formatTime = (secs: number) => {
  if (!Number.isFinite(secs) || secs < 0) return '0:00';
  const m = Math.floor(secs / 60);
  const s = Math.floor(secs % 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
};

const pulsePanel = (el: HTMLElement) => {
  el.classList.remove('panel-pulse');
  window.requestAnimationFrame(() => el.classList.add('panel-pulse'));
};

const setActiveTab = (tab: 'showcase' | 'docs') => {
  const showcase = tab === 'showcase';
  showcasePanel.hidden = !showcase;
  docsPanel.hidden = showcase;

  tabShowcase.classList.toggle('active', showcase);
  tabDocs.classList.toggle('active', !showcase);
  tabShowcase.setAttribute('aria-selected', String(showcase));
  tabDocs.setAttribute('aria-selected', String(!showcase));

  if (showcase) {
    pulsePanel(controlCard);
    pulsePanel(statusCard);
  }
};

const setActiveFramework = (framework: string) => {
  frameworkPills.forEach((pill) => {
    const active = pill.dataset.framework === framework;
    pill.classList.toggle('active', active);
    pill.setAttribute('aria-selected', String(active));
  });

  frameworkSnippets.forEach((snippet) => {
    snippet.classList.toggle('active', snippet.dataset.frameworkSnippet === framework);
  });
};

const timestamp = () => {
  const now = new Date();
  return now.toLocaleTimeString([], { hour12: false, minute: '2-digit', second: '2-digit' });
};

const pushEvent = (type: 'info' | 'warn' | 'error', message: string) => {
  const item = document.createElement('li');
  item.className = `event-item ${type}`;
  item.innerHTML = `
    <div class="event-top">
      <span class="event-tag">${type}</span>
      <span class="event-time">${timestamp()}</span>
    </div>
    <div class="event-message"></div>
  `;
  item.querySelector('.event-message')!.textContent = message;
  eventLog.prepend(item);
  while (eventLog.childElementCount > 40) {
    eventLog.removeChild(eventLog.lastElementChild as ChildNode);
  }
};

const renderTraceChart = () => {
  traceChart.innerHTML = '';
  const max = Math.max(...bitrateHistory, 1);
  bitrateHistory.forEach((value) => {
    const bar = document.createElement('div');
    const ratio = value / max;
    bar.className = 'bar';
    if (qoeState.lastError) bar.classList.add('err');
    else if (qoeState.rebufferCount > 0) bar.classList.add('warn');
    bar.style.height = `${Math.max(6, Math.round(ratio * 100))}%`;
    traceChart.appendChild(bar);
  });
};

const renderQoe = () => {
  const startup = player.getStartupMetrics?.();
  if (startup) {
    qoeState.startupTimeMs = startup.startupDurationMs ?? qoeState.startupTimeMs;
    qoeState.rebufferCount = startup.totalRebufferCount;
    qoeState.totalRebufferMs = startup.totalRebufferDurationMs;

    if (startup.manifestRequestStartedAt && startup.manifestReceivedAt) {
      qoeState.manifestLoadMs = startup.manifestReceivedAt - startup.manifestRequestStartedAt;
    }

    qoeState.sourceLoadToFirstFrameMs = startup.sourceLoadToFirstFrameMs ?? qoeState.sourceLoadToFirstFrameMs;
    qoeState.playToFirstFrameMs       = startup.playToFirstFrameMs       ?? qoeState.playToFirstFrameMs;
    qoeState.manifestToFirstFrameMs   = startup.manifestToFirstFrameMs   ?? qoeState.manifestToFirstFrameMs;

    const latestBitrate = startup.bitrateOverTime.at(-1)?.bitrate;
    if (typeof latestBitrate === 'number' && Number.isFinite(latestBitrate)) {
      qoeState.bitrate = latestBitrate;
      bitrateHistory.push(latestBitrate / 1000);
      if (bitrateHistory.length > 28) bitrateHistory.shift();
    }
  }

  kpiStartup.innerText = formatMetric(qoeState.startupTimeMs);
  kpiRebuffers.innerText = String(qoeState.rebufferCount);
  kpiBitrate.innerText = formatBitrate(qoeState.bitrate);
  kpiDropped.innerText = String(qoeState.droppedFrames ?? 'n/a');
  traceFootnote.innerText = qoeState.lastError
    ? `Last error: ${qoeState.lastError}`
    : `Manifest load ${formatMetric(qoeState.manifestLoadMs)} • Load→Frame ${formatMetric(qoeState.sourceLoadToFirstFrameMs)} • Play→Frame ${formatMetric(qoeState.playToFirstFrameMs)} • Manifest→Frame ${formatMetric(qoeState.manifestToFirstFrameMs)} • Rebuffer ${formatMetric(qoeState.totalRebufferMs)}`;
  pulsePanel(traceCard);
  renderTraceChart();
};

const analyticsAdapter = (event: string, payload: any) => {
  const qoe = payload?.qoe;
  if (qoe) {
    qoeState.startupTimeMs = qoe.startupTimeMs ?? qoeState.startupTimeMs;
    qoeState.manifestLoadMs = qoe.manifestLoadMs ?? qoeState.manifestLoadMs;
    qoeState.sourceLoadToFirstFrameMs = qoe.sourceLoadToFirstFrameMs ?? qoeState.sourceLoadToFirstFrameMs;
    qoeState.playToFirstFrameMs       = qoe.playToFirstFrameMs       ?? qoeState.playToFirstFrameMs;
    qoeState.manifestToFirstFrameMs   = qoe.manifestToFirstFrameMs   ?? qoeState.manifestToFirstFrameMs;
    qoeState.rebufferCount = qoe.rebufferCount ?? qoeState.rebufferCount;
    qoeState.totalRebufferMs = qoe.totalRebufferMs ?? qoeState.totalRebufferMs;
    qoeState.bitrate = qoe.bitrate ?? qoeState.bitrate;
    qoeState.droppedFrames = qoe.droppedFrames ?? qoeState.droppedFrames;
    if (typeof qoe.bitrate === 'number' && Number.isFinite(qoe.bitrate)) {
      bitrateHistory.push(qoe.bitrate / 1000);
      if (bitrateHistory.length > 28) bitrateHistory.shift();
    }
  }

  if (event.startsWith('error')) {
    qoeState.lastError = payload?.message || payload?.code || 'unknown';
    pushEvent('error', `${event} • ${qoeState.lastError}`);
  } else if (event.includes('rebuffer') || event.includes('waiting')) {
    pushEvent('warn', `${event} • playback buffering`);
  } else {
    pushEvent('info', event);
  }
};

const player = createPlayer('#player', {
  source: {
    src: DEMO_SOURCES.hls,
    poster: DEMO_SOURCES.poster,
    thumbnailVtt: getVttUrl()
  },
  theme: 'dark',
  performance: {
    startupMode: 'fast-first-frame',
    startupBufferSeconds: 1
  },
  abr: {
    startupProfile: 'fast',
    upgradeAggression: 'medium',
    rebufferSafetyBias: 'high'
  },
  analytics: {
    adapter: analyticsAdapter
  },
  devtools: true
});

let devtoolsVisible = devtoolsToggle.checked;
player.setDevtoolsVisible?.(devtoolsVisible);

const updateStatus = () => {
  const state = player.getState();
  stateDump.innerText = JSON.stringify(state, null, 2);

  statusPlayback.className = `status-pill state-${state.status}`;
  statusPlayback.innerText = state.status;

  const durationText = state.isLive || !Number.isFinite(state.duration)
    ? 'live'
    : formatTime(state.duration);
  statusTime.innerText = `${formatTime(state.currentTime)} / ${durationText}`;
  statusQuality.innerText = String(state.selectedQuality ?? 'auto');

  const selectedAudio = state.availableAudioTracks.find(t => t.id === state.selectedAudioTrack);
  statusAudio.innerText = selectedAudio?.label || state.selectedAudioTrack || 'n/a';

  const selectedSubtitle = state.availableSubtitles.find(t => t.id === state.selectedSubtitle);
  statusSubtitle.innerText = selectedSubtitle?.label || (state.selectedSubtitle ?? 'off');

  statusLive.innerText = state.isLive ? (state.isDvr ? 'LIVE + DVR' : 'LIVE') : 'VOD';
  pulsePanel(statusCard);
};

let latestLoad = 0;
const loadSource = (src: string, preset: string | null = null) => {
  sourceInput.value = src;
  if (preset) presetSelect.value = preset;
  const sourcePayload: PlayerSource = { src, thumbnailVtt: getVttUrl() };
  const local = Object.values(DEMO_SOURCES).includes(src);
  const license = (document.querySelector('#licenseUrl') as HTMLInputElement).value.trim();
  if (presetSelect.value === 'custom' && license) {
    const system = (document.querySelector('#system') as HTMLSelectElement).value;
    sourcePayload.type = 'dash';
    sourcePayload.drm = { [system]: { serverURL: license } };
  }
  if (presetSelect.value === 'ad') sourcePayload.preroll = { src: media('preroll.mp4') };
  document.getElementById('filmTitle')!.textContent = local ? 'Afterglow' : 'Stream preview';
  document.getElementById('filmMeta')!.textContent = local ? 'Motion study · 540p' : presetSelect.selectedOptions[0].text;
  const activeButton: Record<string, string> = { hls: 'heroLoadHls', dash: 'heroLoadDash', mp4: 'heroLoadMp4', ad: 'heroLoadAd', live: 'heroLoadLive' };
  document.querySelectorAll('.scene').forEach(button => button.setAttribute('aria-pressed', String(button.id === activeButton[presetSelect.value])));

  if (src === DEMO_SOURCES.hls || src === DEMO_SOURCES.dash || src === DEMO_SOURCES.mp4) {
    sourcePayload.poster = DEMO_SOURCES.poster;
  } else if (src === SINTEL_SOURCES.hls || src === SINTEL_SOURCES.dash) {
    sourcePayload.poster = SINTEL_SOURCES.poster;
  }
  const revision = ++latestLoad;
  const host = document.getElementById('player')!;
  host.inert = true;
  player.load(sourcePayload).then(() => {
    pushEvent('info', `source loaded • ${src}`);
  }).catch((err) => {
    pushEvent('error', `load failed • ${String(err?.message || err)}`);
    console.error(err);
  }).finally(() => { if (revision === latestLoad) host.inert = false; });
};

const applyPreset = (preset: string) => {
  const src = PRESET_MAP[preset] || DEMO_SOURCES.hls;
  vttInput.value = Object.values(DEMO_SOURCES).includes(src) ? DEMO_SOURCES.thumbnailVtt : '';
  loadSource(src, preset);
  pulsePanel(controlCard);
};

player.on('state:change', () => {
  updateStatus();
  renderQoe();
});

player.on('error', (error) => {
  pushEvent('error', `${error.code} • ${error.message}`);
});

player.on('source_loading', () => pushEvent('info', 'source loading...'));
player.on('source_loaded', () => pushEvent('info', 'source loaded and ready'));

updateStatus();
renderQoe();
pushEvent('info', 'demo initialized');

// Controls
document.getElementById('loadBtn')?.addEventListener('click', () => {
  const src = sourceInput.value.trim();
  if (!src) { sourceInput.focus(); return; }
  if (src !== PRESET_MAP[presetSelect.value]) presetSelect.value = 'custom';
  loadSource(src);
});

document.getElementById('heroLoadHls')?.addEventListener('click', () => {
  applyPreset('hls');
});

document.getElementById('heroLoadDash')?.addEventListener('click', () => {
  applyPreset('dash');
});

document.getElementById('heroLoadMp4')?.addEventListener('click', () => applyPreset('mp4'));
document.getElementById('heroLoadAd')?.addEventListener('click', () => applyPreset('ad'));

document.getElementById('heroLoadLive')?.addEventListener('click', () => {
  applyPreset('live');
});

presetSelect.addEventListener('change', () => {
  const preset = presetSelect.value;
  const src = preset === 'custom' ? '' : (PRESET_MAP[preset] || DEMO_SOURCES.hls);
  sourceInput.value = src;
  vttInput.value = Object.values(DEMO_SOURCES).includes(src) ? DEMO_SOURCES.thumbnailVtt : '';
  pushEvent('info', `preset selected • ${preset.toUpperCase()}`);
});

themeToggle.addEventListener('change', () => {
  player.setTheme(themeToggle.checked ? 'light' : 'dark');
  pushEvent('info', `theme • ${themeToggle.checked ? 'light' : 'dark'}`);
});

devtoolsToggle.addEventListener('change', () => {
  devtoolsVisible = devtoolsToggle.checked;
  player.setDevtoolsVisible?.(devtoolsVisible);
  pushEvent('info', `devtools ${devtoolsVisible ? 'enabled' : 'disabled'}`);
});

speedSelect.addEventListener('change', () => {
  const speed = Number(speedSelect.value || '1');
  player.setPlaybackRate(speed);
  pushEvent('info', `playback speed • ${speed}x`);
});

vttInput.addEventListener('change', () => {
  pushEvent('info', 'thumbnail track updated');
});

tabShowcase.addEventListener('click', () => {
  setActiveTab('showcase');
  window.history.replaceState(null, '', '#showcase');
});

tabDocs.addEventListener('click', () => {
  setActiveTab('docs');
  window.history.replaceState(null, '', '#docs');
});

frameworkPills.forEach((pill) => {
  pill.addEventListener('click', () => {
    const framework = pill.dataset.framework || 'react';
    setActiveFramework(framework);
  });
});

document.addEventListener('DOMContentLoaded', () => {
  document.body.classList.add('page-ready');
  sourceInput.value = PRESET_MAP[presetSelect.value] || DEMO_SOURCES.hls;
  setActiveTab(window.location.hash === '#docs' ? 'docs' : 'showcase');
  setActiveFramework('react');
  devtoolsVisible = devtoolsToggle.checked;
  player.setDevtoolsVisible?.(devtoolsVisible);
  pulsePanel(controlCard);
  pulsePanel(statusCard);
  pulsePanel(logCard);
  pulsePanel(traceCard);
});

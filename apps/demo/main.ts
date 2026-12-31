import { createPlayer } from '@flux/player';
import type { PlayerSource } from '@flux/core';
import '@flux/ui-default/styles/player.css';

import { examples } from './films';
import { showBuildInfo } from './buildInfo';

showBuildInfo(document.querySelector<HTMLDetailsElement>('#buildInfo')!);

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

const buttons = document.querySelector<HTMLElement>('#examples')!;
const demoTitle = document.querySelector<HTMLElement>('#demoTitle')!;
const guide = document.querySelector<HTMLElement>('#demoGuide')!;
const signal = document.querySelector<HTMLOutputElement>('#sessionSignal')!;
const quality = document.querySelector<HTMLSelectElement>('#qualityChoice')!;
const audio = document.querySelector<HTMLSelectElement>('#audioChoice')!;
const captions = document.querySelector<HTMLSelectElement>('#captionChoice')!;
let active = 'hls';
const adaptive = (id: string) => id === 'hls' || id === 'dash';
const reserveMeter = document.querySelector<HTMLMeterElement>('#reserveMeter')!;
const reserveValue = document.querySelector<HTMLOutputElement>('#reserveValue')!;
const reserveTarget = document.querySelector<HTMLElement>('#reserveTarget')!;
const recoveryCount = document.querySelector<HTMLElement>('#recoveryCount')!;
let upgrades = 0;

for (const [id, example] of Object.entries(examples)) {
  presetSelect.add(new Option(example.label, id));
  const button = document.createElement('button');
  button.className = 'scene';
  button.dataset.example = id;
  button.id = 'heroLoad' + id[0].toUpperCase() + id.slice(1);
  button.setAttribute('aria-pressed', String(id === active));
  const title = document.createElement('span');
  title.textContent = example.label;
  const detail = document.createElement('small');
  detail.textContent = example.detail;
  button.append(title, detail);
  if (adaptive(id)) {
    let timer: ReturnType<typeof setTimeout>;
    const cancel = () => clearTimeout(timer);
    const prepare = () => {
      cancel();
      timer = setTimeout(() => {
        if (active !== id && adaptive(active) && !player.getState().paused) {
          void player.prepareChannel(example.source).catch(() => pushEvent('warn', 'Channel preparation unavailable'));
        }
      }, 200);
    };
    button.addEventListener('mouseenter', prepare);
    button.addEventListener('focus', prepare);
    button.addEventListener('mouseleave', cancel);
    button.addEventListener('blur', cancel);
    button.addEventListener('click', cancel);
  }
  button.addEventListener('click', () => applyPreset(id));
  buttons.append(button);
}
presetSelect.add(new Option('Custom stream', 'custom'));
guide.textContent = examples.hls.guide;
sourceInput.value = examples.hls.source.src;
vttInput.value = examples.hls.source.thumbnailVtt || '';

function choices(select: HTMLSelectElement, options: [string, string][], value: string) {
  if (!options.length) options = [['', 'Unavailable for this stream']];
  const signature = JSON.stringify(options);
  if (select.dataset.options !== signature) {
    select.replaceChildren(...options.map(([id, label]) => new Option(label, id)));
    select.dataset.options = signature;
  }
  select.disabled = options.length === 1 && options[0][0] === '';
  if (options.some(([id]) => id === value)) select.value = value;
}

const freshQoe = () => ({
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
});
const qoeState = freshQoe();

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
  source: examples.hls.source,
  theme: 'dark',
  performance: {
    startupMode: 'fast-first-frame',
    seekPrefetch: true,
    firstSegmentPrefetch: true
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

const inspector = stateDump.closest('details')!;
inspector.addEventListener('toggle', () => {
  if (inspector.open) stateDump.textContent = JSON.stringify(player.getState(), null, 2);
});

const updateStatus = () => {
  const state = player.getState();
  if (document.getElementById('player')!.hidden) {
    for (const control of [quality, audio, captions]) choices(control, [], '');
    document.getElementById('picture')!.textContent = 'Unavailable';
    return;
  }
  choices(quality, state.availableQualities.length ? [['auto', 'Auto'], ...state.availableQualities.map(q => [String(q.id), q.height ? q.height + 'p' : q.label] as [string, string])] : [], String(state.selectedQuality));
  choices(audio, state.availableAudioTracks.map(t => [t.id, t.label]), state.availableAudioTracks.find(t => t.selected)?.id ?? state.selectedAudioTrack);
  choices(captions, state.availableSubtitles.length ? [['off', 'Off'], ...state.availableSubtitles.map(t => [t.id, t.label] as [string, string])] : [], state.selectedSubtitle ?? 'off');
  const video = document.querySelector<HTMLVideoElement>('.flux-player-video');
  const picture = document.querySelector<HTMLOutputElement>('#picture')!;
  const decoded = video?.videoHeight ? video.videoWidth + ' × ' + video.videoHeight : 'Waiting for frames';
  if (picture.value !== decoded) picture.value = decoded;
  if (state.source?.src === examples[active]?.source.src && examples[active]?.source.drm && video?.mediaKeys && !video.paused && video.currentTime > 0) signal.value = 'MediaKeys attached · Encrypted film playing';
  if (statusPlayback.textContent !== state.status) {
    statusPlayback.className = `status-pill state-${state.status}`;
    statusPlayback.textContent = state.status;
  }
  if (document.getElementById('pane-analytics')!.hidden) return;
  if (inspector.open) stateDump.textContent = JSON.stringify(state, null, 2);
  let ahead = 0;
  if (video) {
    for (let i = 0; i < video.buffered.length; i++) {
      if (video.buffered.start(i) <= video.currentTime && video.buffered.end(i) > video.currentTime) {
        ahead = video.buffered.end(i) - video.currentTime;
        break;
      }
    }
  }
  reserveMeter.max = Math.max(48, Math.ceil(ahead));
  reserveMeter.value = ahead;
  reserveValue.value = video?.readyState ? ahead.toFixed(1) + ' s' : 'Waiting for media';
  const durationText = state.isLive ? 'live' : Number.isFinite(state.duration) ? formatTime(state.duration) : '—';
  statusTime.innerText = `${formatTime(state.currentTime)} / ${durationText}`;
  statusQuality.innerText = String(state.selectedQuality ?? 'auto');

  const selectedAudio = state.availableAudioTracks.find(t => t.id === state.selectedAudioTrack);
  statusAudio.innerText = selectedAudio?.label || state.selectedAudioTrack || 'n/a';

  const selectedSubtitle = state.availableSubtitles.find(t => t.id === state.selectedSubtitle);
  statusSubtitle.innerText = selectedSubtitle?.label || (state.selectedSubtitle ?? 'off');

  statusLive.innerText = state.isLive ? (state.isDvr ? 'LIVE + DVR' : 'LIVE') : 'VOD';
};

let latestLoad = 0;
async function loadSource(source: PlayerSource, id: string) {
  const revision = ++latestLoad;
  const switchPlaying = adaptive(active) && adaptive(id) && active !== id && !player.getState().paused;
  active = id;
  upgrades = 0;
  recoveryCount.textContent = '0 upgrades requested';
  reserveTarget.textContent = 'No target yet';
  reserveValue.value = 'Waiting for media';
  reserveMeter.value = 0;
  presetSelect.value = id;
  sourceInput.value = source.src;
  vttInput.value = source.thumbnailVtt || '';
  const example = examples[id];
  demoTitle.textContent = example?.label || 'Custom stream';
  guide.textContent = example?.guide || 'Inspect the tracks and playback events exposed by your stream.';
  document.getElementById('filmTitle')!.textContent = source.title || 'Stream preview';
  document.getElementById('filmMeta')!.textContent = example?.detail || 'Custom source';
  buttons.querySelectorAll<HTMLElement>('button').forEach(el => el.setAttribute('aria-pressed', String(el.dataset.example === id)));
  const host = document.getElementById('player')!;
  signal.value = 'Loading stream…';
  bitrateHistory.length = 0;
  Object.assign(qoeState, freshQoe());
  host.inert = true;
  host.hidden = false;
  try {
    if (id === 'widevine' || id === 'playready') {
      player.pause();
      const system = id === 'widevine' ? 'com.widevine.alpha' : 'com.microsoft.playready';
      try {
        await navigator.requestMediaKeySystemAccess(system, [{
          initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }]
        }]);
      } catch {
        if (revision !== latestLoad) return;
        host.hidden = true;
        updateStatus();
        signal.value = example.label + ' is unavailable in this browser. Select Encrypted DASH for the ClearKey demo.';
        return;
      }
    }
    if (revision !== latestLoad) return;
    if (switchPlaying) await player.switchChannel(source);
    else await player.load(source);
    if (revision === latestLoad) signal.value = switchPlaying && !player.getState().paused ? 'Playing ' + example.label : 'Ready to play';
  } catch (error) {
    if (revision === latestLoad) signal.value = 'Playback unavailable · ' + String(error);
  } finally {
    if (revision === latestLoad) host.inert = false;
  }
}
function applyPreset(id: string) {
  void loadSource(examples[id].source, id);
}
quality.onchange = () => player.setQuality(quality.value === 'auto' ? 'auto' : Number(quality.value));
audio.onchange = () => player.setAudioTrack(audio.value);
captions.onchange = () => player.setSubtitle(captions.value === 'off' ? null : captions.value);
for (const [event, message] of Object.entries({ 'ad:started': 'Advertisement playing', 'ad:ended': 'Ad complete · Resuming film', 'ad:failed': 'Ad unavailable · Resuming film' })) {
  player.on(event, () => { signal.value = message; pushEvent('info', message); });
}

player.on('telemetry', ({ name, data }) => {
  if ((name === 'buffer_prediction' || name === 'inflight_risk') && Number.isFinite(data?.target)) {
    reserveTarget.textContent = 'Target ' + data.target + ' s';
  }
  if (name === 'abr_reserve_cap') pushEvent('warn', 'Protecting playback at ' + data.kbps + ' kbps');
  if (name === 'abr_reserve_restored') pushEvent('info', 'Temporary bitrate limit removed');
  if (name === 'abr_recovery') {
    upgrades++;
    recoveryCount.textContent = upgrades + (upgrades === 1 ? ' upgrade requested' : ' upgrades requested');
  }
});

// Collapse bursts of track and progress updates into one DOM pass per frame.
let refreshPending = false;
player.on('state:change', () => {
  if (refreshPending) return;
  refreshPending = true;
  requestAnimationFrame(() => {
    refreshPending = false;
    updateStatus();
    if (!document.getElementById('pane-analytics')!.hidden) renderQoe();
  });
});

player.on('error', (error) => {
  if (!error.recoverable) signal.value = 'Playback unavailable · ' + error.message;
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
  const id = presetSelect.value;
  const example = examples[id];
  if (example && src === example.source.src) {
    void loadSource({ ...example.source, thumbnailVtt: vttInput.value.trim() || undefined }, id);
    return;
  }
  const source: PlayerSource = { src, thumbnailVtt: vttInput.value.trim() || undefined };
  const serverURL = document.querySelector<HTMLInputElement>('#licenseUrl')!.value.trim();
  if (serverURL) {
    const system = document.querySelector<HTMLSelectElement>('#system')!.value;
    source.type = 'dash';
    source.drm = { [system]: { serverURL } };
  }
  void loadSource(source, 'custom');
});
presetSelect.onchange = () => {
  const source = examples[presetSelect.value]?.source;
  sourceInput.value = source?.src || '';
  vttInput.value = source?.thumbnailVtt || '';
  if (!source) sourceInput.focus();
};

const accent = document.querySelector<HTMLInputElement>('#accent')!;
let customAccent = false;
const applySkin = () => {
  const base = themeToggle.checked ? 'light' : 'dark';
  player.setTheme(customAccent ? { base, colors: { brandPrimary: accent.value } } : base);
};
accent.addEventListener('input', () => { customAccent = true; applySkin(); });
const playbackIcons = document.querySelector<HTMLSelectElement>('#playbackIcons')!;
playbackIcons.addEventListener('change', () => {
  player.setIcons(playbackIcons.value === 'outline'
    ? { play: './icons/outline-play.svg', pause: './icons/outline-pause.svg' }
    : {});
});
const layout = document.querySelector<HTMLSelectElement>('#layout')!;
layout.addEventListener('change', () => {
  player.setToolbar(layout.value === 'compact' ? {
    hidden: ['volume', 'pip'],
    buttons: [{ label: '+10s', onClick: p => p.seek(p.getState().currentTime + 10) }]
  } : {});
});
themeToggle.addEventListener('change', () => {
  applySkin();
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

function showLinkedPanel() {
  const anchor = document.getElementById(window.location.hash.slice(1));
  const inDocs = !!anchor && docsPanel.contains(anchor);
  setActiveTab(window.location.hash === '#docs' || inDocs ? 'docs' : 'showcase');
  if (inDocs) anchor.scrollIntoView();
}
window.addEventListener('hashchange', showLinkedPanel);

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

  showLinkedPanel();
  setActiveFramework('react');
  devtoolsVisible = devtoolsToggle.checked;
  player.setDevtoolsVisible?.(devtoolsVisible);
  pulsePanel(controlCard);
  pulsePanel(statusCard);
  pulsePanel(logCard);
  pulsePanel(traceCard);
});

const toolTabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.tool-tabs [role="tab"]'));
function selectTool(selected: HTMLButtonElement) {
  if (selected.id === 'tool-analytics') renderQoe();
  for (const tab of toolTabs) {
    const active = tab === selected;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute('aria-controls')!)!.hidden = !active;
  }
  if (selected.id === 'tool-analytics') updateStatus();
}
toolTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => selectTool(tab));
  tab.addEventListener('keydown', event => {
    const last = toolTabs.length - 1;
    const positions: Record<string, number> = {
      ArrowLeft: (index + last) % toolTabs.length,
      ArrowRight: (index + 1) % toolTabs.length,
      Home: 0, End: last
    };
    const next = positions[event.key];
    if (next === undefined) return;
    event.preventDefault();
    selectTool(toolTabs[next]);
    toolTabs[next].focus();
  });
});

const mapTools = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-map-tool]'));
const toolDescriptions: Record<string, string> = {
  library: document.querySelector('#map-description')!.textContent!,
  theme: 'Switch between dark and light, pick an accent color, or try a compact toolbar with a ten-second skip button. Changes apply during playback.',
  analytics: 'Read startup time, rebuffer count, bitrate and dropped frames. Scroll inside the panel for live state and timestamped events, or enable the DevTools overlay.',
  stream: 'Load a preset or your own media URL, add a thumbnail VTT file, change speed, or configure a license endpoint for a protected DASH stream.'
};
const openMapTool = document.querySelector<HTMLButtonElement>('#open-map-tool')!;
for (const button of mapTools) {
  button.addEventListener('click', () => {
    for (const candidate of mapTools) candidate.setAttribute('aria-pressed', String(candidate === button));
    document.querySelector('#map-description')!.textContent = toolDescriptions[button.dataset.mapTool!];
    openMapTool.textContent = `Open ${button.textContent} in the studio`;
  });
}
openMapTool.addEventListener('click', () => {
  const selected = mapTools.find(button => button.getAttribute('aria-pressed') === 'true')!;
  const tab = document.getElementById('tool-' + selected.dataset.mapTool) as HTMLButtonElement;
  tabShowcase.click();
  selectTool(tab);
  tab.focus();
});

const formatPicker = document.querySelector<HTMLSelectElement>('#doc-format')!;
const paths: Record<string, [string, string, string]> = {
  HLS: ['HLS playlist', 'HLS engine', document.querySelector('#path-description')!.textContent!],
  DASH: ['DASH manifest', 'DASH engine', 'dash.js reads the MPD and selects representations for playback. Protected streams also need a compatible key system and license configuration.'],
  MP4: ['MP4 file', 'Native engine', 'The browser reads the file directly. Playback depends on support for its audio and video codecs, such as AAC and H.264.'],
  WebM: ['WebM file', 'Native engine', 'The browser reads the WebM file directly. The studio example contains VP9 video and Opus audio.']
};
formatPicker.addEventListener('change', () => {
  const [source, engine, description] = paths[formatPicker.value];
  document.querySelector('#path-source')!.textContent = source;
  document.querySelector('#path-engine')!.textContent = engine;
  document.querySelector('#path-description')!.textContent = description;
});

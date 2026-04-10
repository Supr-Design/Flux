import { PlayerPublicCore } from '@flux/core';

export class DevToolsOverlay {
  private player: PlayerPublicCore;
  private mountEl: HTMLElement;
  private panel: HTMLElement | null = null;
  private bodyEl: HTMLElement | null = null;
  private visible = true;
  private events: Array<{ name: string; payload: unknown; ts: number }> = [];
  private cleans: Array<() => void> = [];

  constructor(player: PlayerPublicCore, mountEl?: HTMLElement) {
    this.player = player;
    this.mountEl = mountEl || document.body;
    this.inject();
    this.bind();
  }

  private inject() {
    this.panel = document.createElement('div');
    this.panel.className = 'flux-devtools-overlay';
    this.panel.style.position = this.mountEl === document.body ? 'fixed' : 'absolute';
    this.panel.style.top = '10px';
    this.panel.style.right = '10px';
    this.panel.style.backgroundColor = 'rgba(0,0,0,0.85)';
    this.panel.style.color = '#0f0';
    this.panel.style.padding = '10px';
    this.panel.style.fontFamily = 'monospace';
    this.panel.style.fontSize = '12px';
    this.panel.style.zIndex = '9999';
    this.panel.style.width = '320px';
    this.panel.style.maxHeight = '280px';
    this.panel.style.overflow = 'auto';
    this.panel.style.borderRadius = '8px';
    this.panel.style.pointerEvents = 'auto';

    this.bodyEl = document.createElement('pre');
    this.bodyEl.style.margin = '0';
    this.bodyEl.style.whiteSpace = 'pre-wrap';
    this.panel.appendChild(this.bodyEl);

    this.mountEl.appendChild(this.panel);
  }

  private bind() {
    const trackedEvents = [
      'source_loading',
      'source_loaded',
      'playback_requested',
      'playback_started',
      'seek_start',
      'seek_complete',
      'error',
      'state:change'
    ];

    trackedEvents.forEach((eventName) => {
      this.cleans.push(
        this.player.on(eventName, (payload: unknown) => {
          this.events.unshift({ name: eventName, payload, ts: Date.now() });
          if (this.events.length > 25) {
            this.events.length = 25;
          }
          this.render();
        })
      );
    });

    this.render();
  }

  private render() {
    if (!this.bodyEl || !this.visible) {
      return;
    }
    const state = this.player.getState();
    const timeline = this.events
      .slice(0, 8)
      .map((event) => `${new Date(event.ts).toLocaleTimeString()}  ${event.name}`)
      .join('\n');

    const stats = [
      `Engine: ${state.engineType || 'none'}`,
      `Status: ${state.status}`,
      `Time: ${state.currentTime.toFixed(2)} / ${Number.isFinite(state.duration) ? state.duration.toFixed(2) : 'live'}`,
      `Buffered: ${state.buffered.map((b: { start: number; end: number }) => `[${b.start.toFixed(1)}-${b.end.toFixed(1)}]`).join(', ') || 'none'}`,
      `Quality: ${state.selectedQuality}`,
      `Subtitles: ${state.selectedSubtitle || 'none'}`,
      `Audio: ${state.selectedAudioTrack}`,
      `Bitrate: ${state.availableQualities.find((q: { selected: boolean; bitrate?: number }) => q.selected)?.bitrate || 'n/a'}`,
      `Error: ${state.error ? `${state.error.code} ${state.error.message}` : 'none'}`,
      '',
      'Recent Events:',
      timeline || 'none'
    ].join('\n');

    this.bodyEl.innerText = stats;
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    if (this.panel) {
      this.panel.style.display = visible ? 'block' : 'none';
    }
    if (visible) {
      this.render();
    }
  }

  isVisible(): boolean {
    return this.visible;
  }

  destroy() {
    this.cleans.forEach(clean => clean());
    this.cleans = [];
    if (this.panel) {
      this.panel.remove();
      this.panel = null;
    }
    this.bodyEl = null;
  }
}

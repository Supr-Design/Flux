import { PlayerStateSnapshot } from './types';
import { EventBus } from './EventBus';

export class PlayerState {
  private state: PlayerStateSnapshot;
  private readonly bus: EventBus;

  constructor(bus: EventBus) {
    this.bus = bus;
    this.state = this.getDefaultState();
  }

  private getDefaultState(): PlayerStateSnapshot {
    return {
      status: 'idle',
      currentTime: 0,
      duration: NaN,
      paused: true,
      ended: false,
      buffering: false,
      muted: false,
      volume: 1,
      playbackRate: 1,
      buffered: [],
      selectedQuality: 'auto',
      availableQualities: [],
      selectedSubtitle: null,
      availableSubtitles: [],
      selectedAudioTrack: 'default',
      availableAudioTracks: [],
      engineType: 'none',
      readyState: 0,
      error: null,
      isLive: false,
      isDvr: false,
      source: null
    };
  }

  get snapshot(): PlayerStateSnapshot {
    return {
      ...this.state,
      buffered: this.state.buffered.map(range => ({ ...range })),
      availableQualities: this.state.availableQualities.map(quality => ({ ...quality })),
      availableSubtitles: this.state.availableSubtitles.map(subtitle => ({ ...subtitle })),
      availableAudioTracks: this.state.availableAudioTracks.map(track => ({ ...track })),
      source: this.state.source ? { ...this.state.source } : null
    };
  }

  reset(): void {
    const retainedVolume = this.state.volume;
    const retainedMuted = this.state.muted;
    this.state = this.getDefaultState();
    this.state.volume = retainedVolume;
    this.state.muted = retainedMuted;
    this.notify();
  }

  update(partial: Partial<PlayerStateSnapshot>): void {
    let changed = false;
    for (const key of Object.keys(partial) as Array<keyof PlayerStateSnapshot>) {
      if (this.state[key] !== partial[key]) {
        (this.state as unknown as Record<string, unknown>)[key] = partial[key] as unknown;
        changed = true;
        this.bus.emit(`state:${key}`, partial[key]);
      }
    }
    if (changed) {
      this.notify();
    }
  }

  private notify() {
    this.bus.emit('state:change', this.snapshot);
  }
}

import { IEngine, PlayerSource, EngineEvents } from '@flux/core';

export class NativeEngine implements IEngine {
  public readonly id = 'native';
  public readonly isNative = true;
  
  private video: HTMLVideoElement | null = null;
  private listeners: Map<string, Array<(payload: any) => void>> = new Map();
  private domListeners: Array<{event: string, handler: EventListener}> = [];

  canPlayType(type: string): boolean {
    return ['mp4', 'webm', 'ogg'].includes(type);
  }

  canPlaySource(source: string): boolean {
    const s = source.toLowerCase();
    return s.includes('.mp4') || s.includes('.webm') || s.includes('.ogg');
  }

  attach(video: HTMLVideoElement): void {
    this.video = video;
    this.bindDomEvents();
  }

  private bindDomEvents() {
    if (!this.video) return;
    this.unbindDomEvents();

    const forward = (domEvent: string, engineEvent: keyof EngineEvents, extract: (e: Event) => any = () => undefined) => {
      const handler = (e: Event) => {
        const payload = extract(e);
        this.emit(engineEvent, payload);
      };
      this.video!.addEventListener(domEvent, handler);
      this.domListeners.push({ event: domEvent, handler });
    };

    forward('play', 'play');
    forward('pause', 'pause');
    forward('playing', 'playing');
    forward('ended', 'ended');
    forward('waiting', 'waiting');
    forward('seeked', 'seeked', () => ({ currentTime: this.video!.currentTime }));
    forward('canplay', 'ready');
    
    forward('timeupdate', 'timeupdate', () => ({ currentTime: this.video!.currentTime }));
    forward('durationchange', 'durationchange', () => ({ duration: this.video!.duration }));
    forward('volumechange', 'volumechange', () => ({ volume: this.video!.volume, muted: this.video!.muted }));
    forward('ratechange', 'ratechange', () => ({ playbackRate: this.video!.playbackRate }));
    
    forward('progress', 'progress', () => {
      const buffered = [];
      const tr = this.video!.buffered;
      for (let i = 0; i < tr.length; i++) {
        buffered.push({ start: tr.start(i), end: tr.end(i) });
      }
      return { buffered };
    });

    forward('error', 'error', () => {
      const err = this.video!.error;
      return { 
        error: { 
          code: err?.code?.toString() || 'UNKNOWN', 
          message: err?.message || 'Media Error', 
          engine: this.id, 
          recoverable: false,
          originalError: err
        }
      };
    });
  }

  private unbindDomEvents() {
    if (!this.video) return;
    this.domListeners.forEach(({ event, handler }) => {
      this.video!.removeEventListener(event, handler);
    });
    this.domListeners = [];
  }

  async load(source: PlayerSource): Promise<void> {
    if (!this.video) throw new Error("Video element not attached");
    this.video.poster = source.poster || '';
    this.video.src = source.src;
    this.video.load();
  }

  async play(): Promise<void> {
    await this.video?.play();
  }

  pause(): void {
    this.video?.pause();
  }

  async destroy(): Promise<void> {
    this.unbindDomEvents();
    if (this.video) {
        this.video.src = '';
        this.video.removeAttribute('src');
    }
    this.video = null;
    this.listeners.clear();
  }

  seek(time: number): void {
    if (this.video) this.video.currentTime = time;
  }

  setVolume(volume: number): void {
    if (this.video) this.video.volume = volume;
  }

  setMuted(muted: boolean): void {
    if (this.video) this.video.muted = muted;
  }

  setPlaybackRate(rate: number): void {
    if (this.video) this.video.playbackRate = rate;
  }

  setQuality(_level: string | number): void {
    console.warn("Quality switching not supported in native engine");
  }

  setSubtitle(_trackId: string | null): void {
    // Native track abstraction can be added if needed
  }

  setAudioTrack(_trackId: string): void {
    // Native audio tracks
  }

  on<K extends keyof EngineEvents>(event: K, cb: (payload: EngineEvents[K]) => void): () => void {
    const eventName = event as string;
    if (!this.listeners.has(eventName)) {
      this.listeners.set(eventName, []);
    }
    this.listeners.get(eventName)!.push(cb);
    return () => this.off(event, cb);
  }

  off<K extends keyof EngineEvents>(event: K, cb: (payload: EngineEvents[K]) => void): void {
    const eventName = event as string;
    const list = this.listeners.get(eventName);
    if (!list) return;
    const index = list.indexOf(cb);
    if (index > -1) list.splice(index, 1);
  }

  private emit<K extends keyof EngineEvents>(event: K, payload?: EngineEvents[K]): void {
    const eventName = event as string;
    const list = this.listeners.get(eventName);
    if (!list) return;
    for (const cb of [...list]) {
      cb(payload as any);
    }
  }
}

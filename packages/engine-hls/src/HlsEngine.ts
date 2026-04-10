import { IEngine, PlayerSource, EngineEvents } from '@flux/core';

export class HlsEngine implements IEngine {
  public readonly id = 'hls';
  public readonly isNative = false;
  
  private video: HTMLVideoElement | null = null;
  private hls: any | null = null;
  private HlsCtor: any | null = null;
  private lastSource: PlayerSource | null = null;
  private networkRetryCount = 0;
  private mediaRetryCount = 0;
  private readonly maxNetworkRetries = 3;
  private readonly maxMediaRetries = 2;
  private listeners: Map<string, Array<(payload: any) => void>> = new Map();
  private domListeners: Array<{event: string, handler: EventListener}> = [];

  canPlayType(type: string): boolean {
    return type === 'hls' && typeof window !== 'undefined' && 'MediaSource' in window;
  }

  canPlaySource(source: string): boolean {
    return source.toLowerCase().includes('.m3u8') && typeof window !== 'undefined' && 'MediaSource' in window;
  }

  private async ensureCtor() {
    if (!this.HlsCtor) {
      const mod = await import('hls.js');
      this.HlsCtor = mod.default;
    }
    return this.HlsCtor;
  }

  attach(video: HTMLVideoElement): void {
    this.video = video;
    this.bindDomEvents();
    if (this.hls) {
      this.hls.attachMedia(video);
    }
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
    this.lastSource = source;
    this.networkRetryCount = 0;
    this.mediaRetryCount = 0;

    const HlsCtor = await this.ensureCtor();
    if (!HlsCtor?.isSupported?.()) {
      throw new Error('HLS is not supported in this runtime');
    }
    
    if (this.hls) {
      this.hls.destroy();
    }
    
    return new Promise((resolve, reject) => {
      this.hls = new HlsCtor({ enableWorker: true });
      this.hls.attachMedia(this.video!);
      
      this.hls.on(HlsCtor.Events.MEDIA_ATTACHED, () => {
        this.hls!.loadSource(source.src);
      });
      
      this.hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
        this.syncTracks();
        resolve();
      });
      
      this.hls.on(HlsCtor.Events.LEVEL_SWITCHED, (_event: any, data: any) => {
        this.emit('qualitychange', { level: data.level === -1 ? 'auto' : data.level });
        this.syncTracks();
      });

      this.hls.on(HlsCtor.Events.SUBTITLE_TRACK_SWITCH, () => this.syncTracks());
      this.hls.on(HlsCtor.Events.AUDIO_TRACK_SWITCHED, () => this.syncTracks());

      this.hls.on(HlsCtor.Events.ERROR, (_event: any, data: any) => {
        if (data.fatal) {
          const detail = String(data.details || '').toLowerCase();
          const isManifestOrSegment = detail.includes('manifest') || detail.includes('frag') || detail.includes('segment');

          if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR && isManifestOrSegment && this.networkRetryCount < this.maxNetworkRetries) {
            this.networkRetryCount += 1;
            this.hls!.startLoad();
            this.emit('error', {
              error: {
                code: `HLS_${String(data.type)}_RETRY`,
                message: `Recovered network issue (${this.networkRetryCount}/${this.maxNetworkRetries})`,
                engine: this.id,
                recoverable: true,
                originalError: data
              }
            });
            return;
          }

          if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && this.mediaRetryCount < this.maxMediaRetries) {
            this.mediaRetryCount += 1;
            const currentLevel = typeof this.hls!.currentLevel === 'number' ? this.hls!.currentLevel : -1;
            if (currentLevel > 0) {
              this.hls!.nextLevel = currentLevel - 1;
            }
            this.hls!.recoverMediaError();
            this.emit('error', {
              error: {
                code: `HLS_${String(data.type)}_RETRY`,
                message: `Recovered media issue (${this.mediaRetryCount}/${this.maxMediaRetries})`,
                engine: this.id,
                recoverable: true,
                originalError: data
              }
            });
            return;
          }

          if (this.lastSource && this.networkRetryCount < this.maxNetworkRetries) {
            this.networkRetryCount += 1;
            this.hls!.loadSource(this.lastSource.src);
            this.hls!.startLoad();
            return;
          }
          this.hls!.destroy();
          reject(new Error(`HLS Error: ${data.details}`));
          this.emit('error', {
            error: { code: `HLS_${String(data.type)}`, message: data.details, engine: this.id, recoverable: false, originalError: data }
          });
        } else {
          this.emit('error', {
            error: { code: `HLS_${String(data.type)}`, message: data.details, engine: this.id, recoverable: true, originalError: data }
          });
        }
      });
    });
  }

  private syncTracks() {
    if (!this.hls) return;

    const qualities = this.hls.levels.map((level: any, index: number) => ({
      id: index,
      label: level.name || `${level.height}p`,
      bitrate: level.bitrate,
      width: level.width,
      height: level.height,
      selected: (this.hls as any).currentLevel === index
    }));

    const subtitles = this.hls.subtitleTracks.map((track: any, index: number) => ({
      id: String(index),
      label: track.name || track.lang || `Track ${index}`,
      language: track.lang,
      selected: (this.hls as any).subtitleTrack === index
    }));

    const audioTracks = this.hls.audioTracks.map((track: any, index: number) => ({
      id: String(index),
      label: track.name || track.lang || `Audio ${index}`,
      language: track.lang,
      selected: (this.hls as any).audioTrack === index
    }));

    this.emit('trackschange', { qualities, subtitles, audioTracks });
  }

  async play(): Promise<void> {
    await this.video?.play();
  }

  pause(): void {
    this.video?.pause();
  }

  async destroy(): Promise<void> {
    this.unbindDomEvents();
    if (this.hls) {
      this.hls.destroy();
      this.hls = null;
    }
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

  setQuality(level: string | number | "auto"): void {
    if (this.hls) {
      if (level === 'auto') {
        this.hls.currentLevel = -1;
      } else {
        this.hls.currentLevel = Number(level);
      }
      this.emit('qualitychange', { level });
    }
  }

  setSubtitle(trackId: string | null): void {
    if (this.hls) {
      if (trackId === null) {
        this.hls.subtitleTrack = -1;
        this.hls.subtitleDisplay = false;
      } else {
        this.hls.subtitleTrack = Number(trackId);
        this.hls.subtitleDisplay = false; // DefaultUI renders cues via cuechange
      }
    }
  }

  setAudioTrack(trackId: string): void {
    if (this.hls) {
      this.hls.audioTrack = Number(trackId);
    }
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

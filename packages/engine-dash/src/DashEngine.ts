import { IEngine, PlayerSource, EngineEvents } from '@flux/core';

export class DashEngine implements IEngine {
  public readonly id = 'dash';
  public readonly isNative = false;
  
  private video: HTMLVideoElement | null = null;
  private player: any | null = null;
  private dashjs: any | null = null;
  private lastSource: PlayerSource | null = null;
  private retryCount = 0;
  private readonly maxRetries = 2;
  private listeners: Map<string, Array<(payload: any) => void>> = new Map();
  private domListeners: Array<{event: string, handler: EventListener}> = [];

  canPlayType(type: string): boolean {
    return type === 'dash';
  }

  canPlaySource(source: string): boolean {
    return source.toLowerCase().includes('.mpd');
  }

  private async ensureDashJs() {
    if (!this.dashjs) {
      this.dashjs = await import('dashjs');
    }
    return this.dashjs;
  }

  attach(video: HTMLVideoElement): void {
    this.video = video;
    this.bindDomEvents();
    if (this.player) {
      this.player.attachView(video);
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
    this.retryCount = 0;

    const dashjs = await this.ensureDashJs();
    
    if (this.player) {
      this.player.destroy();
    }
    
    this.player = dashjs.MediaPlayer().create();
    this.player.updateSettings({
      streaming: {
        text: {
          defaultEnabled: true
        }
      }
    });

    this.registerTrackSyncEvents();

    this.player.on(dashjs.MediaPlayer.events.QUALITY_CHANGE_RENDERED, (e: any) => {
      if (e.mediaType === 'video') {
        const isAuto = this.player!.getSettings().streaming?.abr?.autoSwitchBitrate?.video;
        this.emit('qualitychange', { level: isAuto ? 'auto' : e.newQuality });
        this.syncTracks();
      }
    });

    this.player.on(dashjs.MediaPlayer.events.TRACK_CHANGE_RENDERED, () => {
      this.syncTracks();
    });

    await new Promise<void>((resolve, reject) => {
      let resolved = false;
      const cleanupReadyHandlers = () => {
        if (!this.player) return;
        this.player.off(dashjs.MediaPlayer.events.STREAM_INITIALIZED, onReady);
        this.player.off(dashjs.MediaPlayer.events.PLAYBACK_METADATA_LOADED, onReady);
        this.player.off(dashjs.MediaPlayer.events.ERROR, onFatalLoadError);
      };

      const onReady = () => {
        if (resolved) return;
        resolved = true;
        this.syncTracks();
        cleanupReadyHandlers();
        resolve();
      };

      const onFatalLoadError = (e: any) => {
        const code = e?.error?.code || 'UNKNOWN';
        const message = String(e?.error?.message || 'Dash error');
        const lower = message.toLowerCase();
        const isManifestOrSegment = lower.includes('manifest') || lower.includes('segment') || lower.includes('download');

        if (isManifestOrSegment && this.retryCount < this.maxRetries && this.lastSource) {
          this.retryCount += 1;
          this.player?.attachSource?.(this.lastSource.src);
          this.emit('error', {
            error: {
              code: `DASH_${String(code)}_RETRY`,
              message: `Recovered load failure (${this.retryCount}/${this.maxRetries})`,
              engine: this.id,
              recoverable: true,
              originalError: e
            }
          });
          return;
        }

        const isRecoverable = false;
        this.emit('error', {
          error: {
            code: `DASH_${String(code)}`,
            message,
            engine: this.id,
            recoverable: isRecoverable,
            originalError: e
          }
        });
        if (!resolved) {
          cleanupReadyHandlers();
          reject(new Error(e?.error?.message || 'Dash load failed'));
        }
      };

      this.player!.on(dashjs.MediaPlayer.events.STREAM_INITIALIZED, onReady);
      this.player!.on(dashjs.MediaPlayer.events.PLAYBACK_METADATA_LOADED, onReady);
      this.player!.on(dashjs.MediaPlayer.events.ERROR, onFatalLoadError);

      this.player!.initialize(this.video!, source.src, source.autoplay || false);
    });
  }

  private registerTrackSyncEvents() {
    if (!this.player || !this.dashjs) return;

    const candidateEventKeys = [
      'STREAM_INITIALIZED',
      'PLAYBACK_METADATA_LOADED',
      'CAN_PLAY',
      'PERIOD_SWITCH_COMPLETED',
      'MANIFEST_LOADED',
      'TEXT_TRACKS_ADDED',
      'TEXT_TRACK_ADDED',
      'TRACK_CHANGE_RENDERED'
    ];

    for (const key of candidateEventKeys) {
      const eventName = (this.dashjs.MediaPlayer.events as unknown as Record<string, string | undefined>)[key];
      if (!eventName) continue;
      this.player.on(eventName, () => {
        this.syncTracks();
      });
    }

    const errorEvent = (this.dashjs.MediaPlayer.events as Record<string, string | undefined>).ERROR;
    if (errorEvent) {
      this.player.on(errorEvent, (e: any) => {
        this.handleDashRuntimeError(e);
      });
    }
  }

  private handleDashRuntimeError(e: any) {
    const errorCode = String(e?.error?.code || '').toLowerCase();
    const errorMessage = String(e?.error?.message || '').toLowerCase();
    const isBufferStalled = errorCode.includes('buffer_stalled') || errorCode.includes('bufferstalled') || errorMessage.includes('buffer stalled');
    const isNetworkOrSegment = errorCode.includes('manifest') || errorCode.includes('download') || errorMessage.includes('segment') || errorMessage.includes('manifest');
    const isDecode = errorCode.includes('media') || errorMessage.includes('decode');

    if (isBufferStalled) {
      const now = this.video?.currentTime ?? 0;
      if (this.video) {
        // Nudge playback head to exit transient gaps and resume playback.
        this.video.currentTime = now + 0.05;
        void this.video.play().catch(() => undefined);
      }
      this.emit('error', {
        error: {
          code: 'DASH_BUFFER_STALL_RECOVERED',
          message: 'Buffer stall detected and playback recovery attempted',
          engine: this.id,
          recoverable: true,
          originalError: e
        }
      });
      return;
    }

    if (isNetworkOrSegment && this.retryCount < this.maxRetries && this.lastSource) {
      this.retryCount += 1;
      (this.player as any).attachSource?.(this.lastSource.src);
      this.emit('error', {
        error: {
          code: 'DASH_NETWORK_RETRY',
          message: `Recovered network/segment issue (${this.retryCount}/${this.maxRetries})`,
          engine: this.id,
          recoverable: true,
          originalError: e
        }
      });
      return;
    }

    if (isDecode) {
      const currentQuality = (this.player as any).getQualityFor?.('video');
      if (typeof currentQuality === 'number' && currentQuality > 0) {
        this.player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false } } } });
        this.player.setRepresentationForTypeByIndex?.('video', currentQuality - 1);
        this.emit('error', {
          error: {
            code: 'DASH_DECODE_FALLBACK',
            message: 'Decode issue detected, switched to lower quality',
            engine: this.id,
            recoverable: true,
            originalError: e
          }
        });
        return;
      }
    }
  }

  private getQualityLadder(): any[] {
    if (!this.player) return [];
    const p = this.player as any;

    const bitrateInfo = p.getBitrateInfoListFor?.('video');
    if (Array.isArray(bitrateInfo) && bitrateInfo.length > 0) {
      return bitrateInfo;
    }

    const reps = p.getRepresentationsByType?.('video');
    if (Array.isArray(reps) && reps.length > 0) {
      return reps.map((rep: any, index: number) => ({
        qualityIndex: rep.qualityIndex ?? index,
        bitrate: rep.bandwidth ?? rep.bitrate,
        width: rep.width,
        height: rep.height,
        id: rep.id
      }));
    }

    return [];
  }

  private getTracks(type: 'text' | 'audio'): any[] {
    if (!this.player) return [];

    const playerTracks = (this.player as any).getTracksFor?.(type);
    if (Array.isArray(playerTracks) && playerTracks.length > 0) {
      return playerTracks;
    }

    if (!this.video) return [];

    if (type === 'text' && this.video.textTracks) {
      return Array.from(this.video.textTracks).map((track, index) => ({
        id: String(index),
        index,
        lang: track.language,
        label: track.label,
        kind: track.kind,
        _native: track
      }));
    }

    return [];
  }

  private normalizeTrackLabel(track: any, fallbackPrefix: string, index: number): string {
    const role = Array.isArray(track?.roles) && track.roles.length > 0 ? ` (${track.roles[0]})` : '';
    const language = track?.lang || track?.language || '';
    const label = track?.label || track?.name || language || `${fallbackPrefix} ${index + 1}`;
    return `${label}${role}`;
  }

  private syncTracks() {
    if (!this.player) return;

    const bitrates = this.getQualityLadder();
    const qualities = bitrates.map((b: any, index: number) => {
      const qualityIndex = b.qualityIndex ?? index;
      const bitrate = b.bandwidth ?? b.bitrate;
      return {
        id: qualityIndex,
        label: b.height ? `${b.height}p (${Math.round((bitrate || 0) / 1000)}kbps)` : `Quality ${index + 1} (${Math.round((bitrate || 0) / 1000)}kbps)`,
        bitrate,
        width: b.width,
        height: b.height,
        selected: !(this.player!.getSettings().streaming?.abr?.autoSwitchBitrate?.video) && 
                  (this.player as any).getQualityFor('video') === qualityIndex
      };
    });

    const textTracks = this.getTracks('text');
    const currentTextTrack = this.player!.getCurrentTrackFor?.('text');
    const subtitles = textTracks.map((t: any, index: number) => ({
      id: String(t.id ?? t.index ?? index),
      label: this.normalizeTrackLabel(t, 'Subtitle', index),
      language: t.lang || t.language,
      selected: currentTextTrack ? currentTextTrack === t : t._native?.mode === 'showing'
    }));

    const rawAudioTracks = this.getTracks('audio');
    const currentAudioTrack = this.player!.getCurrentTrackFor?.('audio');
    const audioTracks = rawAudioTracks.map((t: any, index: number) => ({
      id: String(t.id ?? t.index ?? index),
      label: this.normalizeTrackLabel(t, 'Audio', index),
      language: t.lang || t.language,
      selected: currentAudioTrack ? currentAudioTrack === t : Boolean(t?.selected)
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
    if (this.player) {
      this.player.destroy();
      this.player = null;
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
    if (this.player) {
      if (level === 'auto') {
        this.player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: true } } } });
        this.emit('qualitychange', { level: 'auto' });
      } else {
        this.player.updateSettings({ streaming: { abr: { autoSwitchBitrate: { video: false } } } });
        this.player.setRepresentationForTypeByIndex('video', Number(level));
        this.emit('qualitychange', { level });
      }
    }
  }

  setSubtitle(trackId: string | null): void {
    if (this.player) {
        if (trackId === null) {
            this.player.setTextTrack(-1);
        } else {
            const tracks = this.player.getTracksFor('text');
            const targetTrack = tracks.find((t: any) => t.id === trackId || String(t.index) === trackId);
            if (targetTrack) {
                this.player.setCurrentTrack(targetTrack);
            }
        }
    }
  }

  setAudioTrack(trackId: string): void {
    if (this.player) {
        const tracks = this.player.getTracksFor('audio');
        const targetTrack = tracks.find((t: any) => t.id === trackId || String(t.index) === trackId);
        if (targetTrack) {
            this.player.setCurrentTrack(targetTrack);
        }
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

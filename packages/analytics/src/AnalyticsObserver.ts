import { PlayerPublicCore, SessionTraceEvent } from '@flux/core';

export class AnalyticsObserver {
  private player: PlayerPublicCore;
  private adapter: (event: string, payload: any) => void;
  private cleans: Array<() => void> = [];
  private loadStartedAt: number | null = null;
  private playbackStartedAt: number | null = null;
  private rebufferStartedAt: number | null = null;
  private totalRebufferMs = 0;
  private rebufferCount = 0;
  private sessionStartedAt = Date.now();
  private manifestLoadedAt: number | null = null;
  private firstFrameAt: number | null = null;
  private trace: SessionTraceEvent[] = [];
  private bitrateTimeline: Array<{ at: number; bitrate: number | null; quality: string | number | 'auto' }> = [];

  constructor(player: PlayerPublicCore, adapter?: (event: string, payload: any) => void) {
    this.player = player;
    this.adapter = adapter || ((e: string, p: any) => console.log(`[Analytics] ${e}`, p));
    this.bind();
  }

  private bind() {
    this.emit('player.created', 'lifecycle', {});

    const events = [
      'source_loading',
      'source_loaded',
      'playback_requested',
      'playback_started',
      'seek_start',
      'seek_complete',
      'error',
    ];

    events.forEach(eventName => {
      this.cleans.push(
        this.player.on(eventName, (payload: any) => {
          if (eventName === 'source_loading') {
            this.loadStartedAt = Date.now();
            this.playbackStartedAt = null;
            this.manifestLoadedAt = null;
            this.firstFrameAt = null;
            this.rebufferCount = 0;
            this.totalRebufferMs = 0;
          }
          if (eventName === 'source_loaded') {
            this.manifestLoadedAt = Date.now();
            this.emit('qoe.startup.manifest_loaded', 'qoe', {
              manifestLoadMs: this.loadStartedAt ? this.manifestLoadedAt - this.loadStartedAt : null
            });
          }
          if (eventName === 'playback_started' && this.playbackStartedAt === null) {
            this.playbackStartedAt = Date.now();
            this.firstFrameAt = this.playbackStartedAt;
            this.emit('qoe.startup.first_frame', 'qoe', {
              firstFrameMs: this.loadStartedAt ? this.firstFrameAt - this.loadStartedAt : null,
              manifestLoadMs: this.loadStartedAt && this.manifestLoadedAt ? this.manifestLoadedAt - this.loadStartedAt : null,
              postManifestToFirstFrameMs: this.firstFrameAt && this.manifestLoadedAt ? this.firstFrameAt - this.manifestLoadedAt : null
            });
          }
          this.emit(this.normalizeEventName(eventName), this.categoryForEvent(eventName), this.withQoe(payload));
        })
      );
    });

    this.cleans.push(
      this.player.on('state:paused', (paused: any) => {
        if (paused) this.emit('playback.pause', 'playback', this.withQoe({ currentTime: this.player.getState().currentTime }));
      })
    );

    this.cleans.push(
      this.player.on('state:buffered', (_buffered: any) => {
        if (this.player.getState().readyState === 2) {
           if (this.rebufferStartedAt === null) {
             this.rebufferStartedAt = Date.now();
             this.rebufferCount += 1;
             this.emit('playback.buffering_start', 'qoe', this.withQoe({
               currentTime: this.player.getState().currentTime,
               rebufferCount: this.rebufferCount,
               sinceStartMs: Date.now() - this.sessionStartedAt
             }));
           }
        }
      })
    );
    
    this.cleans.push(
      this.player.on('state:readyState', (state: any) => {
        if (state === 4) {
           if (this.rebufferStartedAt !== null) {
             const rebufferMs = Date.now() - this.rebufferStartedAt;
             this.totalRebufferMs += rebufferMs;
             this.rebufferStartedAt = null;
             this.emit('playback.buffering_end', 'qoe', this.withQoe({
               currentTime: this.player.getState().currentTime,
               rebufferMs,
               rebufferCount: this.rebufferCount,
               totalRebufferMs: this.totalRebufferMs,
               sinceStartMs: Date.now() - this.sessionStartedAt
             }));
           }
        }
      })
    );
    
    this.cleans.push(this.player.on('state:selectedQuality', (quality: any) => {
      const state = this.player.getState();
      const selected = state.availableQualities.find((q) => q.selected);
      this.bitrateTimeline.push({ at: Date.now(), bitrate: selected?.bitrate || null, quality });
      this.emit('track.quality_changed', 'track', this.withQoe({ quality }));
    }));
    this.cleans.push(this.player.on('state:selectedSubtitle', (subtitle: any) => this.emit('track.subtitle_changed', 'track', this.withQoe({ subtitle }))));
    this.cleans.push(this.player.on('state:selectedAudioTrack', (audioTrack: any) => this.emit('track.audio_changed', 'track', this.withQoe({ audioTrack }))));
    this.cleans.push(this.player.on('state:volume', (volume: any) => this.emit('playback.volume_changed', 'playback', this.withQoe({ volume }))));
    this.cleans.push(this.player.on('state:muted', (muted: any) => this.emit('playback.muted_changed', 'playback', this.withQoe({ muted }))));
    this.cleans.push(this.player.on('state:playbackRate', (rate: any) => this.emit('playback.rate_changed', 'playback', this.withQoe({ rate }))));

    this.cleans.push(this.player.on('error', (errorPayload: any) => {
      const error = errorPayload?.error || errorPayload;
      this.emit('error.classified', 'error', {
        classification: this.classifyError(error),
        code: error?.code,
        message: error?.message
      });
    }));
  }

  getSessionTrace(): SessionTraceEvent[] {
    return this.trace.map((entry) => ({
      ...entry,
      payload: JSON.parse(JSON.stringify(entry.payload ?? null))
    }));
  }

  private normalizeEventName(eventName: string): string {
    const map: Record<string, string> = {
      source_loading: 'source.loading',
      source_loaded: 'source.loaded',
      playback_requested: 'playback.requested',
      playback_started: 'playback.started',
      seek_start: 'playback.seek_start',
      seek_complete: 'playback.seek_complete',
      error: 'playback.error'
    };
    return map[eventName] || eventName;
  }

  private withQoe(payload: any) {
    const state = this.player.getState();
    const selected = state.availableQualities.find((quality: { selected: boolean }) => quality.selected);
    const playbackQuality = (this.player as any).getVideoPlaybackQuality?.() || undefined;
    return {
      ...payload,
      qoe: {
        startupTimeMs: this.loadStartedAt && this.playbackStartedAt ? this.playbackStartedAt - this.loadStartedAt : null,
        manifestLoadMs: this.loadStartedAt && this.manifestLoadedAt ? this.manifestLoadedAt - this.loadStartedAt : null,
        firstFrameMs: this.loadStartedAt && this.firstFrameAt ? this.firstFrameAt - this.loadStartedAt : null,
        rebufferCount: this.rebufferCount,
        totalRebufferMs: this.totalRebufferMs,
        bitrate: selected?.bitrate || null,
        droppedFrames: playbackQuality?.droppedVideoFrames ?? null,
        bitrateTimeline: this.bitrateTimeline.slice(-20)
      }
    };
  }

  private pendingTracks: Array<() => void> = [];
  private flushTimer?: ReturnType<typeof setTimeout>;

  private flushTracks() {
    clearTimeout(this.flushTimer);
    this.flushTimer = undefined;
    for (const send of this.pendingTracks.splice(0)) send();
  }

  private emit(event: string, category: SessionTraceEvent['category'], payload: any) {
    const at = Date.now();
    const traceEvent: SessionTraceEvent = {
      at,
      sinceStartMs: at - this.sessionStartedAt,
      event,
      category,
      payload
    };
    this.trace.push(traceEvent);
    if (this.trace.length > 500) {
      this.trace.shift();
    }
    // Keep trace timestamps synchronous. Batch startup track bursts until the
    // next lifecycle event or a quiet turn, preserving adapter event order.
    if (category === 'track' && this.loadStartedAt !== null && this.firstFrameAt === null) {
      this.pendingTracks.push(() => this.adapter(event, payload));
      this.flushTimer ??= setTimeout(() => this.flushTracks(), 100);
      return;
    }
    if (this.pendingTracks.length) this.flushTracks();
    this.adapter(event, payload);
  }

  private classifyError(error: any): 'network' | 'decode' | 'drm' | 'unknown' {
    const code = String(error?.code || '').toLowerCase();
    const message = String(error?.message || '').toLowerCase();
    if (code.includes('network') || message.includes('network') || message.includes('manifest') || message.includes('segment')) {
      return 'network';
    }
    if (code.includes('media') || message.includes('decode') || message.includes('demux')) {
      return 'decode';
    }
    if (code.includes('drm') || message.includes('drm') || message.includes('key system') || message.includes('license')) {
      return 'drm';
    }
    return 'unknown';
  }

  private categoryForEvent(eventName: string): SessionTraceEvent['category'] {
    if (eventName === 'error') return 'error';
    if (eventName.startsWith('seek') || eventName.startsWith('playback')) return 'playback';
    if (eventName.startsWith('source')) return 'lifecycle';
    return 'qoe';
  }

  destroy() {
    this.cleans.forEach(c => c());
    this.flushTracks();
  }
}

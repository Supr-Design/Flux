import videojs from 'video.js';
import 'videojs-contrib-dash';
import type Player from 'video.js/dist/types/player';
import { BenchmarkAdapter, BenchmarkSource } from './types';

const sourceType = (source: BenchmarkSource): string => {
  if (source.typeHint === 'hls') return 'application/x-mpegURL';
  if (source.typeHint === 'dash') return 'application/dash+xml';
  if (source.typeHint === 'mp4') return 'video/mp4';
  return source.mimeType ?? 'application/octet-stream';
};

export class VideoJsBenchmarkAdapter implements BenchmarkAdapter {
  name = 'videojs';
  private player: Player | null = null;
  private video: HTMLVideoElement | null = null;

  async setup(container: HTMLElement, source: BenchmarkSource): Promise<void> {
    const video = document.createElement('video');
    video.className = 'video-js vjs-default-skin';
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    container.innerHTML = '';
    container.appendChild(video);

    this.video = video;
    this.player = videojs(video, {
      controls: false,
      autoplay: false,
      muted: true,
      preload: 'auto',
      fluid: true,
      html5: {
        vhs: {
          enableLowInitialPlaylist: true
        }
      }
    });

    this.player.src({
      src: source.src,
      type: sourceType(source)
    });

    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Video.js setup timeout')), 20000);
      this.player!.one('loadedmetadata', () => {
        window.clearTimeout(timeout);
        resolve();
      });
      this.player!.one('error', () => {
        window.clearTimeout(timeout);
        reject(this.player?.error() ?? new Error('Video.js failed to load source'));
      });
    });
  }

  async play(): Promise<void> {
    await this.player?.play();
  }

  async destroy(): Promise<void> {
    this.player?.dispose();
    this.player = null;
    this.video = null;
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.video;
  }

  getDiagnostics(): Record<string, unknown> {
    return {
      error: this.player?.error() ?? null,
      currentType: this.player?.currentType?.() ?? null
    };
  }
}

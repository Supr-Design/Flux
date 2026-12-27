import shaka from 'shaka-player/dist/shaka-player.compiled.js';
import { BenchmarkAdapter, BenchmarkSource } from './types';

shaka.polyfill.installAll();

export class ShakaBenchmarkAdapter implements BenchmarkAdapter {
  name = 'shaka';
  private player: shaka.Player | null = null;
  private video: HTMLVideoElement | null = null;

  async setup(container: HTMLElement, source: BenchmarkSource): Promise<void> {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.controls = false;
    container.innerHTML = '';
    container.appendChild(video);

    this.video = video;
    this.player = new shaka.Player(video);

    await this.player.load(source.src);
  }

  async play(): Promise<void> {
    await this.video?.play();
  }

  async destroy(): Promise<void> {
    await this.player?.destroy();
    this.player = null;
    this.video = null;
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.video;
  }

  getDiagnostics(): Record<string, unknown> {
    return {
      stats: this.player?.getStats?.() ?? null
    };
  }
}

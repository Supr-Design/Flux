import { BenchmarkAdapter, BenchmarkSource } from './types';

export class NativeBenchmarkAdapter implements BenchmarkAdapter {
  name = 'native';
  private video: HTMLVideoElement | null = null;

  async setup(container: HTMLElement, source: BenchmarkSource): Promise<void> {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.preload = 'auto';
    video.controls = false;
    video.src = source.src;

    container.innerHTML = '';
    container.appendChild(video);
    this.video = video;
  }

  async play(): Promise<void> {
    await this.video?.play();
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.video;
  }

  getDiagnostics(): Record<string, unknown> {
    return {
      readyState: this.video?.readyState ?? null
    };
  }

  async destroy(): Promise<void> {
    if (this.video) {
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.load();
      this.video.remove();
    }
    this.video = null;
  }
}

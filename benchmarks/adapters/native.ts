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

    await new Promise<void>((resolve, reject) => {
      const timeout = window.setTimeout(() => reject(new Error('Native video setup timeout')), 20000);
      const onReady = () => {
        cleanup();
        resolve();
      };
      const onError = () => {
        cleanup();
        reject(video.error ?? new Error('Native video failed to load source'));
      };
      const cleanup = () => {
        window.clearTimeout(timeout);
        video.removeEventListener('loadedmetadata', onReady);
        video.removeEventListener('error', onError);
      };
      video.addEventListener('loadedmetadata', onReady);
      video.addEventListener('error', onError);
      video.load();
    });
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

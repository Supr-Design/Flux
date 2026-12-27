import Hls from 'hls.js';
import { MediaPlayer } from 'dashjs';
import { BenchmarkAdapter, BenchmarkSource } from './types';

// Standalone library baselines use their default ABR and buffer settings.
export class StreamingAdapter implements BenchmarkAdapter {
  private video = document.createElement('video');
  private dispose?: () => void;

  constructor(public name: 'hls.js' | 'dash.js') {}

  async setup(container: HTMLElement, source: BenchmarkSource) {
    this.video.preload = 'auto';
    this.video.muted = true;
    this.video.playsInline = true;
    container.replaceChildren(this.video);
    if (this.name === 'hls.js') {
      const hls = new Hls();
      this.dispose = () => hls.destroy();
      hls.loadSource(source.src);
      hls.attachMedia(this.video);
    } else {
      const dash = MediaPlayer().create();
      this.dispose = () => dash.destroy();
      dash.initialize(this.video, source.src, false);
    }
  }

  getVideoElement() { return this.video; }
  play() { return this.video.play(); }
  async destroy() { this.dispose?.(); }
}

// Only enabled by the local runner with a licensed SDK and matching domain.
export class BitmovinAdapter implements BenchmarkAdapter {
  name = 'bitmovin';
  private player: any;
  private host?: HTMLElement;

  async setup(container: HTMLElement, source: BenchmarkSource) {
    const { bitmovin, bitmovinKey } = window as any;
    if (!bitmovin?.player?.Player || !bitmovinKey) throw new Error('Licensed Bitmovin SDK and key required');
    this.host = container;
    this.player = new bitmovin.player.Player(container, {
      key: bitmovinKey, playback: { muted: true, autoplay: false }, ui: false
    });
    await this.player.load(source.typeHint === 'mp4'
      ? { progressive: [{ url: source.src, type: 'video/mp4' }] }
      : { [source.typeHint!]: source.src });
  }

  getVideoElement() { return this.host?.querySelector('video') ?? null; }
  async play() { await this.player.play(); }
  async destroy() { await this.player?.destroy(); }
}

import { describe, expect, test } from 'vitest';
import { EngineRegistry } from './EngineRegistry';
import type { EngineEvents, IEngine, PlayerSource } from './types';

class MockEngine implements IEngine {
  readonly id: string;
  readonly isNative: boolean;

  constructor(id: string, isNative: boolean, private readonly supportsType: string[], private readonly sourceMatcher: RegExp) {
    this.id = id;
    this.isNative = isNative;
  }

  canPlayType(type: string): boolean {
    return this.supportsType.includes(type);
  }

  canPlaySource(source: string): boolean {
    return this.sourceMatcher.test(source);
  }

  async load(_source: PlayerSource): Promise<void> {}
  async play(): Promise<void> {}
  pause(): void {}
  async destroy(): Promise<void> {}
  seek(_time: number): void {}
  setVolume(_volume: number): void {}
  setMuted(_muted: boolean): void {}
  setPlaybackRate(_rate: number): void {}
  setQuality(_level: string | number | 'auto'): void {}
  setSubtitle(_trackId: string | null): void {}
  setAudioTrack(_trackId: string): void {}
  attach(_video: HTMLVideoElement): void {}
  on<K extends keyof EngineEvents>(_event: K, _cb: (payload: EngineEvents[K]) => void): () => void {
    return () => {};
  }
  off<K extends keyof EngineEvents>(_event: K, _cb: (payload: EngineEvents[K]) => void): void {}
}

describe('EngineRegistry', () => {
  test('returns null when explicit type is unsupported', () => {
    const registry = new EngineRegistry();
    registry.register(new MockEngine('native', true, ['mp4'], /\.mp4$/));

    expect(registry.findEngineForSource('dash', 'https://example.com/video.mpd')).toBeNull();
  });

  test('selects by source when type is auto', () => {
    const registry = new EngineRegistry();
    const hls = new MockEngine('hls', false, ['hls'], /\.m3u8/);
    const native = new MockEngine('native', true, ['mp4'], /\.mp4$/);
    registry.register(hls);
    registry.register(native);

    expect(registry.findEngineForSource('auto', 'https://example.com/stream.m3u8')).toBe(hls);
    expect(registry.findEngineForSource('auto', 'https://example.com/stream.unknown')).toBeNull();
  });
});

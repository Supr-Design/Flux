import { expect, test, describe } from 'vitest';
import { detectSourceType } from './SourceDetector';
import { EventBus } from './EventBus';
import { PlayerState } from './PlayerState';

describe('SourceDetector', () => {
  test('detects hls', () => {
    expect(detectSourceType('http://test.com/stream.m3u8')).toBe('hls');
  });
  test('detects dash', () => {
    expect(detectSourceType('http://test.com/stream.MPD')).toBe('dash');
  });
  test('detects mp4', () => {
    expect(detectSourceType('video.mp4')).toBe('mp4');
  });
  test('defaults to auto', () => {
    expect(detectSourceType('http://test.com/stream')).toBe('auto');
  });
});

describe('EventBus', () => {
  test('emits and receives events', () => {
    const bus = new EventBus();
    let val = 0;
    bus.on('test', (v) => val = v);
    bus.emit('test', 5);
    expect(val).toBe(5);
  });
  test('unsubscribes correctly', () => {
    const bus = new EventBus();
    let count = 0;
    const unsub = bus.on('test', () => count++);
    bus.emit('test');
    unsub();
    bus.emit('test');
    expect(count).toBe(1);
  });
});

describe('PlayerState', () => {
  test('updates return modified copy and emit events', () => {
    const bus = new EventBus();
    let changes = 0;
    bus.on('state:change', () => changes++);
    
    const state = new PlayerState(bus);
    expect(state.snapshot.paused).toBe(true);
    
    state.update({ paused: false, volume: 0.5 });
    
    expect(state.snapshot.paused).toBe(false);
    expect(state.snapshot.volume).toBe(0.5);
    expect(changes).toBe(1);
  });
});

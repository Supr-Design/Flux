import { expect, test } from 'vitest';
import { BufferPolicy } from './BufferPolicy';

const sample = { duration: 4, bytes: 500000, elapsedMs: 1000, bitrate: 1000000, ahead: 6, rate: 1 };

test('expands before starvation, limits repeated drops and recovers gradually', () => {
  const policy = new BufferPolicy('medium');
  expect(policy.observe(sample, 0)?.target).toBe(16);
  const slow = { ...sample, elapsedMs: 7000 };
  expect(policy.observe(slow, 1000)).toMatchObject({ target: 32, risk: true, downgrade: true });
  expect(policy.observe(slow, 2000)?.downgrade).toBe(false);
  expect(policy.observe(sample, 3000)?.target).toBe(32);
  expect(policy.observe(sample, 4000)?.target).toBe(32);
  expect(policy.observe(sample, 5000)?.target).toBe(16);
});

test('takes playback speed into account and ignores invalid measurements', () => {
  const policy = new BufferPolicy('high');
  expect(policy.observe({ ...sample, elapsedMs: NaN }, 0)).toBeUndefined();
  expect(policy.observe({ ...sample, elapsedMs: 2500, rate: 2 }, 0))
    .toMatchObject({ deadline: 3, risk: true, target: 48 });
});

const mockPlayback = () => ({
  currentTime: 5, playbackRate: 1, paused: false, seeking: false,
  buffered: { length: 1, start: () => 0, end: () => 6.5 }
} as unknown as HTMLVideoElement);

test('predicts missed deadlines before completion without overriding the next transfer', () => {
  const policy = new BufferPolicy('medium');
  const video = mockPlayback();
  const key = {};
  policy.watch(key, () => ({ loaded: 100, total: 1000 }), 0);
  policy.finish({});
  expect(policy.check(video, 250)).toBeUndefined();
  expect(policy.check(video, 1000)).toMatchObject({ remaining: 9, deadline: 1.5, target: 32 });
  expect(policy.check(video, 1250)).toBeUndefined();
  expect(policy.underPressure).toBe(true);
  policy.watch({}, () => ({ loaded: 1000, total: 1000 }), 1250);
  expect(policy.check(video, 2000)).toBeUndefined();
});

test('detects silent requests even with unknown content length and skips pause and seek', () => {
  const policy = new BufferPolicy('low');
  const video = mockPlayback();
  policy.watch({}, () => ({ loaded: NaN, total: NaN }), 0);
  expect(policy.check({ ...video, paused: true }, 1000)).toBeUndefined();
  expect(policy.check({ ...video, seeking: true }, 1000)).toBeUndefined();
  expect(policy.check(video, 1000)).toMatchObject({ remaining: null, target: 20 });
  policy.watch({}, () => ({ loaded: 0, total: 0 }), 1500);
  policy.finish();
  expect(policy.check(video, 3000)).toBeUndefined();
});

test('high safety keeps a larger cushion without exceeding the pressure limit', () => {
  const policy = new BufferPolicy('high');
  expect(policy.observe(sample, 0)?.target).toBe(36);
  policy.watch({}, () => ({ loaded: 0, total: 0 }), 0);
  expect(policy.check(mockPlayback(), 1000)?.target).toBe(48);
});

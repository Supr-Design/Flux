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

test('only suggests recovery once after sustained healthy transfers and sufficient buffer', () => {
  const p = new BufferPolicy('high');
  const healthy = { ...sample, ahead: 10 };
  p.observe({ ...sample, elapsedMs: 6000 }, 0);
  expect(p.observe(healthy, 1000)?.recoveryBudget).toBe(0);
  expect(p.observe(healthy, 2000)?.recoveryBudget).toBe(0);
  expect(p.observe(sample, 3000)?.recoveryBudget).toBe(0);
  expect(p.observe(healthy, 4000)?.recoveryBudget).toBeGreaterThan(1000000);
  expect(p.observe(healthy, 5000)?.recoveryBudget).toBe(0);
});

test('grows adaptive reserve only after playback and preserves low and high presets', () => {
  const video = mockPlayback();
  for (const [bias, base, reserve] of [['low',10,10], ['medium',16,32], ['high',36,36]] as const) {
    const policy = new BufferPolicy(bias);
    policy.enableAdaptiveReserve({...video,currentTime:0} as HTMLVideoElement);
    expect(policy.observe(sample,0)?.target).toBe(base);
    policy.enableAdaptiveReserve(video);
    expect(policy.observe(sample,1000)?.target).toBe(reserve);
  }
});

test('keeps suggesting recovery as a slow network improves', () => {
  const policy = new BufferPolicy('medium');
  const small = { duration: 4, bytes: 150000, bitrate: 300000, ahead: 20, rate: 1 };
  policy.observe({ ...small, elapsedMs: 8000 }, 0);
  const budgets = [2000, 2000, 2000, 2000, 600, 600, 600].map((elapsedMs, i) =>
    policy.observe({ ...small, elapsedMs }, 1000 * (i + 1))!.recoveryBudget);
  // The average still counts the first transfer as slow. The first suggestion then reflects slow
  // transfers, so a later one must see the faster network.
  expect(budgets.map(b => b > 0)).toEqual([false, false, false, true, false, false, true]);
  expect(budgets[6]).toBeGreaterThan(budgets[3] * 1.5);
});

test.each([['dash', 1], ['hls', 2]] as const)('%s recovery expires and re-arms only on pressure', (format, count) => {
  const policy = new BufferPolicy('medium', format);
  const fast = { ...sample, ahead: 24 };
  for (let episode = 0; episode < 2; episode++) {
    const start = episode * 100000;
    policy.observe({ ...fast, elapsedMs: 7000 }, start);
    const hints = Array.from({ length: 60 }, (_, i) => policy.observe(fast, start + (i + 1) * 1000)!.recoveryBudget);
    expect(hints.filter(Boolean)).toHaveLength(count);
    expect(hints.slice(6).every(hint => !hint)).toBe(true);
  }
});

test('bounds large forward buffers by bytes while leaving space for two segments', () => {
  const policy = new BufferPolicy('high');
  const heavy = { ...sample, bitrate: 16000000, bytes: 8000000, ahead: 24 };
  expect(policy.observe(heavy, 0)?.target).toBe(16);
  expect(policy.observe({ ...heavy, bitrate: 50000000, bytes: 25000000 }, 1000)?.target).toBe(8);
});

test('DASH saves its one hint until the next bitrate is affordable', () => {
  const policy = new BufferPolicy('medium', 'dash');
  policy.observe({ ...sample, elapsedMs: 7000 }, 0);
  const healthy = { ...sample, ahead: 30, nextBitrate: 2100000 };
  const hints = Array.from({ length: 12 }, (_, i) => policy.observe(healthy, 1000 * (i + 1))!.recoveryBudget);
  expect(hints.slice(0, 3)).toEqual([0, 0, 0]);
  expect(hints.filter(Boolean)).toHaveLength(1);
  expect(Math.max(...hints)).toBeGreaterThanOrEqual(healthy.nextBitrate);
});

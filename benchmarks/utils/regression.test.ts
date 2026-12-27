import { expect, test } from 'vitest';
import type { BenchmarkRunResult } from '../adapters/types';
import { checkRegression } from './regression';

function samples() {
  return ['flux', 'hls.js'].flatMap(player => Array.from({ length: 7 }, () => ({
    player, scenario: 'hls-matched', networkProfile: 'fast-4g', cacheMode: 'cold',
    playbackWindowMs: 1000, initialHeight: 240, startup: { timeToFirstFrameMs: 350 },
    playback: { total_rebuffer_count: 0 }
  } as BenchmarkRunResult)));
}

test('accepts matched starts and rejects missing controls, quality changes and rebuffering', () => {
  const rows = samples();
  expect(checkRegression(rows).flux.count).toBe(7);
  expect(() => checkRegression(rows.slice(0, 7))).toThrow();
  rows[0].initialHeight = 480;
  expect(() => checkRegression(rows)).toThrow();
  rows[0].initialHeight = 240;
  rows[0].playback.total_rebuffer_count = 1;
  expect(() => checkRegression(rows)).toThrow();
});

test('rejects a slow tail or median regression against the control', () => {
  const rows = samples();
  rows[0].startup.timeToFirstFrameMs = 1300;
  expect(() => checkRegression(rows)).toThrow();
  rows.slice(0, 7).forEach(r => { r.startup.timeToFirstFrameMs = 430; });
  expect(() => checkRegression(rows)).toThrow();
});

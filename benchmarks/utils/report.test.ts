import { expect, test } from 'vitest';
import type { BenchmarkRunResult } from '../adapters/types';
import { buildComparisonReport } from './report';

function runs(count: number) {
  return ['flux', 'hls.js'].flatMap(player => Array.from({ length: count }, (_, iteration) => ({
    player, scenario: 'hls-matched', iteration, cacheMode: 'cold', frameMethod: 'callback',
    environment: { browser: 'test', viewport: { width: 1280, height: 720 } },
    protocol: 'defaults-v2', hidden: false, slot: iteration % 2, orderSeed: 1, advancedSeconds: 7.9, initialHeight: 240, playbackWindowMs: 8000,
    startup: { timeToFirstFrameMs: player === 'flux' ? 800 : 1000 },
    playback: { total_rebuffer_count: 0 }, mainThread: { long_task_total_duration: 0 }
  } as BenchmarkRunResult)));
}
const verdict = (rows: BenchmarkRunResult[]) => buildComparisonReport(rows).comparisons[0].verdict;

test('requires 20 completed, matched samples before ranking', () => {
  expect(verdict(runs(19))).toBe('UNRANKED');
  const data = runs(20);
  expect(verdict(data)).toBe('WIN');
  data[0].initialHeight = 480;
  expect(verdict(data)).toBe('UNRANKED');
});

test('reports a failed attempt without ranking the successful subset', () => {
  const data = runs(21);
  data[0].failure = 'Timeout';
  data[21].failure = 'Timeout';
  expect(verdict(data)).toBe('UNRANKED');
});

test('short startup probes cannot produce playback rankings', () => {
  expect(verdict(runs(20).map(row => ({ ...row, playbackWindowMs: 100 })))).toBe('UNRANKED');
});

test('inverting the players reverses a 4% win instead of turning it into a tie', () => {
  const data = runs(20);
  for (const row of data) row.startup.timeToFirstFrameMs = row.player === 'flux' ? 960 : 1000;
  expect(verdict(data)).toBe('WIN');
  for (const row of data) row.player = row.player === 'flux' ? 'hls.js' : 'flux';
  expect(verdict(data)).toBe('LOSE');
});

test('rejects hidden, unbalanced, shared, stalled and mixed-method trials', () => {
  for (const change of [{ hidden: true }, { slot: 3 }, { advancedSeconds: 0 },
    { frameMethod: 'clock' }, { protocol: 'studio-diagnostic' }]) {
    const data = runs(20);
    Object.assign(data[0], change);
    expect(verdict(data)).toBe('UNRANKED');
  }
  expect(verdict(runs(20).map(r => ({ ...r, cacheMode: 'session' })))).toBe('UNRANKED');
  expect(verdict(runs(20).map(r => ({ ...r, scenario: 'hls-vod' })))).toBe('UNRANKED');
});

test('the verdict is symmetric across the tie boundary', () => {
  for (const delta of [0, 1, 2, 3, 4, 5, 6, 10, 50]) {
    const data = runs(20);
    for (const row of data) row.startup.timeToFirstFrameMs = row.player === 'flux' ? 100 - delta : 100;
    const forward = verdict(data);
    for (const row of data) row.player = row.player === 'flux' ? 'hls.js' : 'flux';
    expect(verdict(data)).toBe(({ WIN: 'LOSE', LOSE: 'WIN', TIE: 'TIE', UNRANKED: 'UNRANKED' })[forward]);
  }
});

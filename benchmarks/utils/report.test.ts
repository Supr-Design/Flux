import { expect, test } from 'vitest';
import type { BenchmarkRunResult } from '../adapters/types';
import { buildComparisonReport } from './report';

function runs(count: number) {
  return ['flux', 'hls.js'].flatMap(player => Array.from({ length: count }, (_, iteration) => ({
    player, scenario: 'hls-vod', iteration, initialHeight: 240, playbackWindowMs: 8000,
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

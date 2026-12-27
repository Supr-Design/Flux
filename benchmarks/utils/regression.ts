import type { BenchmarkRunResult } from '../adapters/types';
import { computeStats } from './stats';

const budgets = {
  'hls-matched': { control: 'hls.js', height: 240, median: 440, p95: 850 },
  'dash-matched': { control: 'dash.js', height: 240, median: 520, p95: 900 },
  'mp4-progressive': { control: 'native', height: 360, median: 255, p95: 600 }
};

// CI smoke thresholds allow scheduler jitter. These are separate from the
// statistical comparison report, which requires at least 20 attempts.
export function checkRegression(rows: BenchmarkRunResult[]) {
  const scenario = rows[0]?.scenario;
  const budget = budgets[scenario as keyof typeof budgets];
  if (!budget) throw new Error('Expected a matched performance scenario');
  const measure = (player: string) => {
    const data = rows.filter(r => r.player === player);
    if (data.length < 7 || data.some(r => r.failure || r.hidden || r.protocol === 'studio-diagnostic' || r.initialHeight !== budget.height ||
        r.networkProfile !== 'fast-4g' || r.cacheMode !== 'cold' || r.scenario !== scenario ||
        r.source !== rows[0].source || (r.playbackWindowMs ?? 0) < 1000 ||
        !Number.isFinite(r.startup.timeToFirstFrameMs) || r.startup.timeToFirstFrameMs! <= 0)) {
      throw new Error('Incomplete or unmatched samples for ' + player);
    }
    return computeStats(data.map(r => r.startup.timeToFirstFrameMs!));
  };
  const flux = measure('flux');
  const control = measure(budget.control);
  if (flux.count !== control.count) throw new Error('Unbalanced performance samples');
  const summary = { scenario, flux, control, budget };
  if (flux.median > budget.median || flux.p95 > budget.p95 ||
      flux.median > control.median * 1.15 + 10 ||
      rows.some(r => r.player === 'flux' && r.playback.total_rebuffer_count > 0)) {
    throw new Error('Playback regression ' + JSON.stringify(summary));
  }
  return summary;
}

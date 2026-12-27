import {
  BenchmarkComparisonRow,
  BenchmarkPlayer,
  BenchmarkRunResult,
  BenchmarkScenarioId,
  BenchmarkSummaryStats
} from '../adapters/types';
import { computeStats } from './stats';

type MetricPack = {
  ttf: BenchmarkSummaryStats;
  rebuffer: BenchmarkSummaryStats;
  longTask: BenchmarkSummaryStats;
};

const keyByPlayerScenario = (
  rows: BenchmarkRunResult[]
): Map<string, BenchmarkRunResult[]> => {
  const map = new Map<string, BenchmarkRunResult[]>();
  for (const row of rows) {
    const key = `${row.scenario}::${row.player}`;
    const list = map.get(key) ?? [];
    if (!row.failure) list.push(row);
    map.set(key, list);
  }
  return map;
};

const summarize = (rows: BenchmarkRunResult[]): MetricPack => {
  return {
    ttf: computeStats(
      rows
        .map(
          (row) =>
            row.startup.totalLoadToFirstFrameMs
            ?? row.startup.startupCompleteMs
            ?? row.startup.timeToFirstFrameMs
        )
        .filter((value): value is number => typeof value === 'number' && Number.isFinite(value))
    ),
    rebuffer: computeStats(rows.map((row) => row.playback.total_rebuffer_count)),
    longTask: computeStats(rows.map((row) => row.mainThread.long_task_total_duration))
  };
};

const verdictFor = (flux: MetricPack, baseline: MetricPack): BenchmarkComparisonRow['verdict'] => {
  const better = (a: MetricPack, b: MetricPack) =>
    a.ttf.median <= b.ttf.median * 0.97 && a.ttf.p95 <= b.ttf.p95 * 0.97 &&
    a.rebuffer.mean <= b.rebuffer.mean && a.longTask.mean <= b.longTask.mean * 1.05;
  if (better(flux, baseline)) return 'WIN';
  if (better(baseline, flux)) return 'LOSE';
  const near = (a: number, b: number) => Math.max(a, b) <= Math.min(a, b) * 1.05;
  if (near(flux.ttf.median, baseline.ttf.median) && near(flux.ttf.p95, baseline.ttf.p95)
      && near(flux.rebuffer.mean, baseline.rebuffer.mean) && near(flux.longTask.mean, baseline.longTask.mean)) return 'TIE';
  return 'UNRANKED';
};

export const buildComparisonReport = (rows: BenchmarkRunResult[]): {
  summaryByPlayerScenario: Record<string, MetricPack>;
  comparisons: BenchmarkComparisonRow[];
  executiveSummary: string;
} => {
  const grouped = keyByPlayerScenario(rows);
  const summaryByPlayerScenario: Record<string, MetricPack> = {};

  for (const [key, list] of grouped.entries()) {
    summaryByPlayerScenario[key] = summarize(list);
  }

  const scenarios = Array.from(new Set(rows.map((row) => row.scenario))) as BenchmarkScenarioId[];
  const baselines: BenchmarkPlayer[] = ['videojs', 'shaka', 'native', 'hls.js', 'dash.js', 'bitmovin'];

  const comparisons: BenchmarkComparisonRow[] = [];

  for (const scenario of scenarios) {
    const fluxKey = `${scenario}::flux`;
    const fluxMetrics = summaryByPlayerScenario[fluxKey];
    if (!fluxMetrics) continue;

    for (const baseline of baselines) {
      const baselineKey = `${scenario}::${baseline}`;
      const baselineMetrics = summaryByPlayerScenario[baselineKey];
      if (!baselineMetrics) continue;

      const pair = rows.filter(r => r.scenario === scenario && (r.player === 'flux' || r.player === baseline));
      const reference = pair[0];
      const slots = (player: BenchmarkPlayer) => pair.filter(r => r.player === player)
        .map(r => r.slot).sort().join(',');
      const comparable = ['hls-matched', 'dash-matched', 'dash-indexed-matched', 'mp4-progressive'].includes(scenario)
        && reference.cacheMode !== 'session' && slots('flux') === slots(baseline)
        && pair.length === 2 * fluxMetrics.ttf.count
        && fluxMetrics.ttf.count >= 20 && fluxMetrics.ttf.count === baselineMetrics.ttf.count
        && pair.every(r => !r.failure && r.protocol === 'defaults-v2' && r.hidden === false
          && r.frameMethod === 'callback' && (r.advancedSeconds ?? 0) > 0
          && r.slot !== undefined && r.orderSeed === reference.orderSeed
          && r.environment.browser === reference.environment.browser
          && r.environment.viewport.width === reference.environment.viewport.width
          && r.environment.viewport.height === reference.environment.viewport.height
          && (r.playbackWindowMs ?? 0) >= 1000 && r.initialHeight && r.initialHeight === pair[0].initialHeight
          && r.cacheMode === pair[0].cacheMode && r.networkProfile === pair[0].networkProfile
          && r.source === pair[0].source && r.playbackWindowMs === pair[0].playbackWindowMs);
      comparisons.push({
        scenario,
        baseline,
        fluxMedianMs: fluxMetrics.ttf.median,
        baselineMedianMs: baselineMetrics.ttf.median,
        fluxP95Ms: fluxMetrics.ttf.p95,
        baselineP95Ms: baselineMetrics.ttf.p95,
        fluxRebufferMean: fluxMetrics.rebuffer.mean,
        baselineRebufferMean: baselineMetrics.rebuffer.mean,
        fluxLongTaskMean: fluxMetrics.longTask.mean,
        baselineLongTaskMean: baselineMetrics.longTask.mean,
        verdict: comparable ? verdictFor(fluxMetrics, baselineMetrics) : 'UNRANKED'
      });
    }
  }

  const wins = comparisons.filter((row) => row.verdict === 'WIN').length;
  const losses = comparisons.filter((row) => row.verdict === 'LOSE').length;
  const ties = comparisons.filter((row) => row.verdict === 'TIE').length;

  const executiveSummary = `${wins} wins · ${ties} ties · ${losses} losses · ${comparisons.length - wins - losses - ties} unranked`;

  return {
    summaryByPlayerScenario,
    comparisons,
    executiveSummary
  };
};

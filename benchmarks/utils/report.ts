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
    list.push(row);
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

const verdictFor = (flux: MetricPack, baseline: MetricPack): 'WIN' | 'TIE' | 'LOSE' => {
  const fluxBetterMedian = flux.ttf.median <= baseline.ttf.median * 0.97;
  const fluxBetterP95 = flux.ttf.p95 <= baseline.ttf.p95 * 0.97;
  const fluxBetterRebuffer = flux.rebuffer.mean <= baseline.rebuffer.mean;
  const fluxBetterLongTask = flux.longTask.mean <= baseline.longTask.mean * 1.05;

  if (fluxBetterMedian && fluxBetterP95 && fluxBetterRebuffer && fluxBetterLongTask) {
    return 'WIN';
  }

  const nearMedian = Math.abs(flux.ttf.median - baseline.ttf.median) <= baseline.ttf.median * 0.05;
  const nearP95 = Math.abs(flux.ttf.p95 - baseline.ttf.p95) <= baseline.ttf.p95 * 0.05;
  if (nearMedian && nearP95) {
    return 'TIE';
  }

  return 'LOSE';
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
  const baselines: BenchmarkPlayer[] = ['videojs', 'shaka', 'native'];

  const comparisons: BenchmarkComparisonRow[] = [];

  for (const scenario of scenarios) {
    const fluxKey = `${scenario}::flux`;
    const fluxMetrics = summaryByPlayerScenario[fluxKey];
    if (!fluxMetrics) continue;

    for (const baseline of baselines) {
      const baselineKey = `${scenario}::${baseline}`;
      const baselineMetrics = summaryByPlayerScenario[baselineKey];
      if (!baselineMetrics) continue;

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
        verdict: verdictFor(fluxMetrics, baselineMetrics)
      });
    }
  }

  const wins = comparisons.filter((row) => row.verdict === 'WIN').length;
  const losses = comparisons.filter((row) => row.verdict === 'LOSE').length;
  const ties = comparisons.filter((row) => row.verdict === 'TIE').length;

  const executiveSummary = `Flux benchmark verdicts: ${wins} WIN, ${ties} TIE, ${losses} LOSE across ${comparisons.length} Flux-vs-baseline scenario comparisons.`;

  return {
    summaryByPlayerScenario,
    comparisons,
    executiveSummary
  };
};

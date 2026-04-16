import { runBenchmarkSuite } from '../../benchmarks/runner';
import {
  BenchmarkExecutionConfig,
  BenchmarkPlayer,
  BenchmarkRunResult,
  BenchmarkScenarioId
} from '../../benchmarks/adapters/types';
import { downloadJson } from '../../benchmarks/utils/export';
import { buildComparisonReport } from '../../benchmarks/utils/report';
import { computeStats } from '../../benchmarks/utils/stats';

const scenarioEl = document.getElementById('scenario') as HTMLSelectElement;
const iterationsEl = document.getElementById('iterations') as HTMLInputElement;
const cacheModeEl = document.getElementById('cacheMode') as HTMLSelectElement;
const networkProfileEl = document.getElementById('networkProfile') as HTMLSelectElement;
const playbackWindowEl = document.getElementById('playbackWindow') as HTMLInputElement;
const runBtn = document.getElementById('runBtn') as HTMLButtonElement;
const exportBtn = document.getElementById('exportBtn') as HTMLButtonElement;
const exportReportBtn = document.getElementById('exportReportBtn') as HTMLButtonElement;
const statusEl = document.getElementById('status') as HTMLParagraphElement;
const summaryEl = document.getElementById('summary') as HTMLDivElement;
const comparisonEl = document.getElementById('comparison') as HTMLDivElement;
const rawEl = document.getElementById('raw') as HTMLPreElement;
const runnerHost = document.getElementById('runnerHost') as HTMLDivElement;

let lastResults: BenchmarkRunResult[] = [];
let lastReport: ReturnType<typeof buildComparisonReport> | null = null;

const selectedPlayers = (): BenchmarkPlayer[] => {
  const inputs = Array.from(document.querySelectorAll('.players input[type="checkbox"]')) as HTMLInputElement[];
  return inputs.filter((el) => el.checked).map((el) => el.value as BenchmarkPlayer);
};

const currentConfig = (): BenchmarkExecutionConfig => {
  return {
    players: selectedPlayers(),
    scenario: scenarioEl.value as BenchmarkScenarioId,
    iterations: Math.max(1, Number(iterationsEl.value || 20)),
    cacheMode: cacheModeEl.value as 'cold' | 'warm',
    networkProfile: networkProfileEl.value as any,
    autoplayMuted: true,
    playbackWindowMs: Math.max(1000, Number(playbackWindowEl.value || 8000))
  };
};

const renderSummary = (results: BenchmarkRunResult[]) => {
  const byPlayer = new Map<string, BenchmarkRunResult[]>();
  for (const row of results) {
    const list = byPlayer.get(row.player) ?? [];
    list.push(row);
    byPlayer.set(row.player, list);
  }

  const rows = Array.from(byPlayer.entries()).map(([player, list]) => {
    const ttf = computeStats(
      list
        .map(
          (r) =>
            r.startup.totalLoadToFirstFrameMs
            ?? r.startup.startupCompleteMs
            ?? r.startup.timeToFirstFrameMs
        )
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    );
    return `<tr><td>${player}</td><td>${ttf.median.toFixed(2)}</td><td>${ttf.p95.toFixed(2)}</td><td>${ttf.mean.toFixed(2)}</td><td>${ttf.stdDev.toFixed(2)}</td></tr>`;
  });

  summaryEl.innerHTML = `
    <table>
      <thead><tr><th>Player</th><th>Median Load→Frame (ms)</th><th>p95 Load→Frame (ms)</th><th>Mean</th><th>StdDev</th></tr></thead>
      <tbody>${rows.join('')}</tbody>
    </table>
  `;
};

const renderComparison = (report: ReturnType<typeof buildComparisonReport>) => {
  const rows = report.comparisons.map((row) => {
    const cls = row.verdict.toLowerCase();
    return `<tr>
      <td>${row.scenario}</td>
      <td>${row.baseline}</td>
      <td>${row.fluxMedianMs.toFixed(2)}</td>
      <td>${row.baselineMedianMs.toFixed(2)}</td>
      <td>${row.fluxP95Ms.toFixed(2)}</td>
      <td>${row.baselineP95Ms.toFixed(2)}</td>
      <td>${row.fluxRebufferMean.toFixed(2)}</td>
      <td>${row.baselineRebufferMean.toFixed(2)}</td>
      <td>${row.fluxLongTaskMean.toFixed(2)}</td>
      <td>${row.baselineLongTaskMean.toFixed(2)}</td>
      <td class="${cls}">${row.verdict}</td>
    </tr>`;
  });

  comparisonEl.innerHTML = `
    <p>${report.executiveSummary}</p>
    <table>
      <thead>
        <tr>
          <th>Scenario</th><th>Baseline</th><th>Flux Median</th><th>Baseline Median</th>
          <th>Flux p95</th><th>Baseline p95</th><th>Flux Rebuffer Mean</th><th>Baseline Rebuffer Mean</th>
          <th>Flux LongTask Mean</th><th>Baseline LongTask Mean</th><th>Verdict</th>
        </tr>
      </thead>
      <tbody>${rows.join('')}</tbody>
    </table>
  `;
};

const runBenchmarks = async (override?: Partial<BenchmarkExecutionConfig>) => {
  const config = {
    ...currentConfig(),
    ...(override ?? {})
  } as BenchmarkExecutionConfig;

  if (config.players.length === 0) {
    throw new Error('Select at least one player');
  }

  runBtn.disabled = true;
  statusEl.textContent = 'Running benchmark...';

  const results = await runBenchmarkSuite(config, runnerHost, (message) => {
    statusEl.textContent = message;
  });

  lastResults = results;
  lastReport = buildComparisonReport(results);

  renderSummary(results);
  renderComparison(lastReport);
  rawEl.textContent = JSON.stringify(results, null, 2);
  statusEl.textContent = `Completed ${results.length} runs.`;
  runBtn.disabled = false;

  return {
    config,
    results,
    report: lastReport
  };
};

runBtn.addEventListener('click', () => {
  runBenchmarks().catch((err) => {
    runBtn.disabled = false;
    statusEl.textContent = `Failed: ${err instanceof Error ? err.message : String(err)}`;
  });
});

exportBtn.addEventListener('click', () => {
  if (lastResults.length === 0) return;
  downloadJson(`benchmark-results-${Date.now()}.json`, lastResults);
});

exportReportBtn.addEventListener('click', () => {
  if (!lastReport) return;
  downloadJson(`benchmark-report-${Date.now()}.json`, lastReport);
});

declare global {
  interface Window {
    __fluxBenchmark?: {
      runBenchmarks: (override?: Partial<BenchmarkExecutionConfig>) => Promise<{
        config: BenchmarkExecutionConfig;
        results: BenchmarkRunResult[];
        report: ReturnType<typeof buildComparisonReport>;
      }>;
      getLastResults: () => BenchmarkRunResult[];
      getLastReport: () => ReturnType<typeof buildComparisonReport> | null;
    };
  }
}

window.__fluxBenchmark = {
  runBenchmarks,
  getLastResults: () => lastResults,
  getLastReport: () => lastReport
};

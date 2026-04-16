import { expect, test } from '@playwright/test';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

type NetworkProfile = 'unthrottled' | 'fast-4g' | 'slow-4g' | 'poor';
type BenchmarkScenario =
  | 'mp4-progressive'
  | 'hls-vod'
  | 'dash-vod'
  | 'hls-live'
  | 'throttled-network'
  | 'cpu-pressure';

const networkPresets: Record<NetworkProfile, { latency: number; down: number; up: number; connectionType: string } | null> = {
  unthrottled: null,
  'fast-4g': { latency: 60, down: 9 * 1024 * 1024 / 8, up: 3 * 1024 * 1024 / 8, connectionType: 'cellular4g' },
  'slow-4g': { latency: 150, down: 1.6 * 1024 * 1024 / 8, up: 750 * 1024 / 8, connectionType: 'cellular3g' },
  poor: { latency: 400, down: 700 * 1024 / 8, up: 300 * 1024 / 8, connectionType: 'cellular2g' }
};

const scenario = (process.env.BENCH_SCENARIO as BenchmarkScenario | undefined) ?? 'hls-vod';
const networkProfile = (process.env.BENCH_NETWORK as NetworkProfile | undefined) ??
  (scenario === 'throttled-network' ? 'slow-4g' : 'unthrottled');
const iterations = Number(process.env.BENCH_ITERATIONS ?? '20');
const cacheMode = (process.env.BENCH_CACHE as 'cold' | 'warm' | undefined) ?? 'cold';
const playersEnv = process.env.BENCH_PLAYERS;
const players = playersEnv
  ? playersEnv.split(',').map((s) => s.trim())
  : ['flux', 'videojs', 'shaka', 'native'];

const waitForBenchmarkApi = async (page: import('@playwright/test').Page) => {
  await page.waitForFunction(() => Boolean((window as any).__fluxBenchmark), undefined, { timeout: 30_000 });
};

const runBenchmarksInPage = async (
  page: import('@playwright/test').Page,
  payload: {
    scenario: BenchmarkScenario;
    iterations: number;
    cacheMode: 'cold' | 'warm';
    networkProfile: NetworkProfile;
    players: string[];
  }
) => {
  const run = async () => {
    await waitForBenchmarkApi(page);
    return await page.evaluate(async ({ scenario, iterations, cacheMode, networkProfile, players }) => {
      if (!(window as any).__fluxBenchmark) {
        throw new Error('Benchmark API not found on dashboard window');
      }

      return await (window as any).__fluxBenchmark.runBenchmarks({
        scenario,
        iterations,
        cacheMode,
        networkProfile,
        players,
        autoplayMuted: true,
        playbackWindowMs: 8000
      });
    }, payload);
  };

  let lastError: unknown;
  for (let attempt = 1; attempt <= 4; attempt += 1) {
    try {
      return await run();
    } catch (error) {
      lastError = error;
      const message = error instanceof Error ? error.message : String(error);
      if (!message.includes('Execution context was destroyed') || attempt === 4) {
        throw error;
      }

      await page.waitForLoadState('domcontentloaded');
      await page.waitForTimeout(250 * attempt);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(String(lastError));
};

test('benchmark suite end-to-end', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Benchmark network throttling uses Chromium CDP APIs.');

  const session = await context.newCDPSession(page);
  await session.send('Network.enable');

  const throttle = networkPresets[networkProfile];
  if (throttle) {
    await session.send('Network.emulateNetworkConditions', {
      offline: false,
      latency: throttle.latency,
      downloadThroughput: throttle.down,
      uploadThroughput: throttle.up,
      connectionType: throttle.connectionType
    });
  }

  if (cacheMode === 'cold') {
    await session.send('Network.clearBrowserCache');
  }

  await page.goto('/', { waitUntil: 'domcontentloaded' });

  const output = await runBenchmarksInPage(page, {
    scenario,
    iterations,
    cacheMode,
    networkProfile,
    players
  });

  expect(output.results.length).toBeGreaterThan(0);

  const outDir = path.join(process.cwd(), 'benchmarks', 'results');
  await fs.mkdir(outDir, { recursive: true });

  const tag = `${Date.now()}-${scenario}-${networkProfile}-${cacheMode}`;
  const resultPath = path.join(outDir, `benchmark-${tag}.json`);
  const reportPath = path.join(outDir, `benchmark-report-${tag}.json`);

  await fs.writeFile(resultPath, JSON.stringify(output.results, null, 2), 'utf-8');
  await fs.writeFile(reportPath, JSON.stringify(output.report, null, 2), 'utf-8');

  test.info().attach('benchmark-results', {
    body: JSON.stringify(output.results, null, 2),
    contentType: 'application/json'
  });

  test.info().attach('benchmark-report', {
    body: JSON.stringify(output.report, null, 2),
    contentType: 'application/json'
  });
});

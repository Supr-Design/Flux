import { trialOrder } from '../../benchmarks/utils/order';
import { checkRegression } from '../../benchmarks/utils/regression';
import { expect, test, type Page } from '@playwright/test';
import { buildComparisonReport } from '../../benchmarks/utils/report';
import type { BenchmarkRunResult, BenchmarkScenarioId, BenchmarkPlayer } from '../../benchmarks/adapters/types';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';

type NetworkProfile = 'unthrottled' | 'fast-4g' | 'slow-4g' | 'poor';
const networkPresets: Record<NetworkProfile, { latency: number; down: number; up: number; connectionType: string } | null> = {
  unthrottled: null,
  'fast-4g': { latency: 60, down: 9 * 1024 * 1024 / 8, up: 3 * 1024 * 1024 / 8, connectionType: 'cellular4g' },
  'slow-4g': { latency: 150, down: 1.6 * 1024 * 1024 / 8, up: 750 * 1024 / 8, connectionType: 'cellular3g' },
  poor: { latency: 400, down: 700 * 1024 / 8, up: 300 * 1024 / 8, connectionType: 'cellular2g' }
};

const orderSeed = Number(process.env.BENCH_SEED ?? 20261227);
const scenario = (process.env.BENCH_SCENARIO as BenchmarkScenarioId | undefined) ??
  (process.env.BENCH_GATE === '1' ? 'hls-matched' : 'hls-vod');
const networkProfile = (process.env.BENCH_NETWORK as NetworkProfile | undefined) ??
  (scenario === 'throttled-network' ? 'slow-4g' : 'unthrottled');
const iterations = Number(process.env.BENCH_ITERATIONS ?? '20');
if (!Number.isInteger(iterations) || iterations < 1 || iterations > 100) throw new Error('Use 1 to 100 iterations');
if (!Object.hasOwn(networkPresets, networkProfile)) throw new Error('Unknown network profile');
const cacheMode = (process.env.BENCH_CACHE as 'cold' | 'warm' | undefined) ?? 'cold';
if (!['warm', 'cold'].includes(cacheMode)) throw new Error('Use warm or cold cache mode');
const restartBrowser = process.env.BENCH_RESTART === '1';
const playersEnv = process.env.BENCH_PLAYERS ?? (process.env.BENCH_GATE === '1'
  ? 'flux,' + (scenario === 'dash-matched' ? 'dash.js' : scenario === 'mp4-progressive' ? 'native' : 'hls.js')
  : undefined);
const players = (playersEnv
  ? playersEnv.split(',').map((s) => s.trim())
  : ['flux', 'videojs', 'shaka', 'native', 'hls.js', 'dash.js']) as BenchmarkPlayer[];
const playbackWindowMs = Number(process.env.BENCH_WINDOW_MS ?? 8000);
if (!Number.isInteger(playbackWindowMs) || playbackWindowMs < 100 || playbackWindowMs > 60000) {
  throw new Error('Use a playback window of 100 to 60000 milliseconds');
}

async function prepare(page: Page, player: BenchmarkPlayer) {
  const session = page.context().browser()?.browserType().name() === 'chromium'
    ? await page.context().newCDPSession(page) : null;
  await session?.send('Network.enable');
  await page.goto('/');
  await page.waitForFunction(() => !!(window as any).__fluxBenchmark);
  if (player === 'bitmovin') {
    const key = process.env.BENCH_BITMOVIN_KEY;
    const path = process.env.BENCH_BITMOVIN_SDK;
    if (!key || !path) throw new Error('Provide BENCH_BITMOVIN_KEY and BENCH_BITMOVIN_SDK');
    await page.addScriptTag({ path });
    await page.evaluate(key => { (window as any).bitmovinKey = key; }, key);
  }
  const throttle = networkPresets[networkProfile];
  if (throttle) {
    if (!session) throw new Error('Network simulation requires Chromium');
    await session.send('Network.emulateNetworkConditions', {
      offline: false, latency: throttle.latency, downloadThroughput: throttle.down,
      uploadThroughput: throttle.up, connectionType: throttle.connectionType
    });
  }
  if (cacheMode === 'cold') await session?.send('Network.clearBrowserCache');
}

async function measure(page: Page, player: BenchmarkPlayer): Promise<BenchmarkRunResult> {
  return page.evaluate(async config => {
    performance.clearResourceTimings();
    const { results } = await (window as any).__fluxBenchmark.runBenchmarks(config);
    const row = results[0];
    row.resources = performance.getEntriesByType('resource').map(entry => {
      const resource = entry as PerformanceResourceTiming;
      return {
        path: new URL(entry.name).pathname,
        startMs: Math.round(performance.timeOrigin + entry.startTime - row.startedAt),
        endMs: Math.round(performance.timeOrigin + resource.responseEnd - row.startedAt),
        transferSize: resource.transferSize
      };
    });
    return row;
  }, { scenario, iterations: 1, playbackWindowMs, cacheMode, networkProfile, players: [player] });
}

test('benchmark suite end-to-end', async ({ browser, page, browserName }) => {
  if (browserName !== 'chromium' && networkProfile !== 'unthrottled') throw new Error('Use unthrottled on Firefox');
  const mime = scenario.startsWith('dash') ? 'application/dash+xml'
    : scenario === 'mp4-progressive' ? 'video/mp4' : 'application/vnd.apple.mpegurl';
  const native = await page.evaluate(type => !!document.createElement('video').canPlayType(type), mime);
  const compatible = players.filter(p => {
    if (p === 'native') return native;
    if (p === 'hls.js') return mime === 'application/vnd.apple.mpegurl';
    if (p === 'dash.js') return mime === 'application/dash+xml';
    return true;
  });
  if (!compatible.length) throw new Error('No compatible players selected');
  test.setTimeout(60000 + compatible.length * iterations * (40000 + playbackWindowMs * 2));
  const results: BenchmarkRunResult[] = [];
  for (let round = 0; round < iterations; round++) {
    const order = trialOrder(compatible, round, orderSeed);
    for (let i = 0; i < compatible.length; i++) {
      const player = order[i];
      // Chromium's media cache can survive Network.clearBrowserCache. Give
      // every attempt its own session and warm only the player being measured.
      const dedicated = restartBrowser ? await browser.browserType().launch() : undefined;
      const context = await (dedicated ?? browser).newContext({ baseURL: test.info().project.use.baseURL });
      try {
        const trial = await context.newPage();
        await prepare(trial, player);
        if (cacheMode === 'warm') {
          const warmup = await measure(trial, player);
          if (warmup.failure) throw new Error('Warm-up failed for ' + player + ' ' + warmup.failure);
        }
        const result = await measure(trial, player);
        results.push({ ...result, iteration: round + 1, orderSeed, slot: i });
        if (i === compatible.length - 1) console.log('Round', round + 1, 'of', iterations);
      } finally {
        if (dedicated) await dedicated.close();
        else await context.close();
      }
    }
  }
  const output = { results, report: buildComparisonReport(results) };

  expect(output.results.length).toBeGreaterThan(0);

  const outDir = path.join(process.cwd(), 'benchmarks', 'results');
  await fs.mkdir(outDir, { recursive: true });

  const tag = `${Date.now()}-${scenario}-${browserName}-${networkProfile}-${cacheMode}${restartBrowser ? "-restart" : ""}`;
  const resultPath = path.join(outDir, `benchmark-${tag}.json`);
  const reportPath = path.join(outDir, `benchmark-report-${tag}.json`);

  await fs.writeFile(resultPath, JSON.stringify(output.results, null, 2), 'utf-8');
  await fs.writeFile(reportPath, JSON.stringify(output.report, null, 2), 'utf-8');

  await test.info().attach('benchmark-results', {
    body: JSON.stringify(output.results, null, 2),
    contentType: 'application/json'
  });

  expect(output.results.filter((r: any) => r.failure).map((r: any) => [r.player, r.failure])).toEqual([]);
  await test.info().attach('benchmark-report', {
    body: JSON.stringify(output.report, null, 2),
    contentType: 'application/json'
  });
  if (process.env.BENCH_GATE === '1') console.log(checkRegression(results));
});

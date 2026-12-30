// Local stress comparison. Independent Chromium sessions share host resources.
// Use individual BENCH_PLAYERS / BENCH_SCENARIO filters for isolated repeats.
import { chromium } from 'playwright';
import { preview } from 'vite';
import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const media = resolve('apps/demo/public/films/sintel');
const dir = await mkdtemp(join(tmpdir(), 'flux-resilience-'));
const films = join(dir, 'films/sintel');
const results = resolve('benchmarks/results');
const stamp = Date.now();
const basePhases = [
  // start (seconds), download (decimal kbit/s), RTT (ms)
  [0, 3500, 60], [6, 360, 180], [36, 1800, 100], [58, 150, 300],
  [88, 3200, 60], [115, 420, 200], [145, 2500, 70]
];
// Preserve the ten original bandwidth traces, including fractional phase times.
function networkPattern(n) {
  if (n === 0) return basePhases;
  let x = n * 7919 + 13;
  const rnd = () => ((x = (x * 48271) % 2147483647) / 2147483647) * 2 - 1;
  return basePhases.map(([at, k, rtt], i) =>
    [i ? at + rnd() * 4 : 0, Math.round(k * (1 + rnd() * 0.25)), rtt]);
}

const baseline = process.env.BENCH_BASELINE;
const batch = Number(process.env.BENCH_BATCH ?? 0);
const reverse = process.env.BENCH_REVERSE === '1';
if (baseline && (![0, 1].includes(batch) || !['hls-vod', 'dash-vod'].includes(process.env.BENCH_SCENARIO))) {
  throw Error('Select hls-vod or dash-vod and batch 0 or 1');
}

const duration = 180000;
const selected = process.env.BENCH_PLAYERS?.split(',');
const scenarios = {
  'hls-vod': ['flux', 'shaka', 'videojs', 'hls.js', 'native'],
  'dash-vod': ['flux', 'shaka', 'videojs', 'dash.js']
};
let server;
let browser;

async function run(player, scenario, pattern = 0, variant = 'benchmarks') {
  const phases = networkPattern(pattern);
  const page = await browser.newPage();
  const timers = [];
  const changes = [];
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await page.goto(server.resolvedUrls.local[0] + variant + '/');
    await page.waitForFunction(() => !!window.__fluxBenchmark);
    if (player === 'native' && !await page.evaluate(() =>
      !!document.createElement('video').canPlayType('application/vnd.apple.mpegurl'))) return;
    const apply = async ([at, kbps, latency]) => {
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false, latency, downloadThroughput: kbps * 125, uploadThroughput: 250000
      });
      changes.push({ at, kbps, latency, applied: Date.now() });
      console.log(scenario, player, at, kbps);
    };
    let mediaBytes = 0;
    const mediaIds = new Set();
    cdp.on('Network.responseReceived', ({ requestId, response }) => {
      if (/\.(mp4|m4s)(\?|$)/.test(response.url)) mediaIds.add(requestId);
    });
    cdp.on('Network.dataReceived', ({ requestId, dataLength }) => {
      if (mediaIds.has(requestId)) mediaBytes += dataLength;
    });
    await apply(phases[0]);
    let networkError;
    await page.exposeFunction('beginProfile', () => {
      for (const phase of phases.slice(1)) timers.push(setTimeout(() => {
        apply(phase).catch(error => { networkError = error; });
      }, phase[0] * 1000));
    });
    const row = await page.evaluate(async ({ player, scenario, duration }) => {
      const samples = [];
      let start = 0;
      document.addEventListener('playing', () => {
        start = performance.now();
        window.beginProfile();
      }, { capture: true, once: true });
      const interval = setInterval(() => {
        const v = document.querySelector('#runnerHost video');
        if (!start || !v) return;
        let ahead = 0;
        for (let i = 0; i < v.buffered.length; i++) {
          if (v.buffered.start(i) <= v.currentTime && v.buffered.end(i) >= v.currentTime) {
            ahead = v.buffered.end(i) - v.currentTime;
          }
        }
        samples.push({ elapsed: (performance.now() - start) / 1000, position: v.currentTime,
          height: v.videoHeight, ahead, readyState: v.readyState });
      }, 500);
      try {
        const { results: [r] } = await window.__fluxBenchmark.runBenchmarks({
          players: [player], scenario, iterations: 1, cacheMode: 'session',
          networkProfile: 'variable', playbackWindowMs: duration
        });
        return { ...r, samples };
      } finally { clearInterval(interval); }
    }, { player, scenario, duration });
    if (networkError) throw networkError;
    if (!row.failure && (changes.length !== phases.length || row.samples.length < 300)) {
      row.failure = 'Incomplete network or playback sampling';
    }
    // Some engines pause internally without firing a waiting event. Keep the
    // clock measurement independent of the browser's rebuffer count.
    const last = row.samples.at(-1);
    const playback = last && {
      observedSeconds: last.elapsed,
      advancedSeconds: last.position,
      lostSeconds: Math.max(0, last.elapsed - last.position),
      topQualityFraction: row.samples.filter(s => s.height >= 480).length / row.samples.length,
      peakBufferSeconds: Math.max(...row.samples.map(s => s.ahead))
    };
    console.log(scenario, player, playback);
    return { ...row, variant, pattern, reverse, mediaBytes, changes, progress: playback };
  } finally {
    timers.forEach(clearTimeout);
    await page.context().close();
  }
}

try {
  await mkdir(films, { recursive: true });
  await mkdir(results, { recursive: true });
  if (baseline) await cp(resolve(baseline), join(dir, 'baseline'), {recursive:true});
  await cp(resolve(process.env.BENCH_CANDIDATE || 'apps/demo/dist/benchmarks'), join(dir, 'benchmarks'), { recursive: true });
  // Remux the repository's CC BY Sintel tracks without re-encoding.
  execFileSync('ffmpeg', ['-loglevel', 'error',
    ...['v240', 'v360', 'v480', 'Stereo'].flatMap(track => ['-stream_loop', '3', '-i', join(media, track + '.mp4')]),
    '-map','0:v','-map','1:v','-map','2:v','-map','3:a','-c','copy','-aspect:v','16:9',
    '-t','200','-seg_duration','4','-use_template','1','-use_timeline','1','-hls_playlist','1',
    '-hls_master_name','master.m3u8','-adaptation_sets','id=0,streams=v id=1,streams=a',
    '-f','dash',join(films, 'trailer.mpd')]);
  server = await preview({ configFile: false, build: { outDir: dir }, preview: { host: '127.0.0.1', port: 5266 } });
  browser = await chromium.launch();
  const jobs = Object.entries(scenarios).flatMap(([format, players]) => {
    if (process.env.BENCH_SCENARIO && process.env.BENCH_SCENARIO !== format) return [];
    if (baseline) {
      const variants = reverse ? ['benchmarks', 'baseline'] : ['baseline', 'benchmarks'];
      return Array.from({length:5}, (_,i) => batch * 5 + i)
        .flatMap(pattern => variants.map(variant => run('flux',format,pattern,variant)));
    }
    return players.filter(p => !selected || selected.includes(p)).map(player => run(player, format));
  });
  if (!jobs.length) throw new Error('No matching scenarios or players');
  const rows = (await Promise.all(jobs)).filter(Boolean);
  const file = join(results, 'benchmark-resilience-' + stamp + '.json');
  await writeFile(file, JSON.stringify(rows, null, 2));
  console.log(file);
  if (!rows.length || rows.some(r => r.failure || r.samples.at(-1)?.position < 1)) process.exitCode = 1;
} finally {
  await browser?.close();
  await server?.close();
  await rm(dir, { recursive: true, force: true });
}

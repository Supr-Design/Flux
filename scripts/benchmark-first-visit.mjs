// Run with node --import tsx scripts/benchmark-first-visit.mjs. Separate from the preloaded lab.
import { build, preview } from 'vite';
import { chromium } from 'playwright';
import { execFileSync } from 'node:child_process';
import { readFile, cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
const { trialOrder } = createRequire(import.meta.url)('../benchmarks/utils/order.ts');

const variant = process.env.BENCH_PACKAGING ?? 'original';
if (!['original','split','ts','template','redirect','ignore'].includes(variant)) throw Error('Unknown packaging');
const dash = variant === 'template' || process.env.BENCH_SCENARIO === 'dash-matched';
if (dash && ['split','ts','redirect'].includes(variant)) throw Error('Choose HLS for this variant');
const ab = process.env.BENCH_PREFETCH_AB === '1';
const players = ab ? ['flux', 'flux-off'] :
  ['flux', 'videojs', 'shaka', ...(dash ? ['dash.js'] : ['hls.js', 'native'])];
const rounds = Number(process.env.BENCH_ITERATIONS || players.length);
if (!Number.isInteger(rounds) || rounds <= 0 || rounds % players.length) {
  throw new Error('Use complete rotations of ' + players.length + ' players');
}
const seed = Number(process.env.BENCH_SEED ?? 424242);
const dir = await mkdtemp(join(tmpdir(), 'flux-visit-'));
const file = resolve('benchmarks/results/benchmark-visit-' + Date.now() + '.json');
const source = { typeHint: dash ? 'dash' : 'hls', src: '/films/sintel/matched.' + (dash ? 'mpd' : 'm3u8') };
const network = { offline: false, latency: 60, downloadThroughput: 9 * 1024 ** 2 / 8,
  uploadThroughput: 3 * 1024 ** 2 / 8, connectionType: 'cellular4g' };
const rows = [];
let server;

// Build in isolation so no player downloads another player's dependencies.
async function bundle(player) {
  const outDir = join(dir, player);
  const entry = resolve('benchmarks/adapters/visit-' + player + '.ts');
  const adapters = { videojs: 'VideoJsBenchmarkAdapter', shaka: 'ShakaBenchmarkAdapter', native: 'NativeBenchmarkAdapter' };
  const start = player.startsWith('flux') ? `
    import { createPlayer } from '@flux/player';
    const instance = createPlayer(host, { ui: {headless:true}, devtools:false,
      performance: {firstSegmentPrefetch: ${ab ? player !== 'flux-off' : 'undefined'}} });
    instance.load({src:source.src,type:source.typeHint,muted:true,autoplay:false}).then(()=>instance.play()).catch(window.fail);
  ` : adapters[player] ? `
    import { ${adapters[player]} as Adapter } from './${player}';
    const instance = new Adapter();
    instance.setup(host, source).then(()=>instance.play()).catch(window.fail);
  ` : `
    ${dash ? "import {MediaPlayer} from 'dashjs';" : "import Hls from 'hls.js';"}
    const v = document.createElement('video');
    v.playsInline = v.muted = true;
    v.preload = 'auto';
    host.append(v);
    ${dash ? 'MediaPlayer().create().initialize(v,source.src,false);' :
      'const hls = new Hls(); hls.loadSource(source.src); hls.attachMedia(v);'}
    v.play().catch(window.fail);
  `;
  await build({
    configFile: resolve('apps/benchmark-dashboard/vite.config.ts'), logLevel: 'error', publicDir: false,
    plugins: [{ name: 'visit', resolveId(id) { if (id === entry) return id; },
      load(id) { if (id === entry) return `const host = document.querySelector('main');
        const source = ${JSON.stringify(source)};
        source.src = new URL(source.src,location.href).href;
        ${start}`; } }],
    build: { outDir, copyPublicDir: false, rollupOptions: { input: entry, output: { entryFileNames: 'player.js' } } }
  });
  await writeFile(join(outDir, 'index.html'), `<!doctype html><meta charset="utf-8">
    <style>video,main{width:640px!important;height:360px!important;display:block}</style>
    <button>Play</button><main></main><script>
    window.fail = e => window.failure = String(e);
    window.onerror = message => fail(message);
    document.querySelector('button').onclick = () => {
      window.clickAt = performance.now();
      const observer = new MutationObserver(() => {
        const video = document.querySelector('video');
        if (!video) return;
        observer.disconnect();
        video.addEventListener('error', () => fail(video.error?.message || 'media error'));
        video.requestVideoFrameCallback(() => {
          window.frame = {navigationMs:performance.now(), height:video.videoHeight,
            hidden:document.hidden, time:video.currentTime};
        });
      });
      observer.observe(document.querySelector('main'), {childList:true,subtree:true});
      import('./player.js').catch(fail);
    };
    </script>`);
}

// All variants use the local 240p video and stereo track. Remux without re-encoding.
async function prepareMedia() {
  const media = join(dir, 'films/sintel');
  await cp('apps/demo/public/films/sintel', media, {recursive:true});
  if (variant === 'split' || variant === 'ts' || variant === 'template') {
    const output = variant === 'template' ? ['-f','dash','-seg_duration','4','-use_template','1','visit.mpd'] :
      ['-f','hls','-hls_playlist_type','vod','-hls_time','4','-hls_segment_type',variant === 'ts' ? 'mpegts' : 'fmp4','visit.m3u8'];
    execFileSync('ffmpeg', ['-loglevel','error','-i','v240.mp4','-i','Stereo.mp4',
      '-map','0:v:0','-map','1:a:0','-c','copy',...output], {cwd:media});
    source.src = '/films/sintel/' + output.at(-1);
  }
  if (variant === 'redirect') {
    for (const name of ['v240','Stereo']) {
      const p = join(media,name + '.m3u8');
      await writeFile(p,(await readFile(p,'utf8')).replaceAll(name + '.mp4', name + '.mp4?token=a%2Fb'));
    }
  }
}

function serveVariant(server) {
  server.middlewares.use((req,res,next) => {
    if (variant === 'ignore' && req.url.endsWith('.mp4')) delete req.headers.range;
    if (variant === 'redirect' && req.url.endsWith('.mp4?token=a%2Fb')) {
      res.writeHead(302,{Location:req.url.split('?')[0] + '?ok=1'});
      return res.end();
    }
    next();
  });
}

async function trial(player, row) {
  const browser = await chromium.launch();
  try {
    row.browser = browser.version();
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', network);
    await cdp.send('Performance.enable');
    const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(m => [m.name,m.value]));
    const requests = new Map();
    cdp.on('Network.requestWillBeSent', ({ requestId, request, timestamp }) => {
      if (!request.url.startsWith('http')) return;
      const previous = requests.get(requestId);
      const range = Object.entries(request.headers).find(([k]) => k.toLowerCase() === 'range')?.[1];
      requests.set(requestId, { path: new URL(request.url).pathname, timestamp:previous?.timestamp ?? timestamp,
        range:range ?? previous?.range, redirected:!!previous, chunks:[] });
    });
    cdp.on('Network.responseReceived', ({requestId, response}) => {
      const req = requests.get(requestId);
      if (req) req.status = response.status;
    });
    cdp.on('Network.loadingFailed', ({requestId, timestamp, canceled, errorText}) => {
      const req = requests.get(requestId);
      if (req) req.failure = {timestamp, canceled, errorText};
    });
    cdp.on('Network.dataReceived', ({ requestId, timestamp, dataLength }) =>
      requests.get(requestId)?.chunks.push([timestamp, dataLength]));
    await page.goto(server.resolvedUrls.local[0] + player + '/index.html');
    const before = await metrics();
    await page.getByRole('button').click();
    await page.waitForFunction(() => window.frame || window.failure, null, {timeout:15000});
    const after = await metrics();
    const frame = await page.evaluate(() => ({...window.frame, clickAt:window.clickAt, failure:window.failure}));
    if (frame.failure) throw Error(frame.failure);
    row.navigationMs = frame.navigationMs;
    row.clickMs = frame.navigationMs - frame.clickAt;
    row.height = frame.height;
    row.taskMs = (after.TaskDuration - before.TaskDuration) * 1000;
    row.requests = [...requests.values()].map(({path,timestamp,chunks,range,redirected,status,failure}) => ({
      path, range, redirected, status,
      failedByFrame: failure && (failure.timestamp - after.NavigationStart) * 1000 <= frame.navigationMs
        ? failure.errorText : undefined,
      startMs: (timestamp - after.NavigationStart) * 1000,
      bodyBytes: chunks.reduce((sum,[t,n]) => sum + ((t - after.NavigationStart) * 1000 <= frame.navigationMs ? n : 0),0)
    })).filter(r => r.startMs <= frame.navigationMs);
    row.jsBytes = row.requests.filter(r => r.path.endsWith('.js')).reduce((s,r) => s + r.bodyBytes,0);
    const media = row.requests.filter(r => /\.(mp4|ts|m4s)$/.test(r.path));
    row.mediaBytes = media.reduce((s,r) => s + r.bodyBytes,0);
    row.firstMediaMs = media[0]?.startMs - frame.clickAt;
    row.failedMediaBytes = media.filter(r => r.failedByFrame || r.status >= 400).reduce((s,r) => s + r.bodyBytes,0);
    // A widened request followed by a request for the original subrange indicates fallback.
    row.rangeFallbacks = media.filter((r,i) => {
      const m = /^bytes=0-(\d+)$/.exec(r.range);
      return m && media.slice(i + 1).some(other => {
        const sub = /^bytes=(\d+)-(\d+)$/.exec(other.range);
        return r.path === other.path && sub && Number(sub[2]) <= Number(m[1]) && r.range !== other.range;
      });
    }).length;
    await page.waitForFunction(time => document.querySelector('video').currentTime > time, frame.time, {timeout:3000});
    if (frame.hidden || frame.height !== 240 || !row.jsBytes || !media.length) throw Error('Invalid sample');
  } finally { await browser.close(); }
}

try {
  await mkdir('benchmarks/results', {recursive:true});
  await prepareMedia();
  for (const player of players) await bundle(player);
  server = await preview({ configFile:false, plugins:[{name:'media-variant',configurePreviewServer:serveVariant}], build:{outDir:dir}, preview:{host:'127.0.0.1',port:5196,strictPort:true} });
  for (let round = 0; round < rounds; round++) {
    for (const [slot, player] of trialOrder(players,round,seed).entries()) {
      const row = {round,slot,player};
      try { await trial(player,row); } catch (error) { row.failure = String(error); process.exitCode = 1; }
      rows.push(row);
      console.log(round,player,row.clickMs,row.jsBytes,row.failure ?? '');
      await writeFile(file,JSON.stringify({network,seed,source,variant,rounds,rows},null,2));
    }
  }
} finally {
  await server?.close();
  await rm(dir,{recursive:true,force:true});
}

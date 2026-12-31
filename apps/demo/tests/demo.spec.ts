import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Playback studio.' })).toBeVisible();
});

for (const name of ['HLS streaming', 'MPEG-DASH', 'Progressive MP4', 'Progressive WebM', 'AV1 in MP4']) {
  test(name + ' advances the content clock', async ({ page }) => {
    await page.getByRole('button', { name: new RegExp(name) }).click();
    const video = page.locator('#player .flux-player-video');
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThan(0);
    await page.locator('.flux-player-big-play').click();
    await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0.1);
  });
}

test('pre-roll finishes before the film starts', async ({ page }) => {
  await page.getByRole('button', { name: /Pre-roll advertising/ }).click();
  await expect(page.locator('#statusPlayback')).toHaveText(/paused|ready/);
  await page.locator('.flux-player-big-play').click();
  await expect(page.getByLabel('Advertisement')).toBeVisible();
  await expect(page.getByLabel('Advertisement')).toHaveCount(0, { timeout: 15000 });
  await expect.poll(() => page.locator('.flux-player-video').evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0.1);
});

test('opens developer tools and framework documentation', async ({ page }) => {
  await page.getByRole('tab', { name: 'Analytics' }).click();
  await page.getByLabel('DevTools overlay').check();
  await expect(page.locator('.flux-devtools-overlay')).toBeVisible();
  await page.getByRole('button', { name: 'Documentation' }).click();
  await page.getByRole('button', { name: 'Svelte' }).click();
  await expect(page.locator('[data-framework-snippet="svelte"]')).toBeVisible();
});

test('a failed creative falls back to content', async ({ page }) => {
  await page.route('**/films/bunny/preroll.mp4', route => route.abort());
  await page.locator('#heroLoadAd').click();
  await expect(page.locator('#player')).not.toHaveAttribute('inert');
  await page.locator('.flux-player-big-play').click();
  await expect.poll(() => page.locator('.flux-player-video').evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0.1);
  await expect(page.getByLabel('Advertisement')).toHaveCount(0);
});

test('the studio fits a phone viewport', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('#heroLoadMp4')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('switches actual HLS renditions, soundtrack and timed captions', async ({ page }) => {
  const video = page.locator('.flux-player-video');
  await expect(page.locator('#qualityChoice option')).toHaveCount(4);
  await page.locator('.flux-player-big-play').click();
  await page.locator('#qualityChoice').selectOption({ label: '240p' });
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).videoHeight)).toBe(240);
  await page.locator('#qualityChoice').selectOption({ label: '480p' });
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).videoHeight), { timeout: 12000 }).toBe(480);
  const mono = page.waitForResponse(r => r.url().endsWith('/Mono.mp4') && r.ok());
  await page.locator('#audioChoice').selectOption({ label: 'Mono' });
  await mono;
  await page.locator('#captionChoice').selectOption({ label: 'English' });
  await expect(page.locator('.flux-player-subtitle-text').first()).toBeVisible({ timeout: 9000 });
  await page.locator('#captionChoice').selectOption({ label: 'Español' });
  await expect(page.locator('.flux-player-subtitles')).toHaveText(/viajera|Fundación|joven|sombra|dragones|dragón|dunas|película/i);
  await page.locator('#captionChoice').selectOption('off');
  await expect(page.locator('.flux-player-subtitles')).toBeEmpty();
});

test('seek previews show different frames', async ({ page }) => {
  const timeline = page.getByRole('slider', { name: 'Seek timeline' });
  const image = page.locator('.flux-player-thumbnail-image');
  await expect.poll(() => page.locator('.flux-player-video').evaluate(el => (el as HTMLVideoElement).duration)).toBeGreaterThan(40);
  await timeline.hover({ position: { x: 8, y: 1 } });
  await expect(image).toBeVisible();
  const first = await image.evaluate(el => el.style.objectPosition);
  await timeline.hover({ position: { x: 150, y: 1 } });
  await expect.poll(() => image.evaluate(el => el.style.objectPosition)).not.toEqual(first);
});

test('encrypted DASH decodes with a browser MediaKeys session', async ({ page }) => {
  await page.getByRole('button', { name: /Encrypted DASH/ }).click();
  await expect(page.locator('#player')).not.toHaveAttribute('inert', { timeout: 15000 });
  await page.locator('.flux-player-big-play').click();
  await expect.poll(() => page.locator('.flux-player-video').evaluate(el => {
    const v = el as HTMLVideoElement;
    return !!v.mediaKeys && v.currentTime > 0.3 && v.getVideoPlaybackQuality().totalVideoFrames > 0;
  }), { timeout: 15000 }).toBeTruthy();
});

test('the second ad marker triggers a real break and resumes the film', async ({ page }) => {
  await page.locator('#heroLoadAd').click();
  await expect(page.locator('.flux-ad-marker')).toHaveCount(2);
  await page.locator('.flux-player-big-play').click();
  const ad = page.getByLabel('Advertisement', { exact: true });
  await expect(ad).toBeVisible();
  await expect(ad).toHaveCount(0, { timeout: 10000 });
  const video = page.locator('.flux-player-video');
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0.1);
  await video.evaluate(el => { (el as HTMLVideoElement).currentTime = 12.1; });
  await expect(ad).toBeVisible();
  await expect(ad).toHaveCount(0, { timeout: 10000 });
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(12.4);
});

test('recovers from a missing first HLS manifest', async ({ page }) => {
  await page.getByRole('button', { name: /Progressive MP4/ }).click();
  await expect(page.locator('.flux-player-video')).toHaveJSProperty('readyState', 4);
  let attempts = 0;
  await page.route('**/sintel/master.m3u8', route => {
    attempts++;
    return attempts === 1 ? route.fulfill({ status: 404 }) : route.continue();
  });
  await page.getByRole('button', { name: /HLS streaming/ }).click();
  await expect.poll(() => attempts).toBeGreaterThan(1);
  await page.locator('.flux-player-big-play').click();
  await expect.poll(() => page.locator('.flux-player-video').evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0.2);
});

test('changes skin and toolbar while the film is playing', async ({ page }) => {
  await page.getByRole('button', { name: /Progressive MP4/ }).click();
  const video = page.locator('.flux-player-video');
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).readyState)).toBeGreaterThan(1);
  await page.locator('.flux-player-big-play').click();
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0.1);
  await page.getByRole('tab', { name: 'Theme' }).click();
  await page.getByLabel('Player accent').fill('#ff8800');
  await expect(page.locator('.flux-player-wrapper')).toHaveCSS('--flux-player-colors-brandPrimary', '#ff8800');
  await page.getByLabel('Toolbar', { exact: true }).selectOption('compact');
  await expect(page.locator('.flux-btn-mute')).toBeHidden();
  await video.hover();
  await page.getByRole('button', { name: '+10s', exact: true }).click();
  await expect.poll(() => video.evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(10);
  await expect(video).toHaveJSProperty('paused', false);
  await page.getByLabel('Toolbar', { exact: true }).selectOption('full');
  await expect(page.locator('.flux-btn-mute')).toBeVisible();
});

test('buffered HLS playback continues across a brief network outage', async ({ page, context }) => {
  const video = page.locator('.flux-player-video');
  await page.locator('.flux-player-big-play').click();
  const position = () => video.evaluate(el => (el as HTMLVideoElement).currentTime);
  await expect.poll(position).toBeGreaterThan(0.1);
  await expect.poll(() => video.evaluate(el => {
    const { buffered, currentTime } = el as HTMLVideoElement;
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) <= currentTime && buffered.end(i) > currentTime) return buffered.end(i) - currentTime;
    }
    return 0;
  })).toBeGreaterThan(4);
  const start = await position();
  await context.setOffline(true);
  try {
    await expect.poll(position).toBeGreaterThan(start + 3);
  } finally {
    await context.setOffline(false);
  }
  await expect(video).toHaveJSProperty('paused', false);
});

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 720 }]) {
  test(`player tools stay in view at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport);
    const player = page.locator('#player');
    const startingPosition = await player.boundingBox();
    await page.getByRole('tab', { name: 'Theme' }).click();
    await page.getByLabel('Light theme').check();
    await page.getByRole('tab', { name: 'Theme' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('tab', { name: 'Analytics' })).toBeFocused();
    const analytics = page.getByRole('tabpanel', { name: 'Analytics' });
    await expect(analytics.getByText('Rebuffers', { exact: true })).toBeInViewport();
    await analytics.evaluate(el => { el.scrollTop = el.scrollHeight; });
    await expect(analytics.getByRole('heading', { name: 'Event Log' })).toBeVisible();
    await expect(player).toBeInViewport({ ratio: 1 });
    expect(await player.boundingBox()).toEqual(startingPosition);
    await page.getByRole('tab', { name: 'Source', exact: true }).click();
    await expect(page.getByLabel('Source Loader')).toBeInViewport();
  });
}

test('documentation diagrams explain formats and open the selected studio tool', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('./#docs');
  const format = page.getByLabel('Source format');
  for (const [value, engine] of [['DASH', 'DASH engine'], ['MP4', 'Native engine'], ['WebM', 'Native engine'], ['HLS', 'HLS engine']]) {
    await format.selectOption(value);
    await expect(page.locator('#path-engine')).toHaveText(engine);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  const map = page.getByRole('group', { name: 'Explore studio tools' });
  for (const tool of ['Analytics', 'Theme', 'Source', 'Library']) {
    await map.getByRole('button', { name: tool }).click();
    await page.getByRole('button', { name: 'Open ' + tool + ' in the studio' }).click();
    await expect(page.getByRole('tab', { name: tool, exact: true })).toBeFocused();
    await expect(page.getByRole('tabpanel', { name: tool, exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Documentation' }).click();
  }
});

test('custom play and pause icons follow playback and reset in place', async ({ page }) => {
  await page.getByRole('tab', { name: 'Theme' }).click();
  const picker = page.getByLabel('Play and pause icons');
  await picker.selectOption('outline');
  const button = page.locator('.flux-btn-play');
  await expect(button.locator('img')).toHaveJSProperty('naturalWidth', 24);
  await page.locator('.flux-player-big-play').click();
  await expect(button).toHaveAccessibleName('Pause');
  await expect(button.locator('img')).toHaveAttribute('src', './icons/outline-pause.svg');
  await picker.selectOption('default');
  await expect(button.locator('svg')).toHaveCount(1);
  await expect(page.locator('.flux-player-video')).toHaveJSProperty('paused', false);
});

test('an early Play click survives a delayed HLS engine download', async ({ page }) => {
  await page.goto('about:blank'); // Stop the previous player before intercepting requests.
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let blocked = false;
  const playlists: string[] = [];
  page.on('request', request => {
    const file = new URL(request.url()).pathname.split('/').pop();
    if (file?.endsWith('.m3u8')) playlists.push(file);
  });
  await page.route('**/assets/*.js', async route => {
    if (/\/hls-[^/]+\.js/.test(route.request().url())) {
      blocked = true;
      await gate;
    }
    await route.continue();
  });
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  try {
    await page.locator('.flux-player-big-play').click();
    if (process.env.FLUX_DEMO_URL) {
      await expect.poll(() => playlists.slice().sort()).toEqual(['Stereo.m3u8', 'master.m3u8', 'v240.m3u8']);
    }
  } finally {
    release();
  }
  await expect.poll(() => page.locator('.flux-player-video').evaluate(el => (el as HTMLVideoElement).currentTime)).toBeGreaterThan(0.1);
  if (process.env.FLUX_DEMO_URL) expect(blocked).toBe(true);
});

for (const format of ['hls', 'dash']) {
  test(`single-rendition ${format} consumes each early media range once`, async ({ page }) => {
    await page.goto('about:blank');
    const hls = format === 'hls';
    const ranges: string[] = [];
    await page.route(hls ? '**/films/sintel/master.m3u8' : '**/films/sintel/trailer.mpd', async route => {
      const url = new URL(hls ? 'matched.m3u8' : 'matched.mpd', route.request().url());
      const response = await route.fetch({ url: url.href });
      await route.fulfill({ response, body: (await response.text()).replaceAll('.mp4</BaseURL>', '.mp4?single</BaseURL>') });
    });
    page.on('request', request => {
      if (!/\/(v240|Stereo)\.mp4/.test(request.url()) || (!hls && !request.url().endsWith('?single'))) return;
      const range = request.headers().range;
      if (/^bytes=(0|956|1076)-/.test(range)) ranges.push(range);
    });
    await page.goto('./', { waitUntil: 'domcontentloaded' });
    if (!hls) await page.getByRole('button', { name: /MPEG-DASH/ }).click();
    await page.locator('.flux-player-big-play').click();
    await expect.poll(() => page.locator('#player .flux-player-video')
      .evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0.2);
    expect(ranges.sort()).toEqual(hls ? ['bytes=0-59672', 'bytes=0-64454'] :
      ['bytes=0-1075', 'bytes=0-955', 'bytes=1076-59672', 'bytes=956-64454']);
  });
}

test('shows an HLS stream without an end marker as live', async ({ page }) => {
  await page.goto('about:blank');
  await page.route(/\/films\/sintel\/[^/]+\.m3u8$/, async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace('#EXT-X-ENDLIST', '') });
  });
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  await page.locator('.flux-player-big-play').click();
  await expect.poll(() => page.locator('#player .flux-player-video')
    .evaluate(v => (v as HTMLVideoElement).readyState)).toBeGreaterThan(1);
  await expect(page.locator('#player .flux-player-live-badge')).not.toHaveClass(/flux-hidden/);
  // Live playlists keep refreshing. Release any request still in flight before the page closes.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
});

test('HLS requests one combined startup range per track', async ({ page }) => {
  await page.goto('about:blank'); // Stop the previous player before intercepting requests.
  const startRanges: string[] = [];
  await page.route(/\/(v240|Stereo)\.mp4$/, async route => {
    const range = route.request().headers().range;
    if (/^bytes=(0|956|1076)-/.test(range)) startRanges.push(range);
    await route.continue();
  });
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  await page.locator('.flux-player-big-play').click();
  await expect.poll(() => page.locator('video').first().evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0.2);
  expect(startRanges.sort()).toEqual(['bytes=0-59672', 'bytes=0-64454']);
});

test('a rejected combined HLS range falls back to the original requests', async ({ page }) => {
  await page.goto('about:blank'); // Stop the previous player before intercepting requests.
  const ranges: string[] = [];
  await page.route('**/v240.mp4', async route => {
    const range = route.request().headers().range;
    ranges.push(range);
    if (range === 'bytes=0-59672') return route.fulfill({ status: 416 });
    await route.continue();
  });
  await page.goto('./', { waitUntil: 'domcontentloaded' });
  await page.locator('.flux-player-big-play').click();
  await expect.poll(() => page.locator('video').first().evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0.2);
  expect(ranges.slice(0, 3)).toEqual(['bytes=0-59672', 'bytes=0-875', 'bytes=1076-59672']);
});

for (const rejected of [false, true]) {
  test(`DASH ${rejected ? 'recovers when a server rejects' : 'sends'} one combined setup range per track`, async ({ page }) => {
    const ranges: string[] = [];
    // HLS may still finish a track change while DASH loads. Tag only the DASH
    // manifest's media URLs so requests from both engines remain distinguishable.
    await page.route('**/films/sintel/trailer.mpd', async route => {
      const response = await route.fetch();
      const body = (await response.text()).replaceAll('.mp4</BaseURL>', '.mp4?dash-track=1</BaseURL>');
      await route.fulfill({ response, body });
    });
    await page.route(/\/films\/sintel\/[^/]+\.mp4\?dash-track=1$/, async route => {
      const file = new URL(route.request().url()).pathname.split('/').pop();
      const range = route.request().headers().range;
      ranges.push(`${file} ${range}`);
      if (rejected && /^bytes=0-(107[56]|955|984)$/.test(range)) return route.fulfill({ status: 416 });
      await route.continue();
    });
    await page.getByRole('button', { name: /MPEG-DASH/ }).click();
    await page.locator('.flux-player-big-play').click();
    await expect.poll(() => page.locator('#player .flux-player-video')
      .evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0.2);
    const merged = ranges.filter(r => /bytes=0-(107[56]|955|984)$/.test(r));
    expect(merged.some(r => r.startsWith('v'))).toBe(true);
    expect(merged.some(r => r.startsWith('Stereo') || r.startsWith('Mono'))).toBe(true);
    expect(new Set(merged).size).toBe(merged.length);
    // Separate index and initialization requests appear only after a rejection.
    expect(ranges.some(r => /bytes=(0-87[56]|87[67]-107[56]|0-767|768-955|0-796|797-984)$/.test(r)), ranges.join(', ')).toBe(rejected);
  });
}

test('shows the build commit and compares it with npm and main on request', async ({ page }) => {
  let requests = 0;
  let online = false;
  await page.route(/registry\.npmjs\.org|api\.github\.com/, async route => {
    requests++;
    if (!online) return route.abort();
    await route.fulfill({
      headers: { 'access-control-allow-origin': '*' },
      json: route.request().url().includes('npmjs') ? { version: '0.0.1' } : {
        sha: 'f'.repeat(40), commit: { message: 'Newest <b>change</b>\n\nBody', committer: { date: '2026-12-31T00:00:00Z' } }
      }
    });
  });
  const build = page.locator('#buildInfo');
  await expect(build.locator('[data-build="sha"]')).toHaveText(/^[0-9a-f]{7}$/);
  await expect(build.locator('[data-build="message"]')).not.toBeEmpty();
  expect(requests).toBe(0);

  await build.locator('summary').click();
  await expect(build.locator('[data-build="npm"]')).toContainText('Couldn\'t check');
  await expect(build.locator('[data-build="main"]')).toContainText('Couldn\'t check');
  online = true;
  await build.locator('summary').click();
  await build.locator('summary').click();
  await expect(build.locator('[data-build="npm"]')).toContainText('0.0.1 · this site was built from');
  await expect(build.locator('[data-build="main"]')).toContainText('fffffff Newest <b>change</b>');
  await expect(build.locator('[data-build="main"]')).toContainText('different from this site');
});

test('Pages lab keeps Run disabled until its script has loaded', async ({ page }) => {
  test.skip(!process.env.FLUX_DEMO_URL, 'The combined lab is part of the production build');
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  await page.route(/\/benchmarks\/assets\/.*\.js/, async route => { await held; await route.continue(); });
  await page.goto('./benchmarks/', { waitUntil: 'commit' });
  await expect(page.locator('#runBtn')).toBeDisabled();
  release();
  await expect(page.locator('#runBtn')).toBeEnabled();
  await expect(page.locator('#status')).toHaveText('Ready to measure');
});

test('Pages lab measures both streaming engines and exports results', async ({ page }) => {
  test.skip(!process.env.FLUX_DEMO_URL, 'The combined lab is part of the production build');
  await page.getByRole('link', { name: /Compare player speeds/ }).click();
  await page.locator('#iterations').fill('1');
  await page.locator('#playbackWindow').fill('1000');
  for (const name of ['videojs', 'shaka', 'native']) await page.locator('input[value="' + name + '"]').uncheck();
  for (const scenario of ['hls-vod', 'dash-vod']) {
    await page.locator('#scenario').selectOption(scenario);
    await page.locator('#runBtn').click();
    await expect(page.locator('#runBtn')).toBeEnabled({ timeout: 12000 });
    await expect(page.locator('#status')).toContainText('2 runs · 0 failed');
    await expect(page.locator('#raw')).toContainText('buffer_prediction');
    await expect(page.locator('#comparison')).toContainText('UNRANKED');
  }
  const download = page.waitForEvent('download');
  await page.locator('#exportBtn').click();
  expect((await download).suggestedFilename()).toMatch(/benchmark-results-.*json/);
});

test('a delayed HLS segment expands the buffer before quality recovery', async ({ page }) => {
  test.skip(!process.env.FLUX_DEMO_URL, 'Uses the production lab');
  await page.getByRole('link', { name: /Compare player speeds/ }).click();
  await page.route('**/v240.mp4', async route => {
    if (route.request().headers().range === 'bytes=59673-152837') {
      await new Promise(resolve => setTimeout(resolve, 2200));
    }
    await route.continue();
  });
  await page.locator('#iterations').fill('1');
  await page.waitForFunction(() => !!(window as any).__fluxBenchmark);
  const { results: [result] } = await page.evaluate(() => (window as any).__fluxBenchmark.runBenchmarks({
    players: ['flux'], scenario: 'hls-vod', iterations: 1, playbackWindowMs: 5000, studioDiagnostic: true
  }));
  expect(result.failure).toBeUndefined();
  const trace = result.diagnostics.sessionTrace;
  expect(trace.some((e: any) => e.event === 'inflight_risk')).toBe(true);
  const targets = trace.filter((e: any) => e.event === 'buffer_prediction' && e.payload.changed);
  expect(targets.map((e: any) => e.payload.target)).toEqual([36, 48, 36]);
  expect(targets[1].payload.risk).toBe(true);
  const release = trace.find((e: any) => e.event === 'startup_quality_cap_released');
  if (release) expect(release.at).toBeGreaterThanOrEqual(targets[2].at);
});

test('DASH retries the original index after a same-size response from the wrong offset', async ({ page }) => {
  let injected = false;
  let retried = false;
  await page.route('**/films/sintel/v*.mp4', async route => {
    const range = route.request().headers().range ?? '';
    const merged = /^bytes=0-(107[56])$/.exec(range);
    if (merged && !injected) {
      injected = true;
      const end = Number(merged[1]);
      return route.fulfill({
        status: 206, contentType: 'video/mp4', body: Buffer.alloc(end + 1),
        headers: { 'Content-Range': 'bytes 1-' + (end + 1) + '/500000' }
      });
    }
    if (injected && /^bytes=87[67]-107[56]$/.test(range)) retried = true;
    await route.continue();
  });
  await page.getByRole('button', { name: /MPEG-DASH/ }).click();
  await page.locator('.flux-player-big-play').click();
  await expect.poll(() => page.locator('#player .flux-player-video')
    .evaluate(v => (v as HTMLVideoElement).currentTime)).toBeGreaterThan(0.2);
  expect(injected && retried).toBe(true);
});

test('prepares DASH while HLS plays and shows the new buffer in Analytics', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', req => {
    if (req.url().endsWith('/sintel/trailer.mpd')) requests.push(req.url());
  });
  await page.locator('.flux-player-big-play').click();
  await expect(page.locator('#statusPlayback')).toHaveText('playing');
  const dash = page.getByRole('button', { name: /MPEG-DASH/ });
  await dash.focus();
  await expect.poll(() => requests.length).toBe(1);
  await expect(page.locator('#demoTitle')).toHaveText('HLS streaming');
  await dash.click();
  await expect(page.locator('#sessionSignal')).toHaveText('Playing MPEG-DASH');
  await page.getByRole('tab', { name: 'Analytics' }).click();
  await expect(page.locator('#reserveValue')).toHaveText(/\d+\.\d s/);
  await expect.poll(() => page.locator('#reserveMeter').evaluate(el => (el as HTMLMeterElement).value)).toBeGreaterThan(0);
  expect(requests).toHaveLength(1);
});

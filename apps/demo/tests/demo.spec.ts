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

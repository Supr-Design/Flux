import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('./');
  await expect(page.getByRole('heading', { name: 'Playback studio.' })).toBeVisible();
});

for (const name of ['HLS streaming', 'MPEG-DASH', 'Progressive MP4']) {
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
  await page.getByLabel('DevTools overlay').check();
  await expect(page.locator('.flux-devtools-overlay')).toBeVisible();
  await page.getByRole('button', { name: 'Documentation' }).click();
  await page.getByRole('button', { name: 'Svelte' }).click();
  await expect(page.locator('[data-framework-snippet="svelte"]')).toBeVisible();
});

test('a failed creative falls back to content', async ({ page }) => {
  await page.route('**/media/preroll.mp4', route => route.abort());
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

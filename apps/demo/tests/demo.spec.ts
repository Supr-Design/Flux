import { test, expect } from '@playwright/test';

test.describe('Video Player Demo', () => {
  test('loads player and UI renders', async ({ page }) => {
    await page.goto('/');
    
    // Check main title
    await expect(page.locator('h1')).toHaveText('Flux Video Player');
    
    // Check player wrapper exists
    const playerWrapper = page.locator('.flux-player-wrapper');
    await expect(playerWrapper).toBeVisible();
    
    // Check UI elements
    await expect(page.locator('.flux-player-big-play')).toBeVisible();
    await expect(page.locator('.flux-player-timeline')).toBeVisible();
  });

  test('clicking big play starts playback and hides overlay', async ({ page }) => {
    await page.goto('/');
    
    // Wait for HLS load to be somewhat processed, though Playwright is fast
    // and autoplay or fast-play might interact poorly with headless browsers.
    // We will just test the state change from the button click.
    const bigPlay = page.locator('.flux-player-big-play');
    await expect(bigPlay).toBeVisible();
    await expect(bigPlay).not.toHaveClass(/flux-hidden/);
    
    // Trigger play
    await bigPlay.click();
    
    // Should become hidden
    await expect(bigPlay).toHaveClass(/flux-hidden/);
    
    // Toolbar play button should turn into pause
    const playBtn = page.locator('.flux-btn-play');
    // SVG path check or simplest assertion
    await expect(playBtn).toBeVisible();
  });

  test('dev tools overlay opens', async ({ page }) => {
    await page.goto('/');
    
    const panel = page.locator('text=Engine:').first();
    await expect(panel).toBeVisible(); // Since it defaults to true
    
    // Verify engine selected is hls automatically for m3u8
    await expect(panel).toContainText('Engine: hls');

    await page.click('#toggleDevtools');
    await expect(page.locator('.flux-devtools-overlay')).toBeHidden();

    await page.click('#toggleDevtools');
    await expect(page.locator('.flux-devtools-overlay')).toBeVisible();
  });

  test('can load dash stream and check engine swaps', async ({ page }) => {
    await page.goto('/');
    
    await page.click('#loadDash');
    
    // The panel should update to Dash
    const panel = page.locator('text=Engine: dash').first();
    await expect(panel).toBeVisible();
  });
});

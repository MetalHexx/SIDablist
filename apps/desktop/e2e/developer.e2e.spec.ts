import type { Locator, Page } from 'playwright';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OUTPUTS, TEENSY_SEED } from './fixtures/devices.js';
import { launchApp, type LaunchedApp } from './launch.js';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

/**
 * A busy machine can release a frame late now and then. Playback that waited on the renderer would
 * be late by more: one of Busy UI's 250 ms holds alone makes about nine frames late. A single stall
 * of around 100 ms passes, which is the price of not failing on a busy machine.
 */
const MAX_LATE_FRAMES = 5;
/** A renderer task this long is one of Busy UI's holds. */
const BUSY_TASK_MS = 200;

const developerPanel = (page: Page): Locator => page.getByRole('region', { name: 'Developer' });
const readout = (page: Page, name: string): Locator =>
  developerPanel(page).getByRole('status', { name });
const outputLight = (page: Page, name: 'Output' | 'Output: warning'): Locator =>
  page.getByRole('button', { name });

/** Turns Developer mode on and starts the test on the seeded device, then closes settings. */
async function developAndTest(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'View' }).waitFor();
  await page.keyboard.press(`${MOD}+Comma`);
  const sections = page.getByRole('navigation', { name: 'Settings sections' });
  await sections.getByText('Developer').click();
  await page.getByRole('switch', { name: 'Dev Mode' }).click();
  await sections.getByText('Devices').click();
  // Scoped to the dialog: the session grid behind it has Stop buttons of its own.
  const settings = page.getByRole('dialog', { name: 'Settings' });
  const test = settings.getByRole('button', { name: 'Test', exact: true });
  await expect.poll(() => test.isDisabled()).toBe(false);
  await test.click();
  await settings.getByRole('button', { name: 'Stop', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await developerPanel(page).waitFor();
}

/** Records the renderer's long tasks from now on, the longest of them in `longest`. */
const watchLongTasks = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const seen = globalThis as { longest?: number };
    seen.longest = 0;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries())
        seen.longest = Math.max(seen.longest ?? 0, entry.duration);
    }).observe({ entryTypes: ['longtask'] });
  });

const longestTask = (page: Page): Promise<number> =>
  page.evaluate(() => (globalThis as { longest?: number }).longest ?? 0);

const resetLongTasks = (page: Page): Promise<void> =>
  page.evaluate(() => {
    (globalThis as { longest?: number }).longest = 0;
  });

/** How many packets playback has released since the test started. */
const released = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      (
        globalThis as { __liveSidDev?: { timing(): { released: number } | null } }
      ).__liveSidDev?.timing()?.released ?? 0,
  );

describe('developer panel', () => {
  let launched: LaunchedApp;
  beforeEach(async () => {
    launched = await launchApp({ fakeMidi: OUTPUTS, seed: TEENSY_SEED });
    await developAndTest(launched.page);
  });
  afterEach(async () => {
    await launched.close();
  });

  it('fills the timing readouts while the test plays', async () => {
    const { page } = launched;
    await expect
      .poll(() => readout(page, 'Jitter').textContent(), { timeout: 15_000 })
      .not.toContain('—');
    for (const name of ['Worst gap', 'Late frames', 'Drift']) {
      expect(await readout(page, name).textContent()).not.toContain('—');
    }
  });

  it('warns on a late frame until the light is clicked', async () => {
    const { page } = launched;
    await expect
      .poll(() => readout(page, 'Jitter').textContent(), { timeout: 15_000 })
      .not.toContain('—');
    await outputLight(page, 'Output').waitFor();

    await page.getByRole('button', { name: 'Inject late frame' }).click();
    await outputLight(page, 'Output: warning').waitFor({ timeout: 10_000 });
    expect(await page.locator('[data-warning]').count()).toBe(1);
    await expect
      .poll(async () => Number(await readout(page, 'Late frames').textContent()), {
        timeout: 10_000,
      })
      .toBeGreaterThanOrEqual(1);

    await outputLight(page, 'Output: warning').click();
    await outputLight(page, 'Output').waitFor();
    expect(await page.locator('[data-warning]').count()).toBe(0);
  });

  it('holds the renderer while Busy UI is on, and frames keep flowing', async () => {
    const { page } = launched;
    await expect
      .poll(() => readout(page, 'Jitter').textContent(), { timeout: 15_000 })
      .not.toContain('—');
    await watchLongTasks(page);
    const releasedBefore = await released(page);

    await page.getByRole('switch', { name: 'Busy UI' }).click();
    await expect
      .poll(() => longestTask(page), { timeout: 5000 })
      .toBeGreaterThanOrEqual(BUSY_TASK_MS);
    await page.waitForTimeout(2000);
    // A second of frames at the least: a stream that stopped would also report no late frame.
    expect(await released(page)).toBeGreaterThan(releasedBefore + 50);
    expect(Number(await readout(page, 'Late frames').textContent())).toBeLessThanOrEqual(
      MAX_LATE_FRAMES,
    );

    await page.getByRole('switch', { name: 'Busy UI' }).click();
    await page.waitForTimeout(1000);
    await resetLongTasks(page);
    await page.waitForTimeout(2000);
    expect(await longestTask(page)).toBeLessThan(BUSY_TASK_MS);
  });
});

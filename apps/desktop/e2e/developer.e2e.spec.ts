import type { Locator, Page } from 'playwright';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OUTPUTS, TEENSY_SEED } from './fixtures/devices.js';
import { launchApp, type LaunchedApp } from './launch.js';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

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
  await page.getByRole('switch', { name: 'Developer mode' }).click();
  await sections.getByText('Devices').click();
  const test = page.getByRole('button', { name: 'Test', exact: true });
  await expect.poll(() => test.isDisabled()).toBe(false);
  await test.click();
  await page.getByRole('button', { name: 'Stop', exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await developerPanel(page).waitFor();
}

/** Counts the output light's flashes from now on: each activity burst alternates `data-flash`. */
const countFlashes = (page: Page): Promise<void> =>
  page.evaluate(() => {
    const seen = globalThis as { flashes?: number };
    seen.flashes = 0;
    new MutationObserver((records) => {
      seen.flashes = (seen.flashes ?? 0) + records.length;
    }).observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ['data-flash'],
    });
  });

const flashes = (page: Page): Promise<number> =>
  page.evaluate(() => (globalThis as { flashes?: number }).flashes ?? 0);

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

  it('keeps activity flowing while Busy UI holds the renderer', async () => {
    const { page } = launched;
    await expect
      .poll(() => readout(page, 'Jitter').textContent(), { timeout: 15_000 })
      .not.toContain('—');
    await countFlashes(page);

    await page.getByRole('switch', { name: 'Busy UI' }).click();
    await page.waitForTimeout(3000);
    expect(await flashes(page)).toBeGreaterThan(0);
    expect(
      await developerPanel(page).getByRole('button', { name: 'Inject late frame' }).isEnabled(),
    ).toBe(true);

    await page.getByRole('switch', { name: 'Busy UI' }).click();
  });
});

import type { Locator, Page } from 'playwright';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MISSING_DEVICE_SEED, OUTPUTS } from './fixtures/devices.js';
import { launchApp, type LaunchedApp } from './launch.js';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

async function openDevices(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'View' }).waitFor();
  await page.keyboard.press(`${MOD}+Comma`);
  await page.getByRole('list', { name: 'Devices' }).waitFor();
}

/** The list item of an output, found by its switch, whose name is the output's own. */
const row = (page: Page, output: string): Locator =>
  page
    .getByRole('list', { name: 'Devices' })
    .getByRole('listitem')
    .filter({ has: page.getByRole('switch', { name: output, exact: true }) });

const outputSwitch = (page: Page, output: string): Locator =>
  page.getByRole('switch', { name: output, exact: true });

const testButton = (page: Page): Locator => page.getByRole('button', { name: /^(Test|Stop)$/ });

/** Whether the top bar's output light has flashed since the app started. */
const lightLit = (page: Page): Promise<boolean> =>
  page.evaluate(() => document.querySelector('[data-lit]') !== null);

const currentStep = (page: Page): Promise<string | null> =>
  page
    .locator('[aria-current="step"]')
    .textContent({ timeout: 1000 })
    .catch(() => null);

describe('devices settings', () => {
  let launched: LaunchedApp;
  beforeEach(async () => {
    launched = await launchApp({ fakeMidi: OUTPUTS, seed: MISSING_DEVICE_SEED });
    await openDevices(launched.page);
  });
  afterEach(async () => {
    await launched.close();
  });

  it('lists every output the system reports and the missing device', async () => {
    const { page } = launched;
    const items = page.getByRole('list', { name: 'Devices' }).getByRole('listitem');
    await expect(items.count()).resolves.toBe(4);
    for (const output of ['TeensyROM MIDI', '2- TeensyROM MIDI', 'loopMIDI Port', 'USBSID-Pico']) {
      await row(page, output).waitFor();
    }
    expect(await outputSwitch(page, 'TeensyROM MIDI').getAttribute('aria-checked')).toBe('false');
    expect(await outputSwitch(page, 'USBSID-Pico').getAttribute('aria-checked')).toBe('true');
  });

  it('shows what playback reports: available, in use and missing, with Test following it', async () => {
    const { page } = launched;
    await outputSwitch(page, 'TeensyROM MIDI').click();
    await outputSwitch(page, '2- TeensyROM MIDI').click();
    await row(page, 'TeensyROM MIDI').getByText('Available').waitFor();
    await row(page, '2- TeensyROM MIDI').getByText('In use').waitFor();
    await row(page, 'USBSID-Pico').getByText('Missing').waitFor();

    // The seeded device is selected when settings open, and it is missing.
    expect(await testButton(page).isDisabled()).toBe(true);

    await row(page, '2- TeensyROM MIDI').getByRole('button').click();
    expect(await testButton(page).isDisabled()).toBe(true);

    await row(page, 'TeensyROM MIDI').getByRole('button').click();
    await expect.poll(() => testButton(page).isDisabled()).toBe(false);
  });

  it('keeps a rename, the clock and the chips across a restart', async () => {
    const { page } = launched;
    await outputSwitch(page, 'TeensyROM MIDI').click();
    await row(page, 'TeensyROM MIDI').getByRole('button').click();

    await page.getByRole('textbox', { name: 'Name' }).fill('Left rack');
    await page.keyboard.press('Enter');
    await row(page, 'TeensyROM MIDI').getByText('Left rack').waitFor();
    await page.getByRole('radio', { name: 'NTSC' }).click();
    await page.getByRole('button', { name: 'Add chip' }).click();
    await page
      .getByRole('radiogroup', { name: 'Chip 2 model' })
      .getByRole('radio', { name: '8580' })
      .click();
    await expect
      .poll(() =>
        page
          .getByRole('radiogroup', { name: 'Chip 2 model' })
          .getByRole('radio', { name: '8580' })
          .getAttribute('aria-checked'),
      )
      .toBe('true');

    await launched.restart();
    const after = launched.page;
    await openDevices(after);
    await row(after, 'TeensyROM MIDI').getByText('Left rack').waitFor();
    await row(after, 'TeensyROM MIDI').getByRole('button').click();
    expect(await after.getByRole('textbox', { name: 'Name' }).inputValue()).toBe('Left rack');
    expect(await after.getByRole('radio', { name: 'NTSC' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    const second = after.getByRole('radiogroup', { name: 'Chip 2 model' });
    expect(await second.getByRole('radio', { name: '8580' }).getAttribute('aria-checked')).toBe(
      'true',
    );
    expect(
      await after
        .getByRole('radiogroup', { name: 'Chip 1 model' })
        .getByRole('radio', { name: '6581' })
        .getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('plays the test tune: the light goes active and the steps advance until Stop', async () => {
    const { page } = launched;
    await outputSwitch(page, 'TeensyROM MIDI').click();
    await row(page, 'TeensyROM MIDI').getByText('Available').waitFor();
    await row(page, 'TeensyROM MIDI').getByRole('button').click();
    expect(await lightLit(page)).toBe(false);

    await page.getByRole('button', { name: 'Test', exact: true }).click();
    await page.getByRole('button', { name: 'Stop', exact: true }).waitFor();
    await expect.poll(() => lightLit(page), { timeout: 15_000 }).toBe(true);

    const seen = new Set<string>();
    await expect
      .poll(
        async () => {
          const step = await currentStep(page);
          if (step !== null) seen.add(step.trim());
          return seen.size;
        },
        { timeout: 30_000, interval: 100 },
      )
      .toBeGreaterThan(1);

    await page.getByRole('button', { name: 'Stop', exact: true }).click();
    await page.getByRole('button', { name: 'Test', exact: true }).waitFor();
    await expect.poll(() => page.locator('[aria-current="step"]').count()).toBe(0);
  });
});

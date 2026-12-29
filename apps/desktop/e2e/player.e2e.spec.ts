import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { NO_PLAYER_DEVICE } from '@live-sid/core';
import type { Locator, Page } from 'playwright';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OUTPUTS, TEENSY_SEED } from './fixtures/devices.js';
import { sid } from './fixtures/sid.js';
import { launchApp, type LaunchedApp } from './launch.js';
import { killAndAwaitRefork } from './utility-processes.js';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const TITLE = 'Relink';
const PLAYING = 'Playing on TeensyROM MIDI';
/** Playback waits 10 s on a dead storage link before it fails: waiting longer reports its reason. */
const PLAY_TIMEOUT_MS = 20_000;

const developerPanel = (page: Page): Locator => page.getByRole('region', { name: 'Developer' });
/** The player's status line. The readouts are `output`s, which carry no `role` attribute. */
const statusLine = (page: Page): Locator => developerPanel(page).locator('[role="status"]');
const statusText = (page: Page): Promise<string> => statusLine(page).innerText();
const elapsed = (page: Page): Promise<string> =>
  developerPanel(page).getByRole('status', { name: 'Elapsed' }).innerText();

/** Turns Developer mode on, adds `folder` to the library and selects its tune in the Browser. */
async function selectTune(page: Page, folder: string): Promise<void> {
  await page.getByRole('radiogroup', { name: 'View' }).waitFor();
  await page.keyboard.press(`${MOD}+Comma`);
  await page.getByRole('navigation', { name: 'Settings sections' }).getByText('Developer').click();
  await page.getByRole('switch', { name: 'Dev Mode' }).click();
  await page.keyboard.press('Escape');
  await developerPanel(page).waitFor();

  await page.waitForFunction(() => (globalThis as { __liveSidDev?: unknown }).__liveSidDev);
  await page.evaluate(
    (path) =>
      (
        globalThis as unknown as { __liveSidDev: { addFolder(path: string): Promise<void> } }
      ).__liveSidDev.addFolder(path),
    folder,
  );
  await page.getByRole('treeitem', { name: basename(folder) }).click();
  await page
    .getByRole('treegrid', { name: 'Tunes' })
    .getByRole('row')
    .filter({ hasText: TITLE })
    .click();
}

/** Plays the selected tune from a stopped player, and waits for its position to move. */
async function play(page: Page): Promise<void> {
  await expect.poll(() => statusText(page)).toBe('Stopped');
  expect(await elapsed(page)).toBe('—');
  await page.getByRole('button', { name: 'Play selected tune' }).click();
  await expect.poll(() => statusText(page), { timeout: PLAY_TIMEOUT_MS }).toBe(PLAYING);
  // The position is counted from the deck's own frames: past a second, the tune is really running.
  await expect.poll(() => elapsed(page), { timeout: 10_000 }).toMatch(/^0:0[1-9]$/);
}

async function stop(page: Page): Promise<void> {
  await page.getByRole('button', { name: 'Stop player' }).click();
  await expect.poll(() => statusText(page)).toBe('Stopped');
}

/** Records every text the player's status line takes from now on, for `statusesSeen`. */
const recordStatuses = (page: Page): Promise<void> =>
  statusLine(page).evaluate((line) => {
    const seen: string[] = [];
    (globalThis as { statusesSeen?: string[] }).statusesSeen = seen;
    new MutationObserver(() => seen.push(line.textContent ?? '')).observe(line, {
      childList: true,
      characterData: true,
      subtree: true,
    });
  });

const statusesSeen = (page: Page): Promise<string[]> =>
  page.evaluate(() => (globalThis as { statusesSeen?: string[] }).statusesSeen ?? []);

describe('playing a library tune', () => {
  let launched: LaunchedApp;
  let music: string;
  beforeEach(async () => {
    music = mkdtempSync(join(tmpdir(), 'live-sid-e2e-music-'));
    writeFileSync(join(music, 'relink.sid'), sid(TITLE));
    launched = await launchApp({ fakeMidi: OUTPUTS, seed: TEENSY_SEED });
    await selectTune(launched.page, music);
  });
  afterEach(async () => {
    await launched.close();
    rmSync(music, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('plays it, and again after storage and then playback have been forked again', async () => {
    const { app, page } = launched;
    await play(page);
    await stop(page);

    // Every play reads the tune from storage, so this one needs the new storage linked to playback.
    await killAndAwaitRefork(app, ['live-sid-storage']);
    await play(page);
    await stop(page);

    await recordStatuses(page);
    await killAndAwaitRefork(app, ['live-sid-playback']);
    // The new playback knows no device until the page, linked to it, sends them. Until it says so,
    // the page still shows what the old one reported, and a Play would be sent to nobody.
    await expect.poll(() => statusesSeen(page), { timeout: 30_000 }).toContain(NO_PLAYER_DEVICE);
    await play(page);
    await stop(page);
  });
});

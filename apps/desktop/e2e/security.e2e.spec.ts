import type { ElectronApplication, Page } from 'playwright';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { launchApp, type LaunchedApp } from './launch.js';

/** `.invalid` never resolves, so nothing leaves the machine even with a protection gone. */
const FOREIGN_URL = 'https://live-sid.invalid/';

async function ready(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'View' }).waitFor();
}

/**
 * The window's preferences as Electron runs them, defaults filled in. `getLastWebPreferences` is
 * Electron's own method, missing from its type definitions.
 */
const webPreferences = (app: ElectronApplication): Promise<Record<string, unknown>> =>
  app.evaluate(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0]?.webContents as unknown as {
      getLastWebPreferences(): Record<string, unknown>;
    };
    return contents.getLastWebPreferences();
  });

describe('renderer lockdown', () => {
  let launched: LaunchedApp;
  beforeEach(async () => {
    launched = await launchApp({ asPackaged: true });
    await ready(launched.page);
  });
  afterEach(async () => {
    await launched.close();
  });

  it('gives the page no Node', async () => {
    const { page, app } = launched;
    const globals = await page.evaluate(() => {
      const scope = globalThis as Record<string, unknown>;
      return { require: typeof scope['require'], process: typeof scope['process'] };
    });
    expect(globals).toEqual({ require: 'undefined', process: 'undefined' });
    // Any one of these preferences alone still keeps those out, so each is checked for itself.
    expect(await webPreferences(app)).toMatchObject({
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    });
  });

  it('refuses the page MIDI access, with system exclusive and without', async () => {
    const midi = await launched.page.evaluate(async () => {
      const request = (sysex: boolean): Promise<string> =>
        navigator.requestMIDIAccess({ sysex }).then(
          () => 'granted',
          (error: DOMException) => error.name,
        );
      return {
        permission: (await navigator.permissions.query({ name: 'midi' })).state,
        plain: await request(false),
        sysex: await request(true),
      };
    });
    expect(midi).toEqual({
      permission: 'denied',
      plain: 'NotAllowedError',
      sysex: 'NotAllowedError',
    });
  });

  it('opens no window for the page', async () => {
    const { page, app } = launched;
    expect(await page.evaluate((url) => window.open(url) === null, FOREIGN_URL)).toBe(true);
    expect(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1);
  });

  it('keeps the page where it is when it navigates to another origin', async () => {
    const { page, app } = launched;
    // Settled once main has seen the attempt start and then stop, whether it was refused or failed.
    await app.evaluate(({ BrowserWindow }, url) => {
      const contents = BrowserWindow.getAllWindows()[0]?.webContents;
      const seen = globalThis as { attempted?: boolean; settled?: boolean };
      contents?.on('did-start-navigation', (details) => {
        if (details.url === url) seen.attempted = true;
      });
      contents?.on('did-stop-loading', () => {
        if (seen.attempted === true) seen.settled = true;
      });
    }, FOREIGN_URL);
    const home = page.url();

    // The mark belongs to this document: whatever replaced it, an error page included, lacks it.
    await page.evaluate((url) => {
      (globalThis as { marked?: boolean }).marked = true;
      window.location.assign(url);
    }, FOREIGN_URL);
    await expect
      .poll(() => app.evaluate(() => (globalThis as { settled?: boolean }).settled === true), {
        timeout: 15_000,
      })
      .toBe(true);

    expect(
      await page.evaluate(() => ({
        href: window.location.href,
        marked: (globalThis as { marked?: boolean }).marked === true,
      })),
    ).toEqual({ href: home, marked: true });
  });
});

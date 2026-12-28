import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { readThemeColors, themeById, windowColors } from '@live-sid/design-system/theming';
import type { ElectronApplication, Locator, Page } from 'playwright';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { TOP_BAR_HEIGHT_PX } from '../src/theme.js';
import { sid } from './fixtures/sid.js';
import { launchApp, type LaunchedApp } from './launch.js';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';
const VIEW_LABELS = ['Session', 'Arrangement', 'DJ'] as const;

/** The shell is rendered once storage has answered, so every key press after this is kept. */
async function ready(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'View' }).waitFor();
}

async function currentView(page: Page): Promise<string | undefined> {
  for (const label of VIEW_LABELS) {
    const checked = await page.getByRole('radio', { name: label }).getAttribute('aria-checked');
    if (checked === 'true') return label;
  }
  return undefined;
}

const panel = (page: Page, name: string): Locator =>
  page.getByRole('region', { name, exact: true });
const isOpen = (region: Locator): Promise<boolean> =>
  region.evaluate((element) => element.hasAttribute('data-open'));
const sizeOf = async (region: Locator, axis: 'width' | 'height'): Promise<number> =>
  Math.round((await region.boundingBox())?.[axis] ?? 0);

const zoomFactor = (app: ElectronApplication): Promise<number> =>
  app.evaluate(
    ({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.webContents.getZoomFactor() ?? 0,
  );

const near = (value: number | undefined, expected: number): boolean =>
  Math.abs((value ?? Number.NaN) - expected) <= 2;

const backgroundColor = (app: ElectronApplication): Promise<string> =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getBackgroundColor() ?? '');

/** The `--background` token the page computes, which every component draws from. */
const pageBackground = (page: Page): Promise<string> =>
  page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--background').trim(),
  );

/** Records every `setTitleBarOverlay` call on the window, so a test can read the last one. */
const recordOverlay = (app: ElectronApplication): Promise<void> =>
  app.evaluate(({ BrowserWindow }) => {
    const window = BrowserWindow.getAllWindows()[0];
    if (window === undefined) return;
    const calls: unknown[] = [];
    const original = window.setTitleBarOverlay.bind(window);
    window.setTitleBarOverlay = (options) => {
      calls.push(options);
      original(options);
    };
    (globalThis as { overlayCalls?: unknown[] }).overlayCalls = calls;
  });

const lastOverlay = (app: ElectronApplication): Promise<{ color: string; height: number } | null> =>
  app.evaluate(() => {
    const calls = (globalThis as { overlayCalls?: { color: string; height: number }[] })
      .overlayCalls;
    return calls?.at(-1) ?? null;
  });

/** The live-sid utility processes: their pids, by name, from Electron's own process list. */
const utilityPids = (app: ElectronApplication): Promise<Record<string, number>> =>
  app.evaluate(({ app: electronApp }) => {
    const pids: Record<string, number> = {};
    for (const metric of electronApp.getAppMetrics()) {
      const name = metric.name ?? '';
      if (metric.type === 'Utility' && name.startsWith('live-sid-')) pids[name] = metric.pid;
    }
    return pids;
  });

const contentBounds = (app: ElectronApplication) =>
  app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.getContentBounds());

/** Drags a resize grip by a distance along its axis, in steps so the page sees the motion. */
async function dragGrip(page: Page, name: string, dx: number, dy: number): Promise<void> {
  const box = await page
    .getByRole('separator', { name: `Resize ${name}`, exact: true })
    .boundingBox();
  if (box === null) throw new Error(`no grip for ${name}`);
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.mouse.up();
}

/**
 * Adds a folder holding one tune through the Browser's empty state. The native picker is a modal a
 * test cannot drive, so main's `dialog.showOpenDialog` is stubbed to answer with the folder.
 */
async function addFolder(launched: LaunchedApp, folder: string): Promise<void> {
  await launched.app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [path] });
  }, folder);
  await launched.page.getByRole('button', { name: 'Add a folder', exact: true }).click();
  await panel(launched.page, 'Browse').waitFor();
}

describe('shell', () => {
  let launched: LaunchedApp;
  let music: string;
  beforeEach(async () => {
    music = mkdtempSync(join(tmpdir(), 'live-sid-e2e-music-'));
    writeFileSync(join(music, 'one.sid'), sid('One'));
    launched = await launchApp();
    await ready(launched.page);
  });
  afterEach(async () => {
    await launched.close();
    rmSync(music, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('opens on Session and steps through the views with Tab and Shift+Tab', async () => {
    const { page } = launched;
    expect(await currentView(page)).toBe('Session');
    await page.keyboard.press('Tab');
    expect(await currentView(page)).toBe('Arrangement');
    await page.keyboard.press('Tab');
    expect(await currentView(page)).toBe('DJ');
    await page.keyboard.press('Tab');
    expect(await currentView(page)).toBe('Session');
    await page.keyboard.press('Shift+Tab');
    expect(await currentView(page)).toBe('DJ');
  });

  it('leaves Tab to focus while a text field has focus or settings is open', async () => {
    const { page } = launched;
    await page.evaluate(() => {
      const field = document.createElement('input');
      field.setAttribute('aria-label', 'Probe');
      document.body.append(field);
      field.focus();
    });
    await page.keyboard.press('Tab');
    expect(await currentView(page)).toBe('Session');
    await page.evaluate(() => document.querySelector('input[aria-label="Probe"]')?.remove());

    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByRole('dialog', { name: 'Settings' }).waitFor();
    await page.keyboard.press('Tab');
    expect(await currentView(page)).toBe('Session');
  });

  it('folds and opens the Browser and the Track Strip, and a folded bar opens its panel', async () => {
    const { page } = launched;
    const browser = panel(page, 'Browser');
    const strip = panel(page, 'Track Strip');
    expect(await isOpen(browser)).toBe(true);
    expect(await isOpen(strip)).toBe(false);

    await page.keyboard.press(`${MOD}+Alt+KeyB`);
    await expect.poll(() => isOpen(browser)).toBe(false);
    await page.keyboard.press(`${MOD}+Alt+KeyB`);
    await expect.poll(() => isOpen(browser)).toBe(true);

    await page.getByRole('button', { name: 'Open Track Strip' }).click();
    await expect.poll(() => isOpen(strip)).toBe(true);
    await page.keyboard.press(`${MOD}+Alt+KeyL`);
    await expect.poll(() => isOpen(strip)).toBe(false);
  });

  it('shows the empty state with no folders, then adds one through the picker and folds, resizes and reopens Browse', async () => {
    const { page } = launched;
    await page.getByText('No folders yet').waitFor();
    expect(await panel(page, 'Browse').count()).toBe(0);

    await addFolder(launched, music);
    const browse = panel(page, 'Browse');
    expect(await isOpen(browse)).toBe(true);
    expect(await page.getByText('No folders yet').count()).toBe(0);

    const start = await sizeOf(browse, 'width');
    await dragGrip(page, 'Browse', 40, 0);
    await expect.poll(() => sizeOf(browse, 'width')).toBe(start + 40);

    await page.getByRole('button', { name: 'Fold Browse', exact: true }).click();
    await expect.poll(() => isOpen(browse)).toBe(false);
    await page.getByRole('button', { name: 'Open Browse', exact: true }).click();
    await expect.poll(() => isOpen(browse)).toBe(true);
    expect(await sizeOf(browse, 'width')).toBe(start + 40);
  });

  it('resizes a panel by dragging its grip, within the limits', async () => {
    const { page } = launched;
    const browser = panel(page, 'Browser');
    const start = await sizeOf(browser, 'height');
    expect(start).toBe(320);
    await dragGrip(page, 'Browser', 0, -60);
    await expect.poll(() => sizeOf(browser, 'height')).toBe(start + 60);
    await dragGrip(page, 'Browser', 0, -2000);
    await expect.poll(() => sizeOf(browser, 'height')).toBe(720);
    await dragGrip(page, 'Browser', 0, 2000);
    await expect.poll(() => sizeOf(browser, 'height')).toBe(160);
  });

  it('brings back the view, every panel and every size after a restart', async () => {
    const { page } = launched;
    await addFolder(launched, music);
    await page.getByRole('radio', { name: 'Arrangement' }).click();
    await page.getByRole('button', { name: 'Open Track Strip' }).click();
    await expect.poll(() => isOpen(panel(page, 'Track Strip'))).toBe(true);

    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByRole('button', { name: 'Developer' }).click();
    await page.getByRole('switch', { name: 'Dev Mode' }).click();
    await page.getByRole('button', { name: 'Close' }).click();
    await expect.poll(() => isOpen(panel(page, 'Developer'))).toBe(true);

    await page.getByRole('radio', { name: 'Session' }).click();
    await dragGrip(page, 'Browser', 0, -40);
    await dragGrip(page, 'Developer', -30, 0);
    await dragGrip(page, 'Browse', 40, 0);
    const browserHeight = 320 + 40;
    await expect.poll(() => sizeOf(panel(page, 'Browser'), 'height')).toBe(browserHeight);
    await expect.poll(() => sizeOf(panel(page, 'Browse'), 'width')).toBe(268 + 40);
    await page.getByRole('button', { name: 'Fold Browse', exact: true }).click();
    await expect.poll(() => isOpen(panel(page, 'Browse'))).toBe(false);
    const developer = await sizeOf(panel(page, 'Developer'), 'width');
    expect(developer).toBeGreaterThan(264);

    await page.getByRole('radio', { name: 'Arrangement' }).click();
    await expect.poll(() => isOpen(panel(page, 'Browser'))).toBe(false);
    await page.getByRole('radio', { name: 'DJ' }).click();
    await page.getByRole('radio', { name: 'Arrangement' }).click();

    await launched.restart();
    const after = launched.page;
    await ready(after);
    expect(await currentView(after)).toBe('Arrangement');
    expect(await isOpen(panel(after, 'Track Strip'))).toBe(true);
    expect(await isOpen(panel(after, 'Browser'))).toBe(false);
    expect(await isOpen(panel(after, 'Developer'))).toBe(true);
    expect(await sizeOf(panel(after, 'Developer'), 'width')).toBe(developer);
    await after.getByRole('radio', { name: 'Session' }).click();
    expect(await sizeOf(panel(after, 'Browser'), 'height')).toBe(browserHeight);
    const browse = panel(after, 'Browse');
    await browse.waitFor();
    expect(await isOpen(browse)).toBe(false);
    await after.getByRole('button', { name: 'Open Browse', exact: true }).click();
    await expect.poll(() => sizeOf(browse, 'width')).toBe(268 + 40);
  });

  it('opens settings with the shortcut and closes them with Escape', async () => {
    const { page } = launched;
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await page.keyboard.press(`${MOD}+Comma`);
    await dialog.waitFor();
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  });

  it('closes only the picker when Escape reaches an open theme Select', async () => {
    const { page } = launched;
    const dialog = page.getByRole('dialog', { name: 'Settings' });
    await page.keyboard.press(`${MOD}+Comma`);
    await dialog.waitFor();
    await page.getByRole('button', { name: 'Look & Feel' }).click();
    const theme = page.getByRole('combobox', { name: 'Theme' });
    await theme.click();
    await expect.poll(() => theme.evaluate((select) => select.matches(':open'))).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => theme.evaluate((select) => select.matches(':open'))).toBe(false);
    expect(await dialog.isVisible()).toBe(true);
    await page.keyboard.press('Escape');
    await dialog.waitFor({ state: 'hidden' });
  });

  it('shows the Developer panel once Developer mode is on', async () => {
    const { page } = launched;
    expect(await panel(page, 'Developer').count()).toBe(0);
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByRole('button', { name: 'Developer' }).click();
    await page.getByRole('switch', { name: 'Dev Mode' }).click();
    await page.keyboard.press('Escape');
    await panel(page, 'Developer').waitFor();
  });

  it('restores the window bounds after a restart', async () => {
    const target = { x: 120, y: 90, width: 1010, height: 720 };
    await launched.app.evaluate(({ BrowserWindow }, bounds) => {
      BrowserWindow.getAllWindows()[0]?.setContentBounds(bounds);
    }, target);
    await expect
      .poll(async () => near((await contentBounds(launched.app))?.width, target.width))
      .toBe(true);
    await launched.restart();
    await ready(launched.page);
    const bounds = await contentBounds(launched.app);
    expect(near(bounds?.width, target.width)).toBe(true);
    expect(near(bounds?.height, target.height)).toBe(true);
    expect(near(bounds?.x, target.x)).toBe(true);
    expect(near(bounds?.y, target.y)).toBe(true);
  });

  it('saves when the window itself is closed, as the close button does', async () => {
    const { page, app } = launched;
    const target = { x: 140, y: 100, width: 1020, height: 710 };
    await app.evaluate(({ BrowserWindow }, bounds) => {
      BrowserWindow.getAllWindows()[0]?.setContentBounds(bounds);
    }, target);
    await expect.poll(async () => near((await contentBounds(app))?.width, target.width)).toBe(true);
    await page.keyboard.press(`${MOD}+Alt+KeyB`);
    await expect.poll(() => isOpen(panel(page, 'Browser'))).toBe(false);
    await page.getByRole('radio', { name: 'DJ' }).click();

    const closed = app.waitForEvent('close');
    await app
      .evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close())
      .catch(() => undefined);
    await closed;

    await launched.restart();
    const after = launched.page;
    await ready(after);
    expect(await currentView(after)).toBe('DJ');
    await after.getByRole('radio', { name: 'Session' }).click();
    expect(await isOpen(panel(after, 'Browser'))).toBe(false);
    const bounds = await contentBounds(launched.app);
    expect(near(bounds?.width, target.width)).toBe(true);
    expect(near(bounds?.height, target.height)).toBe(true);
  });

  it('steps the zoom with Ctrl+= and Ctrl+-, resets it with Ctrl+0, and keeps it across a restart', async () => {
    const { page, app } = launched;
    expect(await zoomFactor(app)).toBeCloseTo(1, 5);
    await page.keyboard.press(`${MOD}+Equal`);
    await expect.poll(() => zoomFactor(app)).toBeCloseTo(1.1, 5);
    await page.keyboard.press(`${MOD}+Minus`);
    await page.keyboard.press(`${MOD}+Minus`);
    await expect.poll(() => zoomFactor(app)).toBeCloseTo(0.9, 5);
    await page.keyboard.press(`${MOD}+Digit0`);
    await expect.poll(() => zoomFactor(app)).toBeCloseTo(1, 5);

    await page.keyboard.press(`${MOD}+Equal`);
    await page.keyboard.press(`${MOD}+Equal`);
    await expect.poll(() => zoomFactor(app)).toBeCloseTo(1.25, 5);
    await launched.restart();
    await ready(launched.page);
    await expect.poll(() => zoomFactor(launched.app)).toBeCloseTo(1.25, 5);
  });

  it('paints the window and the overlay to follow the theme and the zoom level', async () => {
    const { page, app } = launched;
    const dark = themeById('dark');
    const light = themeById('light');
    expect((await backgroundColor(app)).toLowerCase()).toBe(windowColors(dark).background);
    const darkToken = await pageBackground(page);
    expect(darkToken).toBe(readThemeColors(dark).background);

    if (process.platform !== 'darwin') await recordOverlay(app);
    await page.keyboard.press(`${MOD}+Equal`);
    await page.keyboard.press(`${MOD}+Comma`);
    await page.getByRole('button', { name: 'Look & Feel' }).click();
    await page.getByRole('combobox', { name: 'Theme' }).selectOption(light.id);
    await expect
      .poll(async () => (await backgroundColor(app)).toLowerCase())
      .toBe(windowColors(light).background);
    await expect.poll(() => pageBackground(page)).toBe(readThemeColors(light).background);
    expect(await pageBackground(page)).not.toBe(darkToken);

    if (process.platform === 'darwin') return;
    await expect
      .poll(async () => (await lastOverlay(app))?.color.toLowerCase())
      .toBe(windowColors(light).overlay);
    expect((await lastOverlay(app))?.height).toBe(Math.round((TOP_BAR_HEIGHT_PX * 110) / 100));
  });

  it('still hands the page new channels after a refused navigation', async () => {
    const { page, app } = launched;
    // Playwright goes on waiting for a navigation that was refused, so a locator would hang from
    // here on: the page is only read with `evaluate`.
    await page.evaluate(() => {
      const ports: string[] = [];
      (globalThis as { ports?: string[] }).ports = ports;
      window.addEventListener('message', (event) => {
        const name = (event.data as { liveSidPort?: string } | null)?.liveSidPort;
        if (name !== undefined) ports.push(name);
      });
    });
    const received = (): Promise<string[]> =>
      page.evaluate(() => [...((globalThis as { ports?: string[] }).ports ?? [])].sort());

    // `.invalid` never resolves. A refused navigation is a load that starts and never finishes.
    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.webContents.once('did-stop-loading', () => {
        (globalThis as { stopped?: boolean }).stopped = true;
      });
    });
    await page.evaluate(() => window.location.assign('https://live-sid.invalid/'));
    await expect
      .poll(() => app.evaluate(() => (globalThis as { stopped?: boolean }).stopped === true))
      .toBe(true);

    await app.evaluate(
      (_electron, pids) => {
        for (const pid of pids) process.kill(pid);
      },
      Object.values(await utilityPids(app)),
    );
    await expect
      .poll(received, { timeout: 30_000, interval: 500 })
      .toEqual(['playback', 'storage']);
  });

  it('keeps the page and the saved layout through a re-fork of every utility process', async () => {
    const { page, app } = launched;
    const before = await utilityPids(app);
    expect(Object.keys(before).sort()).toEqual(['live-sid-playback', 'live-sid-storage']);
    const origin = await page.evaluate(() => performance.timeOrigin);

    await app.evaluate((_electron, pids) => {
      for (const pid of pids) process.kill(pid);
    }, Object.values(before));
    await expect
      .poll(
        async () => {
          const now = await utilityPids(app);
          return Object.keys(before).every(
            (name) => now[name] !== undefined && now[name] !== before[name],
          );
        },
        { timeout: 30_000, interval: 500 },
      )
      .toBe(true);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(origin);

    await page.keyboard.press(`${MOD}+Alt+KeyB`);
    await expect.poll(() => isOpen(panel(page, 'Browser'))).toBe(false);
    await page.getByRole('radio', { name: 'DJ' }).click();
    await launched.restart();
    await ready(launched.page);
    expect(await currentView(launched.page)).toBe('DJ');
    await launched.page.getByRole('radio', { name: 'Session' }).click();
    expect(await isOpen(panel(launched.page, 'Browser'))).toBe(false);
  });
});

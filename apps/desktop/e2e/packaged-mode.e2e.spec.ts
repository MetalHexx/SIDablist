import type { Page } from 'playwright';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { launchApp, type LaunchedApp } from './launch.js';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

async function ready(page: Page): Promise<void> {
  await page.getByRole('radiogroup', { name: 'View' }).waitFor();
}

/** Changes on every load of the document, so an unchanged value means the page did not reload. */
const startMarker = (page: Page): Promise<number> => page.evaluate(() => performance.timeOrigin);

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

describe('packaged mode', () => {
  let launched: LaunchedApp;
  beforeEach(async () => {
    launched = await launchApp({ asPackaged: true });
    await ready(launched.page);
  });
  afterEach(async () => {
    await launched.close();
  });

  it('does not reload on Ctrl+R or F5', async () => {
    const { page } = launched;
    const before = await startMarker(page);
    await page.keyboard.press(`${MOD}+KeyR`);
    await page.keyboard.press('F5');
    await pause(1000);
    expect(await startMarker(page)).toBe(before);
  });

  it('opens no DevTools on Ctrl+Shift+I', async () => {
    const { page, app } = launched;
    await page.keyboard.press(`${MOD}+Shift+KeyI`);
    await page.keyboard.press('F12');
    await pause(1000);
    const opened = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]?.webContents.isDevToolsOpened(),
    );
    expect(opened).toBe(false);
  });

  it('leaves the zoom alone on Ctrl+wheel', async () => {
    const { page, app } = launched;
    const zoom = (): Promise<number | undefined> =>
      app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows()[0]?.webContents.getZoomFactor(),
      );
    const before = await zoom();
    await page.mouse.move(300, 300);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -400);
    await page.mouse.wheel(0, 400);
    await page.keyboard.up('Control');
    await pause(500);
    expect(await zoom()).toBe(before);
  });

  it('prevents the context menu', async () => {
    const prevented = await launched.page.evaluate(() => {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
      document.body.dispatchEvent(event);
      return event.defaultPrevented;
    });
    expect(prevented).toBe(true);
  });

  it('reports no content security policy violation while the page loads', async () => {
    const { page } = launched;
    const messages: string[] = [];
    page.on('console', (message) => messages.push(message.text()));
    await page.reload();
    await ready(page);
    await pause(500);
    expect(messages.filter((text) => /content security policy|refused to/i.test(text))).toEqual([]);
  });
});

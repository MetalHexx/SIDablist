import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from 'playwright';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { launchApp, type LaunchedApp } from './launch.js';

interface SourceView {
  readonly id: string;
  readonly status: string;
  readonly read: number;
  readonly total: number;
  readonly tunes: number;
}
interface DevHook {
  snapshot(): { readonly sources: readonly SourceView[] };
  addFolder(path: string): Promise<void>;
  removeSource(id: string): Promise<void>;
}

/** A PSID v2 header and a three-byte program, titled `title`. Distinct titles make distinct tunes. */
function sid(title: string): Uint8Array {
  const bytes = new Uint8Array(124 + 5);
  const view = new DataView(bytes.buffer);
  bytes.set(new TextEncoder().encode('PSID'), 0);
  view.setUint16(4, 2);
  view.setUint16(6, 124);
  view.setUint16(10, 0x1000);
  view.setUint16(12, 0x1003);
  view.setUint16(14, 1);
  view.setUint16(16, 1);
  bytes.set(new TextEncoder().encode(title), 22);
  bytes.set([0x00, 0x10, 0x60, 0x60, 0x60], 124);
  return bytes;
}

const sources = (page: Page): Promise<readonly SourceView[]> =>
  page.evaluate(
    () => (globalThis as unknown as { __liveSidDev: DevHook }).__liveSidDev.snapshot().sources,
  );

describe('the collection over the real process boundary', () => {
  let launched: LaunchedApp;
  let folder: string;
  beforeEach(async () => {
    folder = mkdtempSync(join(tmpdir(), 'live-sid-e2e-music-'));
    mkdirSync(join(folder, 'deeper'));
    writeFileSync(join(folder, 'one.sid'), sid('One'));
    writeFileSync(join(folder, 'deeper', 'two.sid'), sid('Two'));
    launched = await launchApp();
  });
  afterEach(async () => {
    await launched.close();
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('reads an added folder, then drops it when the source is removed', async () => {
    const { page } = launched;
    await page.waitForFunction(() => (globalThis as { __liveSidDev?: unknown }).__liveSidDev);

    await page.evaluate(
      (path) => (globalThis as unknown as { __liveSidDev: DevHook }).__liveSidDev.addFolder(path),
      folder,
    );
    await expect
      .poll(async () => (await sources(page))[0], { timeout: 15_000 })
      .toMatchObject({ status: 'watching', read: 2, total: 2 });

    const [added] = await sources(page);
    await page.evaluate(
      (id) => (globalThis as unknown as { __liveSidDev: DevHook }).__liveSidDev.removeSource(id),
      added!.id,
    );
    await expect.poll(() => sources(page), { timeout: 15_000 }).toEqual([]);
  });
});

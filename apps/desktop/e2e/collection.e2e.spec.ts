import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sid } from './fixtures/sid.js';
import { launchApp, type LaunchedApp } from './launch.js';
import {
  PATIENT,
  addFolder,
  searchBox,
  sources,
  tableRows,
  treeNode,
  type DevHook,
} from './library.js';

const removeSource = (launched: LaunchedApp, id: string): Promise<void> =>
  launched.page.evaluate(
    (source) =>
      (globalThis as unknown as { __liveSidDev: DevHook }).__liveSidDev.removeSource(source),
    id,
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
    await addFolder(page, folder);
    await expect
      .poll(async () => (await sources(page))[0], PATIENT)
      .toMatchObject({ status: 'watching', read: 2, total: 2 });

    const [added] = await sources(page);
    await removeSource(launched, added!.id);
    await expect.poll(() => sources(page), PATIENT).toEqual([]);
  });
});

/** More than 50 files, and more than a 25th of what stays: storage removes such a folder at once. */
const CRATE_FILES = 60;

describe('removing a large folder that sits beside another', () => {
  let launched: LaunchedApp;
  let music: string;
  /** What main printed, the utility processes' output among it. */
  let printed: string[];

  beforeEach(async () => {
    music = mkdtempSync(join(tmpdir(), 'live-sid-e2e-music-'));
    const crate = join(music, 'Crate');
    const keepers = join(music, 'Keepers');
    mkdirSync(crate);
    mkdirSync(keepers);
    const shared = sid('Rig Shared', { author: 'Both Folders' });
    writeFileSync(join(crate, 'shared.sid'), shared);
    writeFileSync(join(keepers, 'shared.sid'), shared);
    for (let number = 1; number < CRATE_FILES; number++) {
      writeFileSync(
        join(crate, `${number}.sid`),
        sid(`Rig ${String(number).padStart(2, '0')}`, { author: 'Crate Digger' }),
      );
    }
    writeFileSync(join(keepers, 'a.sid'), sid('Solo A', { author: 'Keeper' }));
    writeFileSync(join(keepers, 'b.sid'), sid('Solo B', { author: 'Keeper' }));

    launched = await launchApp();
    printed = [];
    launched.app.on('console', (message) => printed.push(message.text()));
    await addFolder(launched.page, crate);
    await addFolder(launched.page, keepers);
  });
  afterEach(async () => {
    await launched.close();
    rmSync(music, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('takes its tunes from the table, the tree and a search, and keeps the shared one', async () => {
    const { page } = launched;
    await treeNode(page, 'Crate, 60').waitFor();
    await treeNode(page, 'Keepers, 3').waitFor();
    await treeNode(page, 'All, 62').waitFor();
    await treeNode(page, 'Composers, 62').press('ArrowRight');
    await treeNode(page, 'Crate Digger, 59').waitFor();
    await searchBox(page).fill('rig');
    await treeNode(page, 'All, 60').waitFor();

    const crate = (await sources(page)).find((source) => source.name === 'Crate');
    await removeSource(launched, crate!.id);

    await treeNode(page, 'All, 1').waitFor();
    await expect.poll(() => tableRows(page), PATIENT).toEqual(['Rig Shared | Both Folders | ']);
    await treeNode(page, 'Keepers, 1').waitFor();
    await expect.poll(() => page.getByRole('treeitem', { name: /^Crate/ }).count()).toBe(0);

    await searchBox(page).fill('');
    await expect
      .poll(() => tableRows(page), PATIENT)
      .toEqual(['Rig Shared | Both Folders | ', 'Solo A | Keeper | ', 'Solo B | Keeper | ']);
    await treeNode(page, 'All, 3').waitFor();
    await treeNode(page, 'Composers, 3').waitFor();
    await treeNode(page, 'Keepers, 3').waitFor();

    // A removal the thread could not do is finished a few rows at a time, and looks the same.
    expect(printed.filter((line) => line.includes('at once failed'))).toEqual([]);
  });
});

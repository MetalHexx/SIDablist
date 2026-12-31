import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Locator, Page } from 'playwright';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sid } from './fixtures/sid.js';
import { launchApp, type LaunchedApp } from './launch.js';
import {
  PATIENT,
  addFolder,
  searchBox,
  tableRows,
  treeNode,
  tuneTable,
  type DevHook,
} from './library.js';

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control';

/**
 * Title, composer and release. "delta" is the whole title of two tunes, a composer's name and one
 * word of another title, so best match is an order no column gives.
 */
const TUNES: readonly (readonly [title: string, author: string, released: string])[] = [
  ['Delta', 'Rob Hubbard', '1987 Thalamus'],
  ['Delta', 'Ben Daglish', '1985 Gremlin'],
  ['Zig Zag', 'Delta', '1990 Vision'],
  ['Arcade Nights', 'Delta', '1992 Vision'],
  ['Mekon Delta', 'Jeroen Tel', '1988 Maniacs'],
  ['Commando', 'Rob Hubbard', '1985 Elite'],
  ['Monty on the Run', 'Rob Hubbard', '1985 Gremlin'],
  ['Sanxion', 'Rob Hubbard', '1986 Thalamus'],
  ['Last Ninja', 'Ben Daglish', '1987 System 3'],
  ['Trap', 'Ben Daglish', '1986 Alligata'],
  ['Cybernoid', 'Jeroen Tel', '1988 Hewson'],
  ['Wizball', 'Martin Galway', '1987 Ocean'],
  ['Parallax', 'Martin Galway', '1986 Ocean'],
];

const BEST_MATCH = [
  'Delta | Ben Daglish | 1985',
  'Delta | Rob Hubbard | 1987',
  'Arcade Nights | Delta | 1992',
  'Zig Zag | Delta | 1990',
  'Mekon Delta | Jeroen Tel | 1988',
];
const PARTIAL = 'No tune has every word. Showing tunes with some of them.';

const header = (page: Page, name: string): Locator =>
  tuneTable(page).getByRole('columnheader', { name, exact: true });

/** The columns the table says it is sorted by; none in best-match order. */
const sortedBy = (page: Page): Promise<string[]> =>
  tuneTable(page).evaluate((grid) =>
    [...grid.querySelectorAll('[role="columnheader"][aria-sort]')].map(
      (heading) => `${heading.textContent?.trim()} ${heading.getAttribute('aria-sort')}`,
    ),
  );

const isFocused = (locator: Locator): Promise<boolean> =>
  locator.evaluate((element) => element === document.activeElement);

const isOpen = (page: Page, panel: string): Promise<boolean> =>
  page
    .getByRole('region', { name: panel, exact: true })
    .evaluate((element) => element.hasAttribute('data-open'));

const searchFocus = (page: Page): Promise<number> =>
  page.evaluate(
    () => (globalThis as unknown as { __liveSidDev: DevHook }).__liveSidDev.snapshot().searchFocus,
  );

describe('searching the library', () => {
  let launched: LaunchedApp;
  let music: string;

  beforeEach(async () => {
    music = mkdtempSync(join(tmpdir(), 'live-sid-e2e-music-'));
    TUNES.forEach(([title, author, released], index) => {
      writeFileSync(join(music, `track-${index}.sid`), sid(title, { author, released }));
    });
    launched = await launchApp();
    const { page } = launched;
    await addFolder(page, music);
    // A tune can be found a moment after it is listed. Every file name holds "track", so a search
    // for it finds them all once they all can be.
    await searchBox(page).fill('track');
    // Once the search is on screen, All counts its matches and no longer every tune.
    await page
      .getByRole('status')
      .filter({ hasText: /tunes? match/ })
      .waitFor();
    await treeNode(page, `All, ${TUNES.length}`).waitFor();
    await searchBox(page).fill('');
    await expect.poll(() => sortedBy(page), PATIENT).toEqual(['Title ascending']);
  });

  afterEach(async () => {
    await launched.close();
    rmSync(music, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  });

  it('answers as it is typed, narrows, sorts, and goes back to where browsing was', async () => {
    const { page } = launched;
    await treeNode(page, 'Composers, 13').press('Enter');
    await treeNode(page, 'Martin Galway, 2').waitFor();
    await treeNode(page, 'Years, 13').press('Enter');
    await treeNode(page, '1987, 3').click();
    await header(page, 'Composer').getByRole('button').click();
    const browsed = [
      'Last Ninja | Ben Daglish | 1987',
      'Wizball | Martin Galway | 1987',
      'Delta | Rob Hubbard | 1987',
    ];
    await expect.poll(() => tableRows(page), PATIENT).toEqual(browsed);

    await searchBox(page).pressSequentially('delta');
    await expect.poll(() => tableRows(page), PATIENT).toEqual(BEST_MATCH);
    expect(await sortedBy(page)).toEqual([]);
    await treeNode(page, 'All, 5').waitFor();
    await treeNode(page, 'Composers, 5').waitFor();
    await treeNode(page, 'Ben Daglish, 1').waitFor();
    await treeNode(page, 'Rob Hubbard, 1').waitFor();
    await expect.poll(() => page.getByRole('treeitem', { name: /^Martin Galway/ }).count()).toBe(0);

    await treeNode(page, 'Delta, 2').click();
    await expect.poll(() => tableRows(page), PATIENT).toEqual(BEST_MATCH.slice(2, 4));

    await treeNode(page, 'All, 5').click();
    await expect.poll(() => tableRows(page), PATIENT).toEqual(BEST_MATCH);

    await header(page, 'Year').getByRole('button').click();
    await expect
      .poll(() => tableRows(page), PATIENT)
      .toEqual([
        'Delta | Ben Daglish | 1985',
        'Delta | Rob Hubbard | 1987',
        'Mekon Delta | Jeroen Tel | 1988',
        'Zig Zag | Delta | 1990',
        'Arcade Nights | Delta | 1992',
      ]);
    expect(await sortedBy(page)).toEqual(['Year ascending']);

    await page.getByRole('button', { name: 'Clear search', exact: true }).click();
    await expect.poll(() => tableRows(page), PATIENT).toEqual(browsed);
    expect(await sortedBy(page)).toEqual(['Composer ascending']);
    expect(await treeNode(page, '1987, 3').getAttribute('aria-selected')).toBe('true');
    await treeNode(page, 'All, 13').waitFor();
    await treeNode(page, 'Martin Galway, 2').waitFor();
  });

  it('says when tunes have only some of the words, and when nothing matches', async () => {
    const { page } = launched;
    const notice = page.getByRole('status').filter({ hasText: PARTIAL });

    await searchBox(page).fill('delta xylophone');
    await notice.waitFor();
    await expect
      .poll(async () => (await tableRows(page)).sort(), PATIENT)
      .toEqual([...BEST_MATCH].sort());

    await searchBox(page).fill('xylophone');
    await page.getByText('Nothing matches “xylophone”', { exact: true }).waitFor();
    await notice.waitFor({ state: 'hidden' });
    await expect.poll(() => tuneTable(page).count()).toBe(0);
  });

  it('is driven from the keyboard: Ctrl+F, type, Down, and Esc clears', async () => {
    const { page } = launched;
    await page.keyboard.press(`${MOD}+Alt+KeyB`);
    await expect.poll(() => isOpen(page, 'Library')).toBe(false);

    await page.keyboard.press(`${MOD}+KeyF`);
    await expect.poll(() => isOpen(page, 'Library')).toBe(true);
    await expect.poll(() => isFocused(searchBox(page))).toBe(true);

    // Down straight after the last letter: it waits for the search it is moving into.
    await page.keyboard.type('delta');
    await page.keyboard.press('ArrowDown');
    const first = tuneTable(page).locator('[role="row"][data-index="0"]');
    await expect.poll(() => isFocused(first), PATIENT).toBe(true);
    expect(await first.getAttribute('aria-selected')).toBe('true');
    expect((await tableRows(page))[0]).toBe(BEST_MATCH[0]);

    await page.keyboard.press(`${MOD}+KeyF`);
    await expect.poll(() => isFocused(searchBox(page))).toBe(true);
    await page.keyboard.press('Escape');
    await expect.poll(() => searchBox(page).inputValue()).toBe('');
    await expect
      .poll(async () => (await tableRows(page))[0], PATIENT)
      .toBe('Arcade Nights | Delta | 1992');
    await treeNode(page, 'All, 13').waitFor();
  });

  it('moves between the tree and the table with Right and Left, and opens with Enter', async () => {
    const { page } = launched;
    const composers = treeNode(page, 'Composers, 13');
    await composers.press('Enter');
    await treeNode(page, 'Martin Galway, 2').waitFor();
    await composers.press('Enter');
    await expect.poll(() => composers.getAttribute('aria-expanded')).toBe('false');

    const first = tuneTable(page).locator('[role="row"][data-index="0"]');
    await composers.press('ArrowRight');
    await expect.poll(() => isFocused(first), PATIENT).toBe(true);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(() => isFocused(composers)).toBe(true);
  });

  it('leaves Ctrl+F alone while settings are open', async () => {
    const { page } = launched;
    await page.keyboard.press(`${MOD}+Alt+KeyB`);
    await expect.poll(() => isOpen(page, 'Library')).toBe(false);
    await page.keyboard.press(`${MOD}+Comma`);
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.waitFor();
    const asked = await searchFocus(page);

    await page.keyboard.press(`${MOD}+KeyF`);
    await page.keyboard.press('Escape');
    await settings.waitFor({ state: 'hidden' });
    expect(await searchFocus(page)).toBe(asked);
    expect(await isOpen(page, 'Library')).toBe(false);
  });
});

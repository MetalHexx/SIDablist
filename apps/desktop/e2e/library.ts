import type { Locator, Page } from 'playwright';

export interface SourceView {
  readonly id: string;
  readonly name: string;
  readonly status: string;
  readonly read: number;
  readonly total: number;
  readonly tunes: number;
}

/** The part of the page's development hook the end-to-end specs drive. */
export interface DevHook {
  snapshot(): { readonly sources: readonly SourceView[]; readonly searchFocus: number };
  addFolder(path: string): Promise<void>;
  removeSource(id: string): Promise<void>;
}

/** For `expect.poll`, whose own second is short of a search, a removal or a folder being read. */
export const PATIENT = { timeout: 15_000 };

export const sources = (page: Page): Promise<readonly SourceView[]> =>
  page.evaluate(
    () => (globalThis as unknown as { __liveSidDev: DevHook }).__liveSidDev.snapshot().sources,
  );

/** Adds a folder through the development hook, once the page has it. */
export async function addFolder(page: Page, path: string): Promise<void> {
  await page.waitForFunction(() => (globalThis as { __liveSidDev?: unknown }).__liveSidDev);
  await page.evaluate(
    (folder) => (globalThis as unknown as { __liveSidDev: DevHook }).__liveSidDev.addFolder(folder),
    path,
  );
}

export const tuneTable = (page: Page): Locator => page.getByRole('treegrid', { name: 'Tunes' });

/**
 * The rows the table has drawn, top to bottom, each as `title | composer | year`. The table draws
 * only the rows on screen, so this is the whole list only while it is short.
 */
export const tableRows = (page: Page): Promise<string[]> =>
  tuneTable(page).evaluate((grid) => {
    const headings = [...grid.querySelectorAll('[role="columnheader"]')].map((heading) =>
      heading.textContent?.trim(),
    );
    return [...grid.querySelectorAll('[role="row"][data-index]')].map((row) => {
      const cells = row.querySelectorAll('[role="gridcell"]');
      return ['Title', 'Composer', 'Year']
        .map((name) => cells[headings.indexOf(name)]?.textContent?.trim())
        .join(' | ');
    });
  });

/** A node of the Browse tree by its name as read out: its label and count, such as `All, 3`. */
export const treeNode = (page: Page, name: string): Locator =>
  page.getByRole('treeitem', { name, exact: true });

export const searchBox = (page: Page): Locator =>
  page.getByRole('searchbox', { name: 'Search the library' });

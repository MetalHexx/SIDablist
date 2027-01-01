import { flushSync } from 'svelte';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_NODE,
  COLUMNS,
  GROUPINGS,
  nodeKey,
  type FileRow,
  type LibrarySettings,
  type NodeRef,
  type RowsPage,
  type RowsQuery,
  type SubtuneRow,
  type TreeNodeInfo,
  type TuneSelection,
} from '@live-sid/core';
import {
  PAGE_SIZE,
  SEARCH_PAUSE_MS,
  createCollectionView,
  type CollectionView,
  type CollectionViewOptions,
  type TableEntry,
} from './collection-view.svelte.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 50; i++) await Promise.resolve();
  flushSync();
}

function info(
  grouping: NodeRef['grouping'],
  path: string[],
  label: string,
  count: number,
  hasChildren = false,
): TreeNodeInfo {
  return { ref: { grouping, path }, label, count, hasChildren, offline: false };
}

function library(off: { groupings?: string[]; columns?: string[] } = {}): LibrarySettings {
  return {
    groupings: Object.fromEntries(
      GROUPINGS.map((id) => [id, !off.groupings?.includes(id)]),
    ) as LibrarySettings['groupings'],
    columns: Object.fromEntries(
      COLUMNS.map((id) => [id, !off.columns?.includes(id)]),
    ) as LibrarySettings['columns'],
  };
}

function file(position: number, prefix = 'h', overrides: Partial<FileRow> = {}): FileRow {
  return {
    rowKey: `${prefix}${position}`,
    sidHash: `${prefix}${position}`,
    place: 1,
    fileName: `${prefix}${position}.sid`,
    title: `Tune ${prefix}${position}`,
    composer: 'Composer',
    artist: '',
    year: '1985',
    group: '',
    folder: '',
    lengthMs: 60_000,
    bpm: 120,
    musicalKey: '8A',
    chipModel: '6581',
    clock: 'pal',
    subtunes: 1,
    startSubtune: 1,
    sids: 1,
    fm: false,
    readable: true,
    ...overrides,
  };
}

/** The rows `[offset, offset + limit)` of a node of `total` files, `h0`, `h1`..., with `h3` holding five subtunes. */
function pageOf(query: RowsQuery, total: number): RowsPage {
  const count = Math.max(0, Math.min(query.limit, total - query.offset));
  return {
    total,
    partial: false,
    rows: Array.from({ length: count }, (_, at) => {
      const position = query.offset + at;
      return file(position, 'h', position === 3 ? { subtunes: 5 } : {});
    }),
  };
}

function subtune(n: number, title = ''): SubtuneRow {
  return { subtune: n, title, artist: '', lengthMs: 30_000, bpm: 100, musicalKey: null };
}

const ALL: TreeNodeInfo = { ...info('all', [], 'All', 6000), ref: ALL_NODE };
const COMPOSERS = info('composers', [], 'Composers', 5000, true);
const COVERS = info('covers', [], 'Covers', 1000, true);
const YEARS = info('years', [], 'Years', 1000, true);
const SOURCE = info('sources', ['s1'], 'HVSC', 1000, true);
const ROOTS = [ALL, COMPOSERS, COVERS, YEARS, SOURCE];

const HUBBARD = info('composers', ['Hubbard'], 'Hubbard, Rob', 120);
const DEPECHE = info('covers', ['Depeche Mode'], 'Depeche Mode', 450, true);
const SONGS = info('covers', ['Depeche Mode', 'Songs'], 'Songs', 5);

const COUNTS = new Map(
  [...ROOTS, HUBBARD, DEPECHE, SONGS].map((node) => [nodeKey(node.ref), node.count]),
);

function childrenOf(ref: NodeRef | null): readonly TreeNodeInfo[] {
  if (ref === null) return ROOTS;
  if (ref.grouping === 'composers') return [HUBBARD];
  if (ref.grouping === 'covers' && ref.path.length === 0) return [DEPECHE];
  if (ref.grouping === 'covers') return [SONGS];
  return [];
}

/** `roots`, when given, answers the first question about the tree. */
function setup(roots?: Promise<readonly TreeNodeInfo[]>) {
  const tree = vi.fn<CollectionViewOptions['tree']>(async (ref) => childrenOf(ref));
  if (roots !== undefined) tree.mockImplementationOnce(() => roots);
  const rows = vi.fn(async (query: RowsQuery): Promise<RowsPage> =>
    pageOf(query, COUNTS.get(nodeKey(query.node)) ?? 0),
  );
  const subtunes = vi.fn<(sidHash: string) => Promise<readonly SubtuneRow[]>>(async () =>
    [1, 2, 3, 4, 5].map((n) => subtune(n, `Part ${n}`)),
  );
  const select = vi.fn<(selection: TuneSelection | null) => void>();
  const onerror = vi.fn<(error: unknown) => void>();

  let revision = $state(0);
  let enabled = $state(true);
  let current = $state.raw(library());

  let view!: CollectionView;
  const done = $effect.root(() => {
    view = createCollectionView({
      tree,
      rows,
      subtunes,
      select,
      onerror,
      enabled: () => enabled,
      revision: () => revision,
      library: () => current,
    });
    flushSync();
  });

  return {
    view,
    tree,
    rows,
    subtunes,
    select,
    onerror,
    done,
    bump: () => void revision++,
    enable: (on: boolean) => void (enabled = on),
    configure: (next: LibrarySettings) => void (current = next),
  };
}

function ids(view: CollectionView, from: number, to: number): (string | null)[] {
  return Array.from({ length: to - from }, (_, at) => view.rowAt(from + at)?.id ?? null);
}

function fileEntry(entry: TableEntry | null) {
  expect(entry?.kind).toBe('file');
  return entry as Extract<TableEntry, { kind: 'file' }>;
}

const key = (node: TreeNodeInfo) => nodeKey(node.ref);

describe('the tree', () => {
  it('shows only the groupings that are on, and follows a change at once', async () => {
    const t = setup();
    await settle();
    expect(t.view.treeItems.map((item) => item.info.label)).toEqual([
      'All',
      'Composers',
      'Covers',
      'Years',
      'HVSC',
    ]);
    t.configure(library({ groupings: ['years', 'sources'] }));
    flushSync();
    expect(t.view.treeItems.map((item) => item.info.label)).toEqual(['All', 'Composers', 'Covers']);
    t.done();
  });

  it('asks nothing while it is not enabled, and loads when it becomes so', async () => {
    const t = setup();
    await settle();
    t.enable(false);
    await settle();
    t.tree.mockClear();
    t.bump();
    await settle();
    expect(t.tree).not.toHaveBeenCalled();
    expect(t.view.treeItems).toEqual([]);
    t.enable(true);
    await settle();
    expect(t.tree).toHaveBeenCalledWith(null, null);
    expect(t.view.treeItems).toHaveLength(5);
    t.done();
  });

  it('opens a node with the ref storage gave, and lists its children beneath it', async () => {
    const t = setup();
    await settle();
    t.view.toggleNode(key(COVERS), true);
    await settle();
    expect(t.tree.mock.lastCall?.[0]).toBe(COVERS.ref);
    expect(t.view.treeItems.map((item) => [item.info.label, item.level, item.parentKey])).toEqual([
      ['All', 0, null],
      ['Composers', 0, null],
      ['Covers', 0, null],
      ['Depeche Mode', 1, key(COVERS)],
      ['Years', 0, null],
      ['HVSC', 0, null],
    ]);
    t.view.toggleNode(key(COVERS), false);
    expect(t.view.treeItems).toHaveLength(5);
    t.done();
  });

  it('names the selection from the grouping down, with its count', async () => {
    const t = setup();
    await settle();
    t.view.toggleNode(key(COVERS), true);
    await settle();
    t.view.selectNode(key(DEPECHE));
    expect(t.view.trail).toEqual(['Covers', 'Depeche Mode']);
    expect(t.view.count).toBe(450);
    t.view.selectNode(key(COVERS));
    expect(t.view.trail).toEqual(['Covers']);
    t.view.selectNode(key(SOURCE));
    expect(t.view.trail).toEqual(['Sources', 'HVSC']);
    t.done();
  });
});

describe('the table', () => {
  it('asks for the first page at once, and is as long as the node meanwhile', async () => {
    const t = setup();
    await settle();
    t.rows.mockClear();
    const first = deferred<RowsPage>();
    t.rows.mockImplementationOnce(() => first.promise);
    t.view.selectNode(key(COMPOSERS));
    expect(t.rows).toHaveBeenCalledTimes(1);
    expect(t.rows.mock.lastCall?.[0]).toEqual({
      node: COMPOSERS.ref,
      search: null,
      sort: { column: 'title', direction: 'ascending' },
      offset: 0,
      limit: PAGE_SIZE,
    });
    expect(t.rows.mock.lastCall?.[0].node).toBe(COMPOSERS.ref);
    expect(t.view.rowCount).toBe(5000);
    expect(t.view.rowAt(0)).toBeNull();
    first.resolve({ total: 4990, rows: [file(0)], partial: false });
    await settle();
    expect(fileEntry(t.view.rowAt(0)).file.rowKey).toBe('h0');
    expect(t.view.rowCount).toBe(4990);
    t.done();
  });

  it('fetches the pages the screen reaches once each, and keeps the last few', async () => {
    const t = setup();
    await settle();
    t.rows.mockClear();
    t.view.selectNode(key(COMPOSERS));
    await settle();
    t.view.range(190, 230);
    t.view.range(195, 235);
    await settle();
    expect(t.rows.mock.calls.map(([query]) => query.offset)).toEqual([0, 200, 400]);
    for (let page = 2; page <= 8; page++) {
      t.view.range(page * PAGE_SIZE, page * PAGE_SIZE + 10);
      await settle();
    }
    expect(t.view.rowAt(0)).toBeNull();
    expect(t.view.rowAt(8 * PAGE_SIZE)).not.toBeNull();
    t.done();
  });

  it('asks for the page beyond the edge the screen is heading to, once', async () => {
    const t = setup();
    await settle();
    t.view.selectNode(key(COMPOSERS));
    await settle();
    const asked = () => t.rows.mock.calls.map(([query]) => query.offset).sort((a, b) => a - b);
    t.rows.mockClear();
    t.view.range(20, 60);
    await settle();
    expect(asked()).toEqual([200]);
    t.view.range(120, 160);
    await settle();
    expect(asked()).toEqual([200]);

    t.rows.mockClear();
    t.view.range(1000, 1040);
    await settle();
    expect(asked()).toEqual([1000, 1200]);
    t.rows.mockClear();
    t.view.range(700, 740);
    await settle();
    expect(asked()).toEqual([400, 600]);
    t.done();
  });

  it('drops a page that answers after the node was changed', async () => {
    const t = setup();
    await settle();
    const slow = deferred<RowsPage>();
    t.rows.mockImplementationOnce(() => slow.promise);
    t.view.selectNode(key(COMPOSERS));
    t.view.selectNode(key(COVERS));
    await settle();
    expect(fileEntry(t.view.rowAt(0)).file.rowKey).toBe('h0');
    slow.resolve({ total: 7, rows: [file(0, 'stale')], partial: false });
    await settle();
    expect(fileEntry(t.view.rowAt(0)).file.rowKey).toBe('h0');
    expect(t.view.rowCount).toBe(1000);
    t.done();
  });

  it('drops a page that answers after the sort was changed, and starts over at the top', async () => {
    const t = setup();
    await settle();
    const slow = deferred<RowsPage>();
    t.rows.mockImplementationOnce(() => slow.promise);
    t.view.selectNode(key(COMPOSERS));
    const before = t.view.resetKey;
    t.view.sortBy('year');
    expect(t.view.sort).toEqual({ column: 'year', direction: 'ascending' });
    expect(t.view.resetKey).not.toBe(before);
    expect(t.view.rowAt(0)).toBeNull();
    await settle();
    slow.resolve({ total: 3, rows: [file(0, 'stale')], partial: false });
    await settle();
    expect(fileEntry(t.view.rowAt(0)).file.rowKey).toBe('h0');
    expect(t.rows.mock.lastCall?.[0].sort).toEqual({ column: 'year', direction: 'ascending' });
    expect(t.view.rowCount).toBe(5000);
    t.done();
  });

  it('sorts a column ascending, then descending, and a new column ascending again', async () => {
    const t = setup();
    await settle();
    t.view.selectNode(key(COMPOSERS));
    await settle();
    t.view.sortBy('title');
    expect(t.view.sort).toEqual({ column: 'title', direction: 'descending' });
    t.view.sortBy('title');
    expect(t.view.sort?.direction).toBe('ascending');
    t.view.sortBy('bpm');
    t.view.sortBy('bpm');
    expect(t.view.sort).toEqual({ column: 'bpm', direction: 'descending' });
    t.view.sortBy('length');
    expect(t.view.sort).toEqual({ column: 'length', direction: 'ascending' });
    t.done();
  });

  it('falls back to the title sort when its column is switched off', async () => {
    const t = setup();
    await settle();
    t.view.selectNode(key(COMPOSERS));
    t.view.sortBy('bpm');
    await settle();
    t.configure(library({ columns: ['bpm'] }));
    flushSync();
    expect(t.view.sort).toEqual({ column: 'title', direction: 'ascending' });
    t.done();
  });

  it('gives All when the chosen node loses its grouping', async () => {
    const t = setup();
    await settle();
    t.view.selectNode(key(COVERS));
    await settle();
    t.configure(library({ groupings: ['covers'] }));
    flushSync();
    expect(t.view.selectedKey).toBe(nodeKey(ALL_NODE));
    await settle();
    expect(t.view.rowCount).toBe(6000);
    t.done();
  });
});

describe('open files', () => {
  async function opened() {
    const t = setup();
    await settle();
    t.view.toggleNode(key(COVERS), true);
    await settle();
    t.view.selectNode(key(DEPECHE));
    await settle();
    return t;
  }

  it('maps the visible rows around the subtunes of an open file', async () => {
    const t = await opened();
    expect(t.view.rowCount).toBe(450);
    t.view.toggleRow('h3', true);
    await settle();
    expect(t.subtunes).toHaveBeenCalledWith('h3');
    expect(t.view.rowCount).toBe(455);
    expect(ids(t.view, 0, 11)).toEqual([
      'h0',
      'h1',
      'h2',
      'h3',
      'h3#1',
      'h3#2',
      'h3#3',
      'h3#4',
      'h3#5',
      'h4',
      'h5',
    ]);
    expect(fileEntry(t.view.rowAt(3)).subtuneCount).toBe(5);
    expect(fileEntry(t.view.rowAt(9)).subtuneCount).toBe(0);
    const part = t.view.rowAt(6);
    expect(part?.kind === 'subtune' && part.subtune.title).toBe('Part 3');
    t.done();
  });

  it('asks for the page of the file under a visible index, not of the index itself', async () => {
    const t = await opened();
    t.view.toggleRow('h3', true);
    await settle();
    t.rows.mockClear();
    const next = deferred<RowsPage>();
    t.rows.mockImplementationOnce(() => next.promise);
    t.view.range(200, 204);
    await settle();
    // The rows on screen are files 195 to 199, from the page held; the next page is only the one ahead.
    expect(fileEntry(t.view.rowAt(200)).file.rowKey).toBe('h195');
    expect(t.rows.mock.calls.map(([query]) => query.offset)).toEqual([200]);
    t.view.range(204, 210);
    await settle();
    expect(t.rows.mock.calls.map(([query]) => query.offset)).toEqual([200, 400]);
    next.resolve(
      pageOf(
        {
          node: DEPECHE.ref,
          search: null,
          sort: { column: 'title', direction: 'ascending' },
          offset: 200,
          limit: PAGE_SIZE,
        },
        450,
      ),
    );
    await settle();
    expect(fileEntry(t.view.rowAt(209)).file.rowKey).toBe('h204');
    t.done();
  });

  it('closes a file again, and starts over when the sort changes', async () => {
    const t = await opened();
    t.view.toggleRow('h3', true);
    await settle();
    t.view.toggleRow('h3', false);
    expect(t.view.rowCount).toBe(450);
    t.view.toggleRow('h3', true);
    await settle();
    expect(t.view.rowCount).toBe(455);
    t.view.sortBy('year');
    await settle();
    expect(t.view.rowCount).toBe(450);
    expect(fileEntry(t.view.rowAt(3)).subtuneCount).toBe(0);
    t.done();
  });

  it('does not open a file with a single subtune', async () => {
    const t = await opened();
    t.view.toggleRow('h2', true);
    await settle();
    expect(t.subtunes).not.toHaveBeenCalled();
    expect(t.view.rowCount).toBe(450);
    t.done();
  });

  it('selects a file, and a subtune by its own title or else the file title', async () => {
    const t = await opened();
    t.subtunes.mockImplementation(async () => [subtune(1, ''), subtune(2, 'Second')]);
    t.view.toggleRow('h3', true);
    await settle();
    t.view.selectRow('h3');
    expect(t.select).toHaveBeenLastCalledWith({
      sidHash: 'h3',
      subtune: null,
      startSubtune: 1,
      title: 'Tune h3',
      fileTitle: 'Tune h3',
      fileName: 'h3.sid',
      subtunes: 5,
      sids: 1,
      fm: false,
      readable: true,
    });
    expect(t.view.selectedRowId).toBe('h3');
    t.view.selectRow('h3#2');
    expect(t.select.mock.lastCall?.[0]).toMatchObject({ subtune: 2, title: 'Second' });
    t.view.selectRow('h3#1');
    expect(t.select.mock.lastCall?.[0]).toMatchObject({ subtune: 1, title: 'Tune h3' });
    t.done();
  });

  it('names the tune of any row it holds without selecting it', async () => {
    const t = await opened();
    t.view.toggleRow('h3', true);
    await settle();
    expect(t.view.selectionAt('h2')).toMatchObject({ sidHash: 'h2', subtune: null });
    expect(t.view.selectionAt('h3#4')).toMatchObject({
      sidHash: 'h3',
      subtune: 4,
      title: 'Part 4',
      fileTitle: 'Tune h3',
    });
    expect(t.view.selectionAt('h3#9')).toBeNull();
    expect(t.view.selectionAt('gone')).toBeNull();
    expect(t.select).not.toHaveBeenCalled();
    expect(t.view.selectedRowId).toBeNull();
    t.done();
  });

  it('opens and closes the selected file, and nothing from one of its subtunes', async () => {
    const t = await opened();
    t.view.toggleSelected(true);
    await settle();
    expect(t.subtunes).not.toHaveBeenCalled();
    t.view.selectRow('h3');
    t.view.toggleSelected(true);
    await settle();
    expect(t.view.rowCount).toBe(455);
    t.view.selectRow('h3#2');
    t.view.toggleSelected(false);
    expect(t.view.rowCount).toBe(455);
    t.view.selectRow('h3');
    t.view.toggleSelected(false);
    expect(t.view.rowCount).toBe(450);
    t.done();
  });

  it('carries an unreadable file into its selection', async () => {
    const t = setup();
    t.rows.mockImplementation(async () => ({
      total: 1,
      partial: false,
      rows: [file(0, 'h', { readable: false })],
    }));
    await settle();
    t.view.selectNode(key(COMPOSERS));
    await settle();
    t.view.selectRow('h0');
    expect(t.select.mock.lastCall?.[0]).toMatchObject({ readable: false });
    t.done();
  });
});

describe('a change to the collection', () => {
  it('asks again for the roots, opened nodes, pages on screen and open files, and keeps the rest', async () => {
    const t = setup();
    await settle();
    t.view.toggleNode(key(COVERS), true);
    await settle();
    t.view.selectNode(key(DEPECHE));
    await settle();
    t.view.range(0, 20);
    t.view.toggleRow('h3', true);
    await settle();
    t.view.selectRow('h3#2');

    t.tree.mockClear();
    t.rows.mockClear();
    t.subtunes.mockClear();
    const answer = deferred<RowsPage>();
    t.rows.mockImplementationOnce(() => answer.promise);
    t.bump();
    await settle();

    expect(t.tree.mock.calls.map(([ref]) => (ref === null ? 'roots' : nodeKey(ref)))).toEqual(
      expect.arrayContaining(['roots', key(COVERS)]),
    );
    expect(t.rows.mock.calls.map(([query]) => query.offset)).toEqual([0]);
    expect(t.rows.mock.lastCall?.[0].node).toBe(DEPECHE.ref);
    expect(t.subtunes).toHaveBeenCalledWith('h3');
    expect(fileEntry(t.view.rowAt(0)).file.rowKey).toBe('h0');

    // Two tunes arrived before the open one; the page ahead, asked for after, agrees on the total.
    t.rows.mockImplementation(async () => ({ total: 452, rows: [], partial: false }));
    answer.resolve({
      total: 452,
      partial: false,
      rows: [file(0, 'n'), file(1, 'n'), ...pageOf({ ...PAGE_ONE, limit: 198 }, 450).rows],
    });
    await settle();
    expect(t.view.rowCount).toBe(457);
    expect(ids(t.view, 0, 8)).toEqual(['n0', 'n1', 'h0', 'h1', 'h2', 'h3', 'h3#1', 'h3#2']);
    expect(fileEntry(t.view.rowAt(5)).subtuneCount).toBe(5);
    expect(t.view.selectedKey).toBe(key(DEPECHE));
    expect(t.view.selectedRowId).toBe('h3#2');
    expect(t.view.treeItems.map((item) => item.info.label)).toContain('Depeche Mode');
    t.done();
  });

  const PAGE_ONE: RowsQuery = {
    node: DEPECHE.ref,
    search: null,
    sort: { column: 'title', direction: 'ascending' },
    offset: 0,
    limit: PAGE_SIZE,
  };

  it('ignores a new snapshot that changes nothing it reads', async () => {
    const tree = vi.fn(async (): Promise<readonly TreeNodeInfo[]> => ROOTS);
    const rows = vi.fn(async (query: RowsQuery): Promise<RowsPage> => pageOf(query, 1000));
    const subtunes = vi.fn(async (): Promise<readonly SubtuneRow[]> => []);
    // Core replaces its snapshot on every change, however little of it the view reads.
    let snapshot = $state.raw({ sources: 1, revision: 0, library: library() });
    const replace = (patch: { revision?: number }) => void (snapshot = { ...snapshot, ...patch });

    let view!: CollectionView;
    const done = $effect.root(() => {
      view = createCollectionView({
        tree,
        rows,
        subtunes,
        select: () => undefined,
        enabled: () => snapshot.sources > 0,
        revision: () => snapshot.revision,
        library: () => snapshot.library,
      });
      flushSync();
    });
    await settle();
    view.selectNode(key(SOURCE));
    await settle();
    const tree0 = tree.mock.calls.length;
    const rows0 = rows.mock.calls.length;
    const items = view.treeItems;

    replace({});
    await settle();
    expect(tree.mock.calls).toHaveLength(tree0);
    expect(rows.mock.calls).toHaveLength(rows0);
    expect(view.treeItems).toBe(items);

    replace({ revision: 1 });
    await settle();
    expect(rows.mock.calls.length).toBeGreaterThan(rows0);
    done();
  });

  it('takes the node new count and the new total together', async () => {
    const t = setup();
    await settle();
    t.view.selectNode(key(COMPOSERS));
    await settle();
    expect(t.view.count).toBe(5000);
    t.tree.mockImplementation(async (ref) =>
      ref === null ? [info('composers', [], 'Composers', 5010, true), COVERS, YEARS, SOURCE] : [],
    );
    t.rows.mockImplementation(async (query) => pageOf(query, 5010));
    t.bump();
    await settle();
    expect(t.view.count).toBe(5010);
    expect(t.view.rowCount).toBe(5010);
    t.done();
  });

  it('gives All when the selected node is gone', async () => {
    const t = setup();
    await settle();
    t.view.selectNode(key(SOURCE));
    await settle();
    t.tree.mockImplementation(async (ref) => (ref === null ? [COMPOSERS, COVERS, YEARS] : []));
    t.bump();
    await settle();
    expect(t.view.selectedKey).toBe(nodeKey(ALL_NODE));
    expect(t.view.rowCount).toBe(6000);
    t.done();
  });

  it('runs one refresh at a time, with one more pass for the changes that came during it', async () => {
    const t = setup();
    await settle();
    const roots = deferred<readonly TreeNodeInfo[]>();
    t.tree.mockClear();
    t.tree.mockImplementationOnce(() => roots.promise);
    for (let change = 0; change < 3; change++) {
      t.bump();
      await settle();
    }
    expect(t.tree).toHaveBeenCalledTimes(1);
    roots.resolve(ROOTS);
    await settle();
    expect(t.tree).toHaveBeenCalledTimes(2);
    t.done();
  });

  it('keeps what it had when storage cannot answer, and says so', async () => {
    const t = setup();
    await settle();
    t.view.selectNode(key(COMPOSERS));
    await settle();
    t.tree.mockRejectedValueOnce(new Error('storage went away'));
    t.bump();
    await settle();
    expect(t.onerror).toHaveBeenCalledWith(new Error('storage went away'));
    expect(t.view.treeItems).toHaveLength(5);
    expect(fileEntry(t.view.rowAt(0)).file.rowKey).toBe('h0');
    t.done();
  });

  it('keeps the children of a node it cannot ask about again, and says so', async () => {
    const t = setup();
    await settle();
    t.view.toggleNode(key(COVERS), true);
    await settle();
    t.tree.mockImplementation(async (ref) => {
      if (ref !== null) throw new Error('storage did not answer');
      return ROOTS;
    });
    t.bump();
    await settle();
    expect(t.view.treeItems.map((item) => item.info.label)).toContain('Depeche Mode');
    expect(t.onerror).toHaveBeenCalledWith(new Error('storage did not answer'));
    t.done();
  });
});

/** The matches of each search, node by node; a node that is not listed has none. */
const HITS: Readonly<Record<string, ReadonlyMap<string, number>>> = {
  ro: hits([
    [ALL, 40],
    [COMPOSERS, 30],
    [HUBBARD, 30],
    [COVERS, 10],
    [DEPECHE, 10],
    [SONGS, 2],
  ]),
  rob: hits([
    [ALL, 25],
    [COMPOSERS, 25],
    [HUBBARD, 25],
  ]),
  songs: hits([
    [ALL, 2],
    [COVERS, 2],
    [DEPECHE, 2],
    [SONGS, 2],
  ]),
};

function hits(list: readonly (readonly [TreeNodeInfo, number])[]): ReadonlyMap<string, number> {
  return new Map(list.map(([node, count]) => [key(node), count]));
}

/** A tree as storage answers it: under a search, counts are matches and empty children are left out. */
function treeOf(ref: NodeRef | null, search: string | null): readonly TreeNodeInfo[] {
  const nodes = childrenOf(ref);
  if (search === null) return nodes;
  return nodes
    .map((node) => ({ ...node, count: HITS[search]?.get(key(node)) ?? 0 }))
    .filter((node) => ref === null || node.count > 0);
}

/** A page as storage answers it. A search's rows are named after its text. */
function rowsOf(query: RowsQuery): RowsPage {
  const { search } = query;
  if (search === null) return pageOf(query, COUNTS.get(nodeKey(query.node)) ?? 0);
  const total = HITS[search]?.get(nodeKey(query.node)) ?? 0;
  const length = Math.max(0, Math.min(query.limit, total - query.offset));
  return {
    total,
    partial: search === 'rob',
    rows: Array.from({ length }, (_, at) => file(query.offset + at, search)),
  };
}

const ALL_KEY = nodeKey(ALL_NODE);

describe('search', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  /** A view over a searchable collection that has loaded. `remove` takes a node out of it. */
  async function loaded() {
    const t = setup();
    const gone = new Set<string>();
    t.tree.mockImplementation(async (ref, search) =>
      treeOf(ref, search).filter((node) => !gone.has(key(node))),
    );
    // As storage does, the rows of a node that is gone are refused.
    t.rows.mockImplementation(async (query) => {
      if (gone.has(nodeKey(query.node))) throw new Error('no such node');
      return rowsOf(query);
    });
    await settle();
    t.tree.mockClear();
    t.rows.mockClear();
    return { ...t, remove: (node: TreeNodeInfo) => void gone.add(key(node)) };
  }

  type Harness = Awaited<ReturnType<typeof loaded>>;

  async function pause(): Promise<void> {
    vi.advanceTimersByTime(SEARCH_PAUSE_MS);
    await settle();
  }

  async function type(t: Harness, text: string): Promise<void> {
    t.view.search(text);
    await pause();
  }

  async function open(t: Harness, node: TreeNodeInfo): Promise<void> {
    t.view.toggleNode(key(node), true);
    await settle();
  }

  async function select(t: Harness, node: TreeNodeInfo): Promise<void> {
    t.view.selectNode(key(node));
    await settle();
  }

  const top = (t: Harness) => fileEntry(t.view.rowAt(0)).file.rowKey;
  const labels = (t: Harness) => t.view.treeItems.map((item) => item.info.label);
  const opened = (t: Harness) =>
    t.view.treeItems.filter((item) => item.expanded).map((item) => item.info.label);
  const asked = (t: Harness) => t.rows.mock.calls.map(([query]) => query);
  const searches = (t: Harness) => [
    ...new Set([
      ...asked(t).map((query) => query.search),
      ...t.tree.mock.calls.map(([, search]) => search),
    ]),
  ];

  it('starts on All, whose rows are asked for before the tree has answered', async () => {
    const roots = deferred<readonly TreeNodeInfo[]>();
    const t = setup(roots.promise);
    await settle();
    expect(t.view.selectedKey).toBe(ALL_KEY);
    expect(t.view.trail).toEqual(['All']);
    expect(t.view.count).toBeNull();
    expect(fileEntry(t.view.rowAt(0)).file.rowKey).toBe('h0');
    roots.resolve(ROOTS);
    await settle();
    // No setting hides All, and it comes before every grouping.
    t.configure(library({ groupings: [...GROUPINGS] }));
    flushSync();
    expect(t.view.treeItems.map((item) => item.info.label)).toEqual(['All']);
    expect(t.view.count).toBe(6000);
    t.done();
  });

  it('asks once, after typing pauses, however many edits there were', async () => {
    const t = await loaded();
    for (const text of ['r', 'ro', 'rob']) {
      t.view.search(text);
      expect(t.view.searchText).toBe(text);
      vi.advanceTimersByTime(SEARCH_PAUSE_MS - 1);
    }
    expect(t.rows).not.toHaveBeenCalled();
    expect(t.tree).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    await settle();
    expect(searches(t)).toEqual(['rob']);
    expect(asked(t)).toHaveLength(1);
    expect(t.tree.mock.calls.filter(([ref]) => ref === null)).toHaveLength(1);
    t.done();
  });

  it('keeps the old rows until the matches land, then shows them by best match under All', async () => {
    const t = await loaded();
    await open(t, COMPOSERS);
    await select(t, HUBBARD);
    const before = t.view.resetKey;
    const reply = deferred<RowsPage>();
    t.rows.mockImplementationOnce(() => reply.promise);
    await type(t, 'rob');
    expect(top(t)).toBe('h0');
    expect(t.view.selectedKey).toBe(key(HUBBARD));
    expect(t.view.found).toBeNull();
    expect(t.view.resetKey).toBe(before);
    expect(t.view.treeItems.find((item) => item.info.label === 'Covers')?.info.count).toBe(1000);

    reply.resolve(rowsOf({ node: ALL_NODE, search: 'rob', sort: null, offset: 0, limit: 200 }));
    await settle();
    expect(top(t)).toBe('rob0');
    expect(t.view.selectedKey).toBe(ALL_KEY);
    expect(t.view.sort).toBeNull();
    expect(t.view.found).toEqual({ text: 'rob', total: 25, partial: true });
    expect(t.view.count).toBe(25);
    expect(t.view.rowCount).toBe(25);
    expect(t.view.resetKey).not.toBe(before);
    expect(t.view.treeItems.find((item) => item.info.label === 'Covers')?.info.count).toBe(0);
    expect(asked(t).at(-1)).toMatchObject({ node: ALL_NODE, search: 'rob', sort: null });
    t.done();
  });

  it.each(['answers', 'fails'])(
    'ignores an older text that %s after newer text was typed',
    async (outcome) => {
      const t = await loaded();
      const older = deferred<RowsPage>();
      t.rows.mockImplementationOnce(() => older.promise);
      await type(t, 'ro');
      t.view.search('rob');
      const settleOlder = () => {
        if (outcome === 'fails') older.reject(new Error('a newer search replaced this one'));
        else older.resolve({ total: 9, rows: [file(0, 'ro')], partial: false });
      };
      settleOlder();
      await settle();
      // Still within the pause: dropped by the edit, not by the question that follows it.
      expect(top(t)).toBe('h0');
      expect(t.view.found).toBeNull();
      expect(t.view.searchFailed).toBe(false);
      await pause();
      expect(top(t)).toBe('rob0');
      expect(t.view.found?.text).toBe('rob');
      expect(t.onerror).not.toHaveBeenCalled();
      t.done();
    },
  );

  it('asks nothing for an edit that leaves the same terms, or a text with no word while browsing', async () => {
    const t = await loaded();
    await type(t, '-');
    expect(t.view.searchText).toBe('-');
    expect(t.rows).not.toHaveBeenCalled();
    await type(t, 'rob');
    const before = t.view.resetKey;
    t.rows.mockClear();
    t.tree.mockClear();
    await type(t, ' ROB ');
    expect(t.view.searchText).toBe(' ROB ');
    expect(t.rows).not.toHaveBeenCalled();
    expect(t.tree).not.toHaveBeenCalled();
    expect(t.view.resetKey).toBe(before);
    expect(t.view.found?.text).toBe('rob');
    t.done();
  });

  it('keeps a chosen node while it has matches, and gives All before anything changes when not', async () => {
    const t = await loaded();
    await type(t, 'ro');
    await open(t, COVERS);
    await select(t, DEPECHE);
    await type(t, 'songs');
    expect(t.view.selectedKey).toBe(key(DEPECHE));
    expect(top(t)).toBe('songs0');
    expect(t.view.count).toBe(2);
    expect(t.view.found?.total).toBe(2);

    const all = deferred<RowsPage>();
    t.rows.mockClear();
    t.rows.mockImplementation(async (query) =>
      query.node.grouping === 'all' ? all.promise : rowsOf(query),
    );
    await type(t, 'rob');
    expect(asked(t).map((query) => query.node.grouping)).toEqual(['covers', 'all']);
    expect(t.view.selectedKey).toBe(key(DEPECHE));
    expect(top(t)).toBe('songs0');
    expect(labels(t)).toContain('Depeche Mode');
    all.resolve(rowsOf({ node: ALL_NODE, search: 'rob', sort: null, offset: 0, limit: 200 }));
    await settle();
    expect(t.view.selectedKey).toBe(ALL_KEY);
    expect(top(t)).toBe('rob0');
    expect(labels(t)).not.toContain('Depeche Mode');
    t.done();
  });

  it('gives All when a chosen grouping has no match', async () => {
    const t = await loaded();
    await type(t, 'ro');
    await select(t, COVERS);
    await type(t, 'rob');
    expect(t.view.selectedKey).toBe(ALL_KEY);
    expect(t.view.rowCount).toBe(25);
    t.done();
  });

  it('sorts matches ascending then descending, and goes back to best match for new text', async () => {
    const t = await loaded();
    await type(t, 'ro');
    t.view.sortBy('title');
    await settle();
    expect(t.view.sort).toEqual({ column: 'title', direction: 'ascending' });
    t.view.sortBy('title');
    await settle();
    expect(asked(t).at(-1)).toMatchObject({
      search: 'ro',
      sort: { column: 'title', direction: 'descending' },
    });
    await type(t, 'rob');
    expect(t.view.sort).toBeNull();
    expect(asked(t).at(-1)).toMatchObject({ search: 'rob', sort: null });
    t.done();
  });

  it('puts back the node, open nodes and sort at once on emptying the box', async () => {
    const t = await loaded();
    await open(t, COVERS);
    await select(t, DEPECHE);
    t.view.sortBy('year');
    await settle();
    await type(t, 'ro');
    t.view.toggleNode(key(COVERS), false);
    await open(t, COMPOSERS);
    await select(t, HUBBARD);
    t.view.sortBy('bpm');
    await settle();
    await type(t, 'rob');

    t.rows.mockClear();
    t.tree.mockClear();
    t.view.search('');
    expect(t.view.searchText).toBe('');
    // No pause, and the matches stay until what was left is here.
    expect(searches(t)).toEqual([null]);
    expect(top(t)).toBe('rob0');
    await settle();
    expect(t.view.found).toBeNull();
    expect(t.view.selectedKey).toBe(key(DEPECHE));
    expect(t.view.trail).toEqual(['Covers', 'Depeche Mode']);
    expect(t.view.sort).toEqual({ column: 'year', direction: 'ascending' });
    expect(opened(t)).toEqual(['Covers']);
    expect(t.view.rowCount).toBe(450);
    expect(t.view.count).toBe(450);
    t.done();
  });

  it('goes back through a remembered node that sits under a closed one', async () => {
    const t = await loaded();
    await open(t, COVERS);
    await open(t, DEPECHE);
    await select(t, SONGS);
    t.view.toggleNode(key(COVERS), false);
    await type(t, 'rob');
    t.view.search('');
    await settle();
    expect(t.view.selectedKey).toBe(key(SONGS));
    expect(t.view.trail).toEqual(['Covers', 'Depeche Mode', 'Songs']);
    await open(t, COVERS);
    expect(opened(t)).toEqual(['Covers', 'Depeche Mode']);
    t.done();
  });

  it('gives All when the remembered node has gone', async () => {
    const t = await loaded();
    await select(t, SOURCE);
    await type(t, 'rob');
    t.remove(SOURCE);
    t.view.search('');
    await settle();
    expect(t.view.found).toBeNull();
    expect(t.view.selectedKey).toBe(ALL_KEY);
    expect(t.view.rowCount).toBe(6000);
    expect(top(t)).toBe('h0');
    expect(t.onerror).not.toHaveBeenCalled();
    t.done();
  });

  it('gives All when the chosen node goes before a new text is asked for', async () => {
    const t = await loaded();
    await type(t, 'ro');
    await select(t, COVERS);
    t.remove(COVERS);
    await type(t, 'rob');
    expect(t.view.found?.text).toBe('rob');
    expect(t.view.selectedKey).toBe(ALL_KEY);
    expect(top(t)).toBe('rob0');
    expect(t.onerror).not.toHaveBeenCalled();
    t.done();
  });

  it('keeps what it had when the rows of a node that is still there cannot be had', async () => {
    const t = await loaded();
    await select(t, COVERS);
    await type(t, 'ro');
    await select(t, COMPOSERS);
    t.rows.mockRejectedValueOnce(new Error('storage did not answer'));
    t.view.search('');
    await settle();
    expect(t.onerror).toHaveBeenCalledWith(new Error('storage did not answer'));
    expect(t.view.found?.text).toBe('ro');
    expect(top(t)).toBe('ro0');
    // It was browsing that could not be had, not a search.
    expect(t.view.searchFailed).toBe(false);
    t.done();
  });

  it('drops the children it cannot ask about for a new text, and says so', async () => {
    const t = await loaded();
    await open(t, COMPOSERS);
    await type(t, 'ro');
    expect(labels(t)).toContain('Hubbard, Rob');
    t.tree.mockImplementation(async (ref, search) => {
      if (ref !== null) throw new Error('storage did not answer');
      return treeOf(ref, search);
    });
    await type(t, 'rob');
    expect(t.view.found?.text).toBe('rob');
    expect(labels(t)).not.toContain('Hubbard, Rob');
    expect(t.onerror).toHaveBeenCalledWith(new Error('storage did not answer'));
    t.tree.mockImplementation(async (ref, search) => treeOf(ref, search));
    await open(t, COMPOSERS);
    expect(t.view.treeItems.find((item) => item.info.label === 'Hubbard, Rob')?.info.count).toBe(
      25,
    );
    t.done();
  });

  it('restores just the same when a search is left before its first answer', async () => {
    const t = await loaded();
    await open(t, COMPOSERS);
    await select(t, HUBBARD);
    t.view.sortBy('year');
    await settle();
    const reply = deferred<RowsPage>();
    t.rows.mockImplementationOnce(() => reply.promise);
    await type(t, 'ro');
    t.view.search('');
    reply.resolve({ total: 9, rows: [file(0, 'ro')], partial: false });
    await settle();
    expect(t.view.found).toBeNull();
    expect(t.view.selectedKey).toBe(key(HUBBARD));
    expect(t.view.sort).toEqual({ column: 'year', direction: 'ascending' });
    expect(opened(t)).toEqual(['Composers']);
    expect(top(t)).toBe('h0');
    t.done();
  });

  it('touches nothing when a search is left before the pause ends', async () => {
    const t = await loaded();
    const before = t.view.resetKey;
    t.view.search('ro');
    t.view.search('');
    await pause();
    expect(t.rows).not.toHaveBeenCalled();
    expect(t.tree).not.toHaveBeenCalled();
    expect(t.view.resetKey).toBe(before);
    t.done();
  });

  it('asks again in place, search and all, when the collection changes', async () => {
    const t = await loaded();
    await type(t, 'ro');
    await open(t, COMPOSERS);
    await select(t, HUBBARD);
    t.view.sortBy('year');
    await settle();
    const before = t.view.resetKey;
    t.rows.mockClear();
    t.tree.mockClear();
    t.bump();
    await settle();
    expect(searches(t)).toEqual(['ro']);
    expect(asked(t)[0]).toMatchObject({ node: HUBBARD.ref, sort: { column: 'year' } });
    expect(t.view.selectedKey).toBe(key(HUBBARD));
    expect(t.view.resetKey).toBe(before);
    expect(t.view.found?.text).toBe('ro');
    t.done();
  });

  it('lets a search on its way land before asking again for a change to the collection', async () => {
    const t = await loaded();
    const reply = deferred<RowsPage>();
    t.rows.mockImplementationOnce(() => reply.promise);
    await type(t, 'ro');
    t.bump();
    await settle();
    t.bump();
    await settle();
    expect(asked(t)).toHaveLength(1);
    reply.resolve(rowsOf({ node: ALL_NODE, search: 'ro', sort: null, offset: 0, limit: 200 }));
    await settle();
    expect(t.view.found?.text).toBe('ro');
    expect(asked(t)).toHaveLength(2);
    t.done();
  });

  it('adds nothing to the old rows while another text is on its way', async () => {
    const t = await loaded();
    await select(t, COMPOSERS);
    t.rows.mockClear();
    t.rows.mockImplementationOnce(() => deferred<RowsPage>().promise);
    await type(t, 'ro');
    t.view.range(1000, 1040);
    await settle();
    expect(asked(t)).toHaveLength(1);
    t.done();
  });

  it('asks for a node or a sort picked meanwhile with the text on its way', async () => {
    const t = await loaded();
    t.rows.mockImplementationOnce(() => deferred<RowsPage>().promise);
    await type(t, 'ro');
    await open(t, COMPOSERS);
    t.rows.mockImplementationOnce(() => deferred<RowsPage>().promise);
    await select(t, HUBBARD);
    t.view.sortBy('year');
    await settle();
    expect(searches(t)).toEqual(['ro']);
    expect(t.view.selectedKey).toBe(key(HUBBARD));
    expect(t.view.sort).toEqual({ column: 'year', direction: 'ascending' });
    expect(t.view.found?.text).toBe('ro');
    t.done();
  });

  it('gives All when the chosen or remembered grouping is switched off', async () => {
    const t = await loaded();
    await select(t, COVERS);
    await type(t, 'ro');
    expect(t.view.selectedKey).toBe(ALL_KEY);
    await select(t, COMPOSERS);
    t.configure(library({ groupings: ['composers', 'covers'] }));
    await settle();
    expect(t.view.selectedKey).toBe(ALL_KEY);
    expect(t.view.rowCount).toBe(40);
    t.view.search('');
    await settle();
    expect(t.view.selectedKey).toBe(ALL_KEY);
    expect(t.view.rowCount).toBe(6000);
    t.done();
  });

  it('goes back to best match when the sorted column is switched off', async () => {
    const t = await loaded();
    t.view.sortBy('bpm');
    await settle();
    await type(t, 'ro');
    t.view.sortBy('bpm');
    await settle();
    t.configure(library({ columns: ['bpm'] }));
    await settle();
    expect(t.view.sort).toBeNull();
    t.view.search('');
    await settle();
    expect(t.view.sort).toEqual({ column: 'title', direction: 'ascending' });
    t.done();
  });

  it('empties the box when the last folder is removed', async () => {
    const t = await loaded();
    await type(t, 'ro');
    t.view.search('rob');
    t.enable(false);
    await settle();
    t.rows.mockClear();
    t.tree.mockClear();
    await pause();
    expect(t.view.searchText).toBe('');
    expect(t.view.found).toBeNull();
    expect(t.view.sort).toEqual({ column: 'title', direction: 'ascending' });
    expect(t.view.rowCount).toBe(0);
    expect(t.rows).not.toHaveBeenCalled();
    expect(t.tree).not.toHaveBeenCalled();
    t.done();
  });

  it('settles once the table shows what is typed, cutting the pause short', async () => {
    const t = await loaded();
    const reply = deferred<RowsPage>();
    t.rows.mockImplementationOnce(() => reply.promise);
    t.view.search('ro');
    const done = vi.fn();
    void t.view.settled().then(done);
    expect(asked(t)).toHaveLength(1);
    await settle();
    expect(done).not.toHaveBeenCalled();
    reply.resolve(rowsOf({ node: ALL_NODE, search: 'ro', sort: null, offset: 0, limit: 200 }));
    await settle();
    expect(done).toHaveBeenCalledWith(true);
    expect(t.view.found?.text).toBe('ro');
    await t.view.settled();
    t.done();
  });

  it.each([
    ['typed in', (view: CollectionView) => view.search('rob')],
    ['cleared', (view: CollectionView) => view.search('')],
  ])('gives up a wait once the box is %s', async (_, edit) => {
    const t = await loaded();
    t.rows.mockImplementationOnce(() => deferred<RowsPage>().promise);
    t.view.search('ro');
    const waited = t.view.settled();
    edit(t.view);
    await expect(waited).resolves.toBe(false);
    t.done();
  });

  it('keeps what it had when a search cannot be answered, and asks again on a change', async () => {
    const t = await loaded();
    t.rows.mockRejectedValueOnce(new Error('storage did not answer'));
    await type(t, 'ro');
    await t.view.settled();
    expect(t.onerror).toHaveBeenCalledWith(new Error('storage did not answer'));
    expect(top(t)).toBe('h0');
    t.bump();
    await settle();
    expect(top(t)).toBe('ro0');
    t.done();
  });

  it('says a search failed until another attempt starts or the search is cleared', async () => {
    const t = await loaded();
    const refuse = () => t.rows.mockRejectedValueOnce(new Error('storage did not answer'));
    expect(t.view.searchFailed).toBe(false);
    refuse();
    await type(t, 'ro');
    expect(t.view.searchFailed).toBe(true);

    // New text, from the edit on.
    refuse();
    t.view.search('rob');
    expect(t.view.searchFailed).toBe(false);
    await pause();
    expect(t.view.searchFailed).toBe(true);

    // The retry that a change to the collection brings.
    const retry = deferred<RowsPage>();
    t.rows.mockImplementationOnce(() => retry.promise);
    t.bump();
    await settle();
    expect(t.view.searchFailed).toBe(false);
    retry.reject(new Error('storage did not answer'));
    await settle();
    expect(t.view.searchFailed).toBe(true);

    t.view.search('');
    expect(t.view.searchFailed).toBe(false);
    await settle();
    expect(t.view.searchFailed).toBe(false);
    t.done();
  });

  it('tries a failed search again on any edit, one that asks for the same things too', async () => {
    const t = await loaded();
    t.rows.mockRejectedValueOnce(new Error('storage did not answer'));
    await type(t, 'rob');
    expect(t.view.searchFailed).toBe(true);
    t.rows.mockClear();

    // A space changes nothing that is searched for, and the notice says to change the text.
    await type(t, 'rob ');

    expect(asked(t).map((query) => query.search)).toEqual(['rob ']);
    expect(t.view.searchFailed).toBe(false);
    t.done();
  });

  it('asks again only for the roots, the open nodes and the way down to the selection', async () => {
    const t = await loaded();
    await open(t, COMPOSERS);
    await open(t, COVERS);
    await open(t, DEPECHE);
    await select(t, SONGS);
    t.view.toggleNode(key(COVERS), false);
    t.view.toggleNode(key(DEPECHE), false);
    t.view.toggleNode(key(COMPOSERS), false);
    t.tree.mockClear();
    t.bump();
    await settle();
    expect(t.tree.mock.calls.map(([ref]) => (ref === null ? 'roots' : nodeKey(ref)))).toEqual([
      'roots',
      key(COVERS),
      key(DEPECHE),
    ]);
    expect(t.view.selectedKey).toBe(key(SONGS));
    t.tree.mockClear();
    await open(t, COMPOSERS);
    expect(t.tree.mock.calls.map(([ref]) => ref)).toEqual([COMPOSERS.ref]);
    expect(labels(t)).toContain('Hubbard, Rob');
    t.done();
  });

  it('asks for a node opened while a tree without its children was on its way', async () => {
    const t = await loaded();
    await open(t, COMPOSERS);
    t.view.toggleNode(key(COMPOSERS), false);
    const roots = deferred<readonly TreeNodeInfo[]>();
    t.tree.mockImplementationOnce(() => roots.promise);
    t.bump();
    await settle();
    await open(t, COMPOSERS);
    t.tree.mockClear();
    roots.resolve(ROOTS);
    await settle();
    expect(t.tree.mock.calls.map(([ref]) => ref)).toEqual([COMPOSERS.ref]);
    expect(labels(t)).toContain('Hubbard, Rob');
    t.done();
  });
});

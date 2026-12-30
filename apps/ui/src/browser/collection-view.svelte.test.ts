import { flushSync } from 'svelte';
import { describe, expect, it, vi } from 'vitest';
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
  createCollectionView,
  type CollectionView,
  type TableEntry,
} from './collection-view.svelte.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function settle(): Promise<void> {
  for (let i = 0; i < 12; i++) await Promise.resolve();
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

function setup() {
  const tree = vi.fn(async (ref: NodeRef | null): Promise<readonly TreeNodeInfo[]> => {
    if (ref === null) return ROOTS;
    if (ref.grouping === 'composers') return [HUBBARD];
    if (ref.grouping === 'covers' && ref.path.length === 0) return [DEPECHE];
    if (ref.grouping === 'covers') return [SONGS];
    return [];
  });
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
      'Composers',
      'Covers',
      'Years',
      'HVSC',
    ]);
    t.configure(library({ groupings: ['years', 'sources'] }));
    flushSync();
    expect(t.view.treeItems.map((item) => item.info.label)).toEqual(['Composers', 'Covers']);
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
    expect(t.tree).toHaveBeenCalledWith(null);
    expect(t.view.treeItems).toHaveLength(4);
    t.done();
  });

  it('opens a node with the ref storage gave, and lists its children beneath it', async () => {
    const t = setup();
    await settle();
    t.view.toggleNode(key(COVERS), true);
    await settle();
    expect(t.tree.mock.lastCall?.[0]).toBe(COVERS.ref);
    expect(t.view.treeItems.map((item) => [item.info.label, item.level, item.parentKey])).toEqual([
      ['Composers', 0, null],
      ['Covers', 0, null],
      ['Depeche Mode', 1, key(COVERS)],
      ['Years', 0, null],
      ['HVSC', 0, null],
    ]);
    t.view.toggleNode(key(COVERS), false);
    expect(t.view.treeItems).toHaveLength(4);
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
    expect(t.view.sort.direction).toBe('ascending');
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

  it('forgets a node whose grouping is switched off', async () => {
    const t = setup();
    await settle();
    t.view.selectNode(key(COVERS));
    await settle();
    t.configure(library({ groupings: ['covers'] }));
    flushSync();
    expect(t.view.selectedKey).toBeNull();
    expect(t.view.rowCount).toBe(0);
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

  it('forgets a selected node that is gone', async () => {
    const t = setup();
    await settle();
    t.view.selectNode(key(SOURCE));
    await settle();
    t.tree.mockImplementation(async (ref) => (ref === null ? [COMPOSERS, COVERS, YEARS] : []));
    t.bump();
    await settle();
    expect(t.view.selectedKey).toBeNull();
    expect(t.view.rowCount).toBe(0);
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
    expect(t.view.treeItems).toHaveLength(4);
    expect(fileEntry(t.view.rowAt(0)).file.rowKey).toBe('h0');
    t.done();
  });
});

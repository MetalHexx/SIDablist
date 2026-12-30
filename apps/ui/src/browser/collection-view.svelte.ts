import { untrack } from 'svelte';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import {
  ALL_LABEL,
  GROUPING_LABELS,
  nodeKey,
  type ColumnId,
  type FileRow,
  type LibrarySettings,
  type NodeRef,
  type RowSort,
  type RowsPage,
  type RowsQuery,
  type SubtuneRow,
  type TreeNodeInfo,
  type TuneSelection,
} from '@live-sid/core';

/** Rows per request. */
export const PAGE_SIZE = 200;
/** Pages kept for the current node and sort; the least recently used goes first. */
const MAX_PAGES = 8;
/** Rows asked for beyond the edge of the screen the scroll is heading to, so it finds that page already there. */
const LOOKAHEAD_ROWS = PAGE_SIZE;
export const DEFAULT_SORT: RowSort = { column: 'title', direction: 'ascending' };

/** The collection queries as `AppCore` answers them, handed over as plain callbacks. */
export interface CollectionQueries {
  tree(node: NodeRef | null): Promise<readonly TreeNodeInfo[]>;
  rows(query: RowsQuery): Promise<RowsPage>;
  subtunes(sidHash: string): Promise<readonly SubtuneRow[]>;
}

export interface CollectionViewOptions extends CollectionQueries {
  select(selection: TuneSelection | null): void;
  /** Whether the Browser shows the collection at all; with it off nothing is asked. Read reactively. */
  enabled: () => boolean;
  /** Bumps when the collection changed: everything on screen is asked for again. Read reactively. */
  revision: () => number;
  /** Which groupings and columns are on. Read reactively. */
  library: () => LibrarySettings;
  /** A query failed; the view keeps what it had. */
  onerror?: (error: unknown) => void;
}

/** One visible row of the Browse tree. `key` is `nodeKey` of the node's ref. */
export interface TreeItem {
  readonly key: string;
  readonly info: TreeNodeInfo;
  readonly level: number;
  readonly parentKey: string | null;
  readonly expanded: boolean;
}

/**
 * One visible row of the table. A file's `id` is its `rowKey`; a subtune's is `<rowKey>#<n>`.
 * `subtuneCount` is how many subtune rows follow a file, zero while it is closed.
 */
export type TableEntry =
  | {
      readonly kind: 'file';
      readonly id: string;
      readonly file: FileRow;
      readonly subtuneCount: number;
    }
  | {
      readonly kind: 'subtune';
      readonly id: string;
      readonly file: FileRow;
      readonly subtune: SubtuneRow;
    };

export interface CollectionView {
  /** The tree as displayed, in order, with the opened nodes' children in place. */
  readonly treeItems: readonly TreeItem[];
  readonly selectedKey: string | null;
  /** The grouping's label, then each node's label from the grouping down to the selection. */
  readonly trail: readonly string[];
  /** The selected node's count. */
  readonly count: number | null;
  /** Rows to show: the node's total plus every open file's subtunes. */
  readonly rowCount: number;
  readonly sort: RowSort;
  /** Changes when the table starts over, so the view scrolls back to the top. */
  readonly resetKey: string;
  readonly selectedRowId: string | null;
  selectNode(key: string): void;
  toggleNode(key: string, open: boolean): void;
  /** The row at a visible index, or null while its page loads. */
  rowAt(index: number): TableEntry | null;
  /** The visible index range on screen: fetches the pages it needs. */
  range(start: number, end: number): void;
  sortBy(column: ColumnId): void;
  toggleRow(id: string, open: boolean): void;
  selectRow(id: string): void;
}

interface TreeEntry {
  readonly key: string;
  readonly info: TreeNodeInfo;
  readonly parentKey: string | null;
}

interface Expansion {
  readonly rowKey: string;
  readonly sidHash: string;
  /** The file's place in the node's order, not among the visible rows. */
  readonly fileIndex: number;
  readonly subtunes: readonly SubtuneRow[];
}

interface Block {
  readonly expansion: Expansion;
  /** The visible index of the file row; its subtunes follow. */
  readonly start: number;
  /** The visible rows added by every block up to and including this one. */
  readonly after: number;
}

function toEntries(infos: readonly TreeNodeInfo[], parentKey: string | null): readonly TreeEntry[] {
  return infos.map((info) => ({ key: nodeKey(info.ref), info, parentKey }));
}

function selectionOf(file: FileRow, subtune: SubtuneRow | null): TuneSelection {
  return {
    sidHash: file.sidHash,
    subtune: subtune === null ? null : subtune.subtune,
    title: subtune !== null && subtune.title !== '' ? subtune.title : file.title,
    fileTitle: file.title,
    fileName: file.fileName,
    subtunes: file.subtunes,
    sids: file.sids,
    fm: file.fm,
    readable: file.readable,
  };
}

/**
 * The Browser's state over the collection: the Browse tree, the selected node and the table's
 * pages, sort and open files. It asks storage through the callbacks it is given and holds no core.
 *
 * Node refs go to storage exactly as storage returned them, and a reply is dropped when what it
 * answered is no longer on screen. Call it while a component initializes (or inside `$effect.root`).
 */
export function createCollectionView(options: CollectionViewOptions): CollectionView {
  // The callbacks read core's snapshot, which is replaced on every change (a tune selected, a file
  // read). Each is held as a derived so that only a change to what it answers wakes the view: the
  // opened tree and the pages on screen are not asked for again, or rebuilt, on a selection.
  const enabled = $derived(options.enabled());
  const revision = $derived(options.revision());
  const groupings = $derived(options.library().groupings);
  const columns = $derived(options.library().columns);

  // ---- tree

  let roots = $state.raw<readonly TreeEntry[] | null>(null);
  /** The children of each node that has been opened, kept after it is closed. */
  const kids = new SvelteMap<string, readonly TreeEntry[]>();
  const expanded = new SvelteSet<string>();
  let selectedKey = $state<string | null>(null);
  /** The selected node's ref as storage returned it. */
  let selectedRef: NodeRef | null = null;
  /** Bumps when the tree is dropped, so a reply to a question about the old one is ignored. */
  let treeGen = 0;
  const loadingKids = new SvelteSet<string>();

  /** Every node held, by its key. */
  const index = $derived.by(() => {
    const entries: Record<string, TreeEntry | undefined> = Object.create(null);
    for (const entry of roots ?? []) entries[entry.key] = entry;
    for (const list of kids.values()) {
      for (const entry of list) entries[entry.key] = entry;
    }
    return entries;
  });

  const treeItems = $derived.by(() => {
    const items: TreeItem[] = [];
    if (roots === null) return items;
    const walk = (list: readonly TreeEntry[], level: number, parentKey: string | null) => {
      for (const entry of list) {
        const open = entry.info.hasChildren && expanded.has(entry.key);
        items.push({ key: entry.key, info: entry.info, level, parentKey, expanded: open });
        const children = open ? kids.get(entry.key) : undefined;
        if (children !== undefined) walk(children, level + 1, entry.key);
      }
    };
    // All is not shown yet.
    walk(
      roots.filter(({ info }) => info.ref.grouping !== 'all' && groupings[info.ref.grouping]),
      0,
      null,
    );
    return items;
  });

  const selectedEntry = $derived(selectedKey === null ? null : (index[selectedKey] ?? null));

  const trail = $derived.by(() => {
    if (selectedRef === null || selectedKey === null) return [];
    const labels: string[] = [];
    for (let entry = index[selectedKey]; entry !== undefined;) {
      // A grouping's root stands for the grouping, whose label leads the trail.
      if (entry.info.ref.path.length > 0) labels.unshift(entry.info.label);
      entry = entry.parentKey === null ? undefined : index[entry.parentKey];
    }
    const { grouping } = selectedRef;
    return [grouping === 'all' ? ALL_LABEL : GROUPING_LABELS[grouping], ...labels];
  });

  function report(error: unknown) {
    options.onerror?.(error);
  }

  async function loadKids(key: string) {
    const entry = index[key];
    if (entry === undefined || loadingKids.has(key)) return;
    const gen = treeGen;
    loadingKids.add(key);
    try {
      const infos = await options.tree(entry.info.ref);
      if (gen !== treeGen || index[key] === undefined) return;
      kids.set(key, toEntries(infos, key));
    } catch (error) {
      if (gen !== treeGen) return;
      expanded.delete(key);
      report(error);
    } finally {
      loadingKids.delete(key);
    }
  }

  function toggleNode(key: string, open: boolean) {
    if (!open) {
      expanded.delete(key);
      return;
    }
    const entry = index[key];
    if (entry === undefined || !entry.info.hasChildren) return;
    expanded.add(key);
    if (!kids.has(key)) void loadKids(key);
  }

  function selectNode(key: string) {
    const entry = index[key];
    if (entry === undefined || key === selectedKey) return;
    selectedKey = key;
    selectedRef = entry.info.ref;
    resetTable();
  }

  function clearNode() {
    selectedKey = null;
    selectedRef = null;
    resetTable();
  }

  /**
   * Asks for the roots and for the children of every node whose children are held, then swaps
   * them in at once. A node that could not be asked about keeps its children; one that is gone
   * from its parent takes its subtree with it, and the selection too.
   */
  async function refreshTree() {
    const gen = treeGen;
    const held = [...kids.keys()];
    try {
      const [fresh, children] = await Promise.all([
        options.tree(null),
        Promise.all(
          held.map((key) => {
            const entry = index[key];
            return entry === undefined
              ? Promise.resolve(null)
              : options.tree(entry.info.ref).catch(() => null);
          }),
        ),
      ]);
      if (gen !== treeGen) return;
      roots = toEntries(fresh, null);
      held.forEach((key, at) => {
        const infos = children[at];
        if (infos !== null) kids.set(key, toEntries(infos, key));
      });
      dropUnreachable();
      for (const key of [...expanded]) if (index[key] === undefined) expanded.delete(key);
      if (selectedKey !== null && index[selectedKey] === undefined) clearNode();
    } catch (error) {
      if (gen === treeGen) report(error);
    }
  }

  /** Forgets the children of a node that is no longer in the tree. */
  function dropUnreachable() {
    const reached: string[] = [];
    const visit = (list: readonly TreeEntry[]) => {
      for (const entry of list) {
        const children = kids.get(entry.key);
        if (children === undefined) continue;
        reached.push(entry.key);
        visit(children);
      }
    };
    visit(roots ?? []);
    for (const key of [...kids.keys()]) if (!reached.includes(key)) kids.delete(key);
  }

  // ---- table

  let sort = $state.raw<RowSort>(DEFAULT_SORT);
  let total = $state(0);
  /** The pages held, by page number: rows `[page * PAGE_SIZE, ...)` of the node in the current sort. */
  const pages = new SvelteMap<number, readonly FileRow[]>();
  let expansions = $state.raw<readonly Expansion[]>([]);
  let selectedRowId = $state<string | null>(null);
  /** Bumps when the node or the sort changes, or the pages are asked for again: older replies are dropped. */
  let dataGen = 0;
  /** Bumps when the node or the sort changes: a file opened under the old one is not opened. */
  let viewGen = 0;
  /** Pages asked for and not yet back, by `dataGen`'s current value. */
  const inflight = new SvelteSet<number>();
  const opening = new SvelteSet<string>();
  /** When each page was last on screen, for the least recently used to go. */
  const used = new SvelteMap<number, number>();
  let clock = 0;
  /** The files on screen, as indexes among the node's files. */
  let lastRange: readonly [start: number, end: number] | null = null;
  /** Which way the screen last moved: the pages beyond that edge are the ones to have ready. */
  let heading: 1 | -1 = 1;

  const blocks = $derived.by(() => {
    let added = 0;
    return expansions.map((expansion): Block => {
      const start = expansion.fileIndex + added;
      added += expansion.subtunes.length;
      return { expansion, start, after: added };
    });
  });

  const rowCount = $derived(total + (blocks.at(-1)?.after ?? 0));
  const resetKey = $derived(`${selectedKey ?? ''}|${sort.column}|${sort.direction}`);

  /** Where a visible index falls: a file by its index among the node's files, and which subtune of it, 0 for the file itself. */
  function locate(visible: number): { file: number; subtune: number; block: Block | null } {
    let found: Block | null = null;
    for (const block of blocks) {
      if (block.start > visible) break;
      found = block;
    }
    if (found === null) return { file: visible, subtune: 0, block: null };
    const size = found.expansion.subtunes.length;
    if (visible <= found.start + size) {
      return { file: found.expansion.fileIndex, subtune: visible - found.start, block: found };
    }
    return { file: visible - found.after, subtune: 0, block: null };
  }

  function fileAt(position: number): FileRow | null {
    return pages.get(Math.floor(position / PAGE_SIZE))?.[position % PAGE_SIZE] ?? null;
  }

  function findFile(rowKey: string): { file: FileRow; position: number } | null {
    for (const [page, rows] of pages) {
      const at = rows.findIndex((row) => row.rowKey === rowKey);
      if (at >= 0) return { file: rows[at], position: page * PAGE_SIZE + at };
    }
    return null;
  }

  function rowAt(visible: number): TableEntry | null {
    const at = locate(visible);
    const file = fileAt(at.file);
    if (file === null) return null;
    if (at.subtune === 0) {
      const subtuneCount = at.block === null ? 0 : at.block.expansion.subtunes.length;
      return { kind: 'file', id: file.rowKey, file, subtuneCount };
    }
    const subtune = at.block?.expansion.subtunes[at.subtune - 1];
    if (subtune === undefined) return null;
    return { kind: 'subtune', id: `${file.rowKey}#${subtune.subtune}`, file, subtune };
  }

  /** Starts the table over for the current node and sort: nothing held, the first page asked for. */
  function resetTable() {
    dataGen++;
    viewGen++;
    inflight.clear();
    opening.clear();
    used.clear();
    lastRange = null;
    heading = 1;
    pages.clear();
    expansions = [];
    total = selectedEntry?.info.count ?? 0;
    if (selectedRef !== null) void fetchPage(0);
  }

  function evict() {
    while (pages.size > MAX_PAGES) {
      let oldest: number | null = null;
      for (const page of pages.keys()) {
        if (oldest === null || (used.get(page) ?? 0) < (used.get(oldest) ?? 0)) oldest = page;
      }
      if (oldest === null) return;
      pages.delete(oldest);
      used.delete(oldest);
    }
  }

  /**
   * A page that landed says where the open files really are: one found in it is placed by it, and one
   * that should be in it and is not has gone.
   */
  function settleExpansions(page: number, rows: readonly FileRow[]) {
    if (expansions.length === 0) return;
    const base = page * PAGE_SIZE;
    let changed = false;
    const settled: Expansion[] = [];
    for (const expansion of expansions) {
      const at = rows.findIndex((row) => row.rowKey === expansion.rowKey);
      const position = base + at;
      if (at < 0) {
        if (expansion.fileIndex >= base && expansion.fileIndex < base + PAGE_SIZE) changed = true;
        else settled.push(expansion);
      } else {
        if (position !== expansion.fileIndex) changed = true;
        settled.push(
          position === expansion.fileIndex ? expansion : { ...expansion, fileIndex: position },
        );
      }
    }
    if (changed) expansions = settled.sort((a, b) => a.fileIndex - b.fileIndex);
  }

  function putPage(page: number, reply: RowsPage) {
    total = reply.total;
    used.set(page, ++clock);
    pages.set(page, reply.rows);
    evict();
    settleExpansions(page, reply.rows);
  }

  async function fetchPage(page: number) {
    if (selectedRef === null || pages.has(page) || inflight.has(page)) return;
    const gen = dataGen;
    inflight.add(page);
    try {
      const reply = await options.rows({
        node: selectedRef,
        search: null,
        sort,
        offset: page * PAGE_SIZE,
        limit: PAGE_SIZE,
      });
      if (gen === dataGen) putPage(page, reply);
    } catch (error) {
      if (gen === dataGen) report(error);
    } finally {
      if (gen === dataGen) inflight.delete(page);
    }
  }

  function range(start: number, end: number) {
    if (selectedRef === null || end <= start) return;
    const first = locate(start).file;
    const last = Math.min(locate(end - 1).file, Math.max(first, total - 1));
    if (lastRange !== null && first !== lastRange[0]) heading = first > lastRange[0] ? 1 : -1;
    lastRange = [first, last + 1];
    fetchWanted();
  }

  /** The pages the screen shows, or the first one before it has said. */
  function wantedPages(): number[] {
    if (lastRange === null) return [0];
    return pagesOf(lastRange[0], lastRange[1]);
  }

  /** The pages holding rows `[from, to)`. */
  function pagesOf(from: number, to: number): number[] {
    const pages: number[] = [];
    for (let page = Math.floor(from / PAGE_SIZE); page * PAGE_SIZE < to; page++) pages.push(page);
    return pages;
  }

  /** The pages beyond the edge the screen is heading to, as far as the node goes, that it does not show. */
  function lookaheadPages(): number[] {
    if (lastRange === null) return [];
    const [from, to] =
      heading === 1
        ? [lastRange[1], Math.min(total, lastRange[1] + LOOKAHEAD_ROWS)]
        : [Math.max(0, lastRange[0] - LOOKAHEAD_ROWS), lastRange[0]];
    const shown = wantedPages();
    return pagesOf(from, to).filter((page) => !shown.includes(page));
  }

  /** Asks for the pages on screen first, then those beyond it; the ones on screen stay the longest. */
  function fetchWanted() {
    const shown = wantedPages();
    const ahead = lookaheadPages();
    for (const page of [...ahead, ...shown]) used.set(page, ++clock);
    for (const page of [...shown, ...ahead]) void fetchPage(page);
  }

  /**
   * Asks again for the pages on screen and the open files' subtunes, and swaps them in at once, so
   * the rows stay as they were until the new ones are there. Scroll and selection are not touched.
   */
  async function refreshTable() {
    if (selectedRef === null) return;
    const node = selectedRef;
    const order = sort;
    const gen = ++dataGen;
    inflight.clear();
    const wanted = wantedPages();
    const open = expansions;
    try {
      const [replies, subtunes] = await Promise.all([
        Promise.all(
          wanted.map((page) =>
            options
              .rows({
                node,
                search: null,
                sort: order,
                offset: page * PAGE_SIZE,
                limit: PAGE_SIZE,
              })
              .catch((error: unknown) => {
                if (gen === dataGen) report(error);
                return null;
              }),
          ),
        ),
        Promise.all(open.map((expansion) => options.subtunes(expansion.sidHash).catch(() => null))),
      ]);
      if (gen !== dataGen) return;
      const answered = replies.flatMap((reply, at) =>
        reply === null ? [] : [[wanted[at], reply] as const],
      );
      if (answered.length > 0) {
        total = answered[0][1].total;
        pages.clear();
        used.clear();
        for (const [page, reply] of answered) {
          pages.set(page, reply.rows);
          used.set(page, ++clock);
        }
      }
      expansions = expansions
        .map((expansion) => {
          const renewed = subtunes[open.findIndex((held) => held.rowKey === expansion.rowKey)];
          return renewed === null || renewed === undefined
            ? expansion
            : { ...expansion, subtunes: renewed };
        })
        .filter((expansion) => expansion.subtunes.length > 0);
      for (const [page, reply] of answered) settleExpansions(page, reply.rows);
      fetchWanted();
    } catch (error) {
      if (gen === dataGen) report(error);
    }
  }

  function sortBy(column: ColumnId) {
    sort =
      sort.column === column
        ? { column, direction: sort.direction === 'ascending' ? 'descending' : 'ascending' }
        : { column, direction: 'ascending' };
    resetTable();
  }

  async function toggleRow(id: string, open: boolean) {
    const found = findFile(id);
    if (found === null) return;
    if (!open) {
      expansions = expansions.filter((expansion) => expansion.rowKey !== id);
      return;
    }
    if (found.file.subtunes <= 1 || opening.has(id)) return;
    if (expansions.some((expansion) => expansion.rowKey === id)) return;
    const gen = viewGen;
    opening.add(id);
    try {
      const subtunes = await options.subtunes(found.file.sidHash);
      if (gen !== viewGen) return;
      const now = findFile(id);
      if (now === null || subtunes.length === 0) return;
      expansions = [
        ...expansions,
        { rowKey: id, sidHash: now.file.sidHash, fileIndex: now.position, subtunes },
      ].sort((a, b) => a.fileIndex - b.fileIndex);
    } catch (error) {
      if (gen === viewGen) report(error);
    } finally {
      if (gen === viewGen) opening.delete(id);
    }
  }

  function selectRow(id: string) {
    const mark = id.lastIndexOf('#');
    const found = findFile(mark < 0 ? id : id.slice(0, mark));
    if (found === null) return;
    let subtune: SubtuneRow | null = null;
    if (mark >= 0) {
      const number = Number(id.slice(mark + 1));
      const open = expansions.find((expansion) => expansion.rowKey === found.file.rowKey);
      subtune = open?.subtunes.find((candidate) => candidate.subtune === number) ?? null;
      if (subtune === null) return;
    }
    selectedRowId = id;
    options.select(selectionOf(found.file, subtune));
  }

  // ---- life

  let started = false;
  let refreshing = false;
  let again = false;

  /** One refresh at a time: a revision that lands during one asks for a single further pass. */
  async function refresh() {
    if (refreshing) {
      again = true;
      return;
    }
    refreshing = true;
    try {
      do {
        again = false;
        await Promise.all([refreshTree(), refreshTable()]);
      } while (again);
    } finally {
      refreshing = false;
    }
  }

  function drop() {
    started = false;
    treeGen++;
    loadingKids.clear();
    roots = null;
    kids.clear();
    expanded.clear();
    clearNode();
  }

  $effect(() => {
    const on = enabled;
    void revision;
    untrack(() => {
      if (!on) {
        if (started) drop();
        return;
      }
      started = true;
      void refresh();
    });
  });

  // A grouping or column that is switched off takes the node or the sort that stood on it.
  $effect(() => {
    const [on, shown] = [groupings, columns];
    untrack(() => {
      const grouping = selectedRef?.grouping;
      if (grouping !== undefined && grouping !== 'all' && !on[grouping]) clearNode();
      if (!shown[sort.column]) {
        sort = DEFAULT_SORT;
        resetTable();
      }
    });
  });

  return {
    get treeItems() {
      return treeItems;
    },
    get selectedKey() {
      return selectedKey;
    },
    get trail() {
      return trail;
    },
    get count() {
      return selectedEntry?.info.count ?? null;
    },
    get rowCount() {
      return rowCount;
    },
    get sort() {
      return sort;
    },
    get resetKey() {
      return resetKey;
    },
    get selectedRowId() {
      return selectedRowId;
    },
    selectNode,
    toggleNode,
    rowAt,
    range,
    sortBy,
    toggleRow: (id, open) => void toggleRow(id, open),
    selectRow,
  };
}

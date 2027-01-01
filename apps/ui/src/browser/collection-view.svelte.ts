import { untrack } from 'svelte';
import { SvelteMap, SvelteSet } from 'svelte/reactivity';
import {
  ALL_LABEL,
  ALL_NODE,
  GROUPING_LABELS,
  nodeKey,
  parseSearch,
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
import { createCollectionTree, type TreeItem } from './collection-tree.svelte.js';

export type { TreeItem };

/** Rows per request. */
export const PAGE_SIZE = 200;
/** Pages kept for the current node and sort; the least recently used goes first. */
const MAX_PAGES = 8;
/** Rows asked for beyond the edge of the screen the scroll is heading to, so it finds that page already there. */
const LOOKAHEAD_ROWS = PAGE_SIZE;
export const DEFAULT_SORT: RowSort = { column: 'title', direction: 'ascending' };
/** How long typing must pause before a search is asked for. */
export const SEARCH_PAUSE_MS = 100; // tuned by feel
/** What `parseSearch` makes of a text with no word in it, as the terms are compared. */
const NO_TERMS = JSON.stringify(null);

/** The collection queries as `AppCore` answers them, handed over as plain callbacks. */
export interface CollectionQueries {
  tree(node: NodeRef | null, search: string | null): Promise<readonly TreeNodeInfo[]>;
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
  /** All when nothing else is chosen. */
  readonly selectedKey: string;
  /** The grouping's label, then each node's label from the grouping down to the selection. */
  readonly trail: readonly string[];
  /** The number of files in the table: matches in the chosen node, or the node's own count. */
  readonly count: number | null;
  /** What is in the box, at once. */
  readonly searchText: string;
  /** What the table shows is a search: its text, matches in all, and whether they have only some of the words. Null when browsing. */
  readonly found: {
    readonly text: string;
    readonly total: number;
    readonly partial: boolean;
  } | null;
  /** The last search asked for could not be run, and no other attempt has started since. */
  readonly searchFailed: boolean;
  /** Rows to show: the node's total plus every open file's subtunes. */
  readonly rowCount: number;
  /** Null is best match, which only a search has. */
  readonly sort: RowSort | null;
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
  /** Takes each edit of the box. */
  search(text: string): void;
  /**
   * Resolves true when the table shows what is typed, or could not be asked for it; a waiting pause
   * is cut short. Resolves false as soon as the box is edited again.
   */
  settled(): Promise<boolean>;
  toggleRow(id: string, open: boolean): void;
  selectRow(id: string): void;
  /** The tune of a row, by its id; null while no row held has that id. */
  selectionAt(id: string): TuneSelection | null;
  /** Opens or closes the selected row, when that is a file with subtunes. */
  toggleSelected(open: boolean): void;
}

/** A node the table can stand on, with its ref as storage returned it. */
interface Chosen {
  readonly key: string;
  readonly ref: NodeRef;
}

/** A table asked for and not yet on screen. It is asked with the current search. */
interface Target extends Chosen {
  readonly sort: RowSort | null;
}

/** Where browsing was when a search started, to go back to. */
interface Remembered {
  node: Chosen;
  sort: RowSort;
  readonly open: Set<string>;
  /** The nodes whose children lead to the open ones and the chosen one. */
  readonly wanted: readonly string[];
}

const ALL: Chosen = { key: nodeKey(ALL_NODE), ref: ALL_NODE };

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

function selectionOf(file: FileRow, subtune: SubtuneRow | null): TuneSelection {
  return {
    sidHash: file.sidHash,
    subtune: subtune === null ? null : subtune.subtune,
    startSubtune: file.startSubtune,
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
 * The Browser's state over the collection: the Browse tree, the selected node, the search and the
 * table's pages, sort and open files. It asks storage through the callbacks it is given and holds no
 * core.
 *
 * Every tree and table question on its way carries the same search, since storage gives a search up
 * when another text arrives.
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

  function report(error: unknown) {
    options.onerror?.(error);
  }

  // ---- search

  let searchText = $state('');
  /** `parseSearch` of the last edit, to tell an edit that leaves the same terms. */
  let terms = NO_TERMS;
  /** The search every question carries; null while browsing. */
  let query: string | null = null;
  /** The search the table shows. */
  let shown = $state.raw<{ readonly text: string; readonly partial: boolean } | null>(null);
  let searchFailed = $state(false);
  /** The table being asked for, while the one on screen is of another search. */
  let pending: Target | null = null;
  /** Whether `pending` is on its way: not once it failed, or an edit dropped it. */
  let asking = false;
  /** Whether the collection changed while `pending` was on its way. */
  let stale = false;
  /** Bumps when the replies for `pending` are to be ignored. */
  let turn = 0;
  let pause: ReturnType<typeof setTimeout> | undefined;
  let before: Remembered | null = null;
  /** The `settled` calls not yet answered. */
  const waiting: ((unedited: boolean) => void)[] = [];

  // ---- tree

  const tree = createCollectionTree({
    tree: (node, search) => options.tree(node, search),
    search: () => query,
    shows: (grouping) => groupings[grouping],
    onerror: report,
  });
  let selectedKey = $state(ALL.key);
  /** The selected node's ref as storage returned it. */
  let selectedRef: NodeRef = ALL.ref;

  const selectedEntry = $derived(tree.node(selectedKey) ?? null);

  const trail = $derived.by(() => {
    const labels: string[] = [];
    for (let entry = tree.node(selectedKey); entry !== undefined;) {
      // A grouping's root stands for the grouping, whose label leads the trail.
      if (entry.info.ref.path.length > 0) labels.unshift(entry.info.label);
      entry = entry.parentKey === null ? undefined : tree.node(entry.parentKey);
    }
    const { grouping } = selectedRef;
    return [grouping === 'all' ? ALL_LABEL : GROUPING_LABELS[grouping], ...labels];
  });

  const found = $derived(
    shown === null
      ? null
      : {
          text: shown.text,
          total: tree.node(ALL.key)?.info.count ?? 0,
          partial: shown.partial,
        },
  );

  function toggleNode(key: string, open: boolean) {
    tree.toggle(key, open);
    // What is being put back follows what is opened and closed meanwhile.
    if (query !== null || before === null) return;
    if (tree.open.has(key)) before.open.add(key);
    else before.open.delete(key);
  }

  function choose(node: Chosen) {
    selectedKey = node.key;
    selectedRef = node.ref;
  }

  function selectNode(key: string) {
    const entry = tree.node(key);
    if (entry === undefined) return;
    if (pending !== null) {
      if (key !== pending.key) askAgain({ ...pending, key, ref: entry.info.ref });
      return;
    }
    if (key === selectedKey) return;
    choose({ key, ref: entry.info.ref });
    resetTable();
  }

  /**
   * Asks for the tree and for the chosen node's children as they are now, and swaps them in. A
   * selected node that is gone from its parent gives All.
   */
  async function refreshTree() {
    const gen = turn;
    try {
      const fetched = await tree.fetch(tree.wayDown(tree.open, selectedKey));
      if (gen !== turn) return;
      tree.put(fetched);
      if (selectedKey !== ALL.key && tree.node(selectedKey) === undefined) {
        choose(ALL);
        resetTable();
      }
    } catch (error) {
      if (gen === turn) report(error);
    }
  }

  // ---- table

  let sort = $state.raw<RowSort | null>(DEFAULT_SORT);
  /** How many times the table has started over. */
  let starts = $state(0);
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

  /** Drops the rows held and what is on its way for them, and sends the view back to the top. */
  function startOver() {
    dataGen++;
    viewGen++;
    starts++;
    inflight.clear();
    opening.clear();
    used.clear();
    lastRange = null;
    heading = 1;
    pages.clear();
    expansions = [];
  }

  /** Starts the table over for the current node and sort: nothing held, the first page asked for. */
  function resetTable() {
    startOver();
    total = selectedEntry?.info.count ?? 0;
    void fetchPage(0);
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
    // While another search is on its way, the rows on screen cannot be added to.
    if (!enabled || pending !== null || pages.has(page) || inflight.has(page)) return;
    const gen = dataGen;
    inflight.add(page);
    try {
      const reply = await options.rows({
        node: selectedRef,
        search: query,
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
    if (end <= start) return;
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
    const node = selectedRef;
    const search = query;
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
                search,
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
        if (shown !== null) shown = { text: shown.text, partial: answered[0][1].partial };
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
    const from = pending === null ? sort : pending.sort;
    const next: RowSort =
      from?.column === column && from.direction === 'ascending'
        ? { column, direction: 'descending' }
        : { column, direction: 'ascending' };
    if (pending !== null) {
      askAgain({ ...pending, sort: next });
      return;
    }
    sort = next;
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

  function selectionAt(id: string): TuneSelection | null {
    const mark = id.lastIndexOf('#');
    const found = findFile(mark < 0 ? id : id.slice(0, mark));
    if (found === null) return null;
    if (mark < 0) return selectionOf(found.file, null);
    const number = Number(id.slice(mark + 1));
    const open = expansions.find((expansion) => expansion.rowKey === found.file.rowKey);
    const subtune = open?.subtunes.find((candidate) => candidate.subtune === number);
    return subtune === undefined ? null : selectionOf(found.file, subtune);
  }

  function selectRow(id: string) {
    const selection = selectionAt(id);
    if (selection === null) return;
    selectedRowId = id;
    options.select(selection);
  }

  // ---- asking for another search

  /** Ignores every tree and table reply still on its way, and forgets that a search failed. */
  function dropReplies() {
    searchFailed = false;
    turn++;
    dataGen++;
    asking = false;
    inflight.clear();
    tree.forget();
  }

  /**
   * Asks for the tree and the first page of `target` with the current search, and only when both are
   * here puts them on screen. A chosen node that is gone, or has no match, gives All.
   */
  async function turnOver(target: Target) {
    dropReplies();
    pending = target;
    asking = true;
    stale = false;
    const gen = turn;
    const search = query;
    const restore = search === null ? before : null;
    const wanted = [
      ...(restore?.wanted ?? []),
      ...tree.wayDown(restore?.open ?? tree.open, target.key),
    ];
    const firstPage = (node: NodeRef) =>
      options.rows({ node, search, sort: target.sort, offset: 0, limit: PAGE_SIZE });
    try {
      const [fetched, first] = await Promise.all([
        tree.fetch(wanted),
        // Storage refuses a node that has gone: held until the tree says whether that is why.
        firstPage(target.ref).catch((error: unknown) => ({ error })),
      ]);
      if (gen !== turn) return;
      let reply = first;
      let node: Chosen = target;
      const lost =
        !fetched.has(target.key) || (search !== null && 'total' in reply && reply.total === 0);
      if (target.key !== ALL.key && lost) {
        node = ALL;
        reply = await firstPage(ALL.ref);
        if (gen !== turn) return;
      } else if ('error' in reply) {
        throw reply.error;
      }
      pending = null;
      asking = false;
      if (restore !== null) {
        tree.reopen(restore.open);
        before = null;
      }
      tree.put(fetched);
      choose(node);
      sort = target.sort;
      startOver();
      shown = search === null ? null : { text: search, partial: reply.partial };
      putPage(0, reply);
      if (stale) void refresh();
    } catch (error) {
      if (gen !== turn) return;
      asking = false;
      searchFailed = search !== null;
      report(error);
    }
    release();
  }

  /** Changes what is being asked for. An edit still waiting out its pause takes the change with it. */
  function askAgain(target: Target) {
    if (!asking && pause !== undefined) pending = target;
    else void turnOver(target);
  }

  function stopPause() {
    clearTimeout(pause);
    pause = undefined;
  }

  /** Asks for what is typed, now that typing has paused. */
  function askTyped() {
    stopPause();
    const starting = query === null;
    if (starting) {
      if (before === null) {
        before = {
          node: { key: selectedKey, ref: selectedRef },
          sort: sort ?? DEFAULT_SORT,
          open: new SvelteSet(tree.open),
          wanted: tree.wayDown(tree.open, selectedKey),
        };
      } else if (pending !== null) {
        // Still on the way back: what was to be put back, with what was chosen meanwhile.
        before.node = { key: pending.key, ref: pending.ref };
        before.sort = pending.sort ?? DEFAULT_SORT;
      }
    }
    const node = starting ? ALL : (pending ?? { key: selectedKey, ref: selectedRef });
    query = searchText;
    void turnOver({ key: node.key, ref: node.ref, sort: null });
  }

  /** Goes back to browsing as it was left, with no pause. */
  function browse() {
    stopPause();
    if (query !== null && before !== null) {
      query = null;
      void turnOver({ ...before.node, sort: before.sort });
    }
    release();
  }

  function search(text: string) {
    if (!enabled) return;
    answerWaiting(false);
    searchText = text;
    const parsed = parseSearch(text);
    const next = JSON.stringify(parsed);
    // After a failure any edit tries again, as the notice asks.
    if (next === terms && !searchFailed) return;
    terms = next;
    if (parsed === null) {
      browse();
      return;
    }
    if (query !== null) dropReplies();
    stopPause();
    pause = setTimeout(askTyped, SEARCH_PAUSE_MS);
  }

  function answerWaiting(unedited: boolean) {
    for (const done of waiting.splice(0)) done(unedited);
  }

  /** Answers those waiting, once nothing is waiting out a pause or on its way. */
  function release() {
    if (pause !== undefined || asking) return;
    answerWaiting(true);
  }

  function settled(): Promise<boolean> {
    if (pause !== undefined) askTyped();
    return new Promise((resolve) => {
      waiting.push(resolve);
      release();
    });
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
        // A search on its way sees to the screen itself.
        if (pending !== null) break;
        await Promise.all([refreshTree(), refreshTable()]);
      } while (again);
    } finally {
      refreshing = false;
    }
  }

  function collectionChanged() {
    if (pending === null) void refresh();
    // Left to land first: asking afresh on every change of a long read would never show it.
    else if (asking) stale = true;
    else if (pause === undefined) void turnOver(pending);
  }

  function drop() {
    started = false;
    stopPause();
    dropReplies();
    sort = before?.sort ?? sort ?? DEFAULT_SORT;
    searchText = '';
    terms = NO_TERMS;
    query = null;
    shown = null;
    pending = null;
    before = null;
    tree.clear();
    choose(ALL);
    startOver();
    total = 0;
    release();
  }

  $effect(() => () => stopPause());

  $effect(() => {
    const on = enabled;
    void revision;
    untrack(() => {
      if (!on) {
        if (started) drop();
        return;
      }
      started = true;
      collectionChanged();
    });
  });

  // A grouping or column that is switched off takes the node or the sort that stood on it.
  $effect(() => {
    const [on, columnsOn] = [groupings, columns];
    untrack(() => {
      const off = ({ grouping }: NodeRef) => grouping !== 'all' && !on[grouping];
      const hidden = (order: RowSort | null) => order !== null && !columnsOn[order.column];
      const fallback = query === null ? DEFAULT_SORT : null;
      if (before !== null) {
        if (off(before.node.ref)) before.node = ALL;
        if (hidden(before.sort)) before.sort = DEFAULT_SORT;
      }
      if (pending !== null) {
        const lost = off(pending.ref);
        const unsorted = hidden(pending.sort);
        if (!lost && !unsorted) return;
        askAgain({
          ...(lost ? ALL : pending),
          sort: unsorted ? fallback : pending.sort,
        });
        return;
      }
      const lost = off(selectedRef);
      const unsorted = hidden(sort);
      if (lost) choose(ALL);
      if (unsorted) sort = fallback;
      if (lost || unsorted) resetTable();
    });
  });

  return {
    get treeItems() {
      return tree.items;
    },
    get selectedKey() {
      return selectedKey;
    },
    get trail() {
      return trail;
    },
    get count() {
      return shown === null ? (selectedEntry?.info.count ?? null) : total;
    },
    get searchText() {
      return searchText;
    },
    get found() {
      return found;
    },
    get searchFailed() {
      return searchFailed;
    },
    get rowCount() {
      return rowCount;
    },
    get sort() {
      return sort;
    },
    get resetKey() {
      return String(starts);
    },
    get selectedRowId() {
      return selectedRowId;
    },
    selectNode,
    toggleNode,
    rowAt,
    range,
    sortBy,
    search,
    settled,
    toggleRow: (id, open) => void toggleRow(id, open),
    selectRow,
    selectionAt,
    toggleSelected(open) {
      if (selectedRowId !== null) void toggleRow(selectedRowId, open);
    },
  };
}

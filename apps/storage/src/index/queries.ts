import type { DatabaseSync, StatementSync } from 'node:sqlite';
import {
  ALL_LABEL,
  ALL_NODE,
  COLUMNS,
  GROUPING_LABELS,
  parseSearch,
  type ColumnId,
  type FileRow,
  type NodeRef,
  type RowSort,
  type RowsPage,
  type RowsQuery,
  type SubtuneRow,
  type TreeNodeInfo,
} from '@live-sid/core';
import {
  BUCKET_ORDER,
  groupOf,
  GROUPINGS,
  known,
  memberBit,
  startFirst,
  yearText,
  type Grouping,
} from './groupings.js';
import { GROUPING_ROOT, MEMBER_KEY, TOP_LEVEL } from './index-store.js';
import {
  createSearcher,
  ITEMS_PER_ASK,
  SearchAbandoned,
  type NodeFilter,
  type SearchResult,
} from '../search/searcher.js';

/** Rows of a search's page built between two asks of `abandoned`: a whole page takes tens of ms. */
const ROWS_PER_STEP = 20;

export interface QueriesOptions {
  /**
   * A node with more members than this has its pages read off the tunes' sort index; a smaller one
   * is joined to its tunes and sorted whole. For a node whose members the scan has to look up one by
   * one in the member table: default 8000, where the two cost the same.
   */
  readonly scanFrom?: number;
  /** The same, for a node whose members the scan can tell from the index entry alone: default 1000. */
  readonly cheapScanFrom?: number;
  /**
   * A page this close to either end of a large Sources node is read with its places joined in, which
   * sorts every row the scan passes: exact when a tune has two places in the node, but dearer the
   * deeper the page. Default 2000.
   */
  readonly nearEnd?: number;
  /**
   * For a search: at most this many tunes are looked up and sorted from their own rows rather than
   * picked out of a pass over every tune. Default 1000.
   */
  readonly smallResult?: number;
  /**
   * Asked between the steps of a search; true throws `SearchAbandoned`. No step is bounded: on HVSC's
   * 61,722 tunes `bench-library.mjs` measured up to 18 ms, and 37 ms on a busy machine.
   */
  readonly abandoned?: () => boolean;
  /** What a search's result is kept by; see `SearcherOptions`. Default every change to `db`. */
  readonly resultState?: () => string | number;
}

export interface Queries {
  /**
   * The children of `node`, in display order; `null` is All, the grouping roots, then one node per
   * source. With a search, counts are of its matches: every root and source is listed, at 0 too,
   * and beneath a node only the children with a match. Throws for a node that is not there or a
   * malformed search.
   */
  tree(node: NodeRef | null, search: string | null): readonly TreeNodeInfo[];
  /**
   * One sorted page of a node's rows, and the node's total; with a search, of its matches. A node
   * with none has a total of 0. Throws for a node that is not there or a malformed query.
   */
  rows(query: RowsQuery): RowsPage;
  /** One row per subtune, 1 to N; empty for a tune that is not there. */
  subtunes(sidHash: string): readonly SubtuneRow[];
}

const DEFAULT_SCAN_FROM = 8000;
const DEFAULT_CHEAP_SCAN_FROM = 1000;
const DEFAULT_NEAR_END = 2000;

const isSearch = (value: unknown): value is string | null =>
  value === null || typeof value === 'string';

const blankAsMissing = (column: string): string => `NULLIF(t.${column}, '')`;
const unknownAsMissing = (column: string): string => `NULLIF(NULLIF(t.${column}, ''), 'unknown')`;

/**
 * Each column's sort key over a `tunes` row aliased `t`. A blank key sorts as missing, like NULL; the
 * expressions are the ones the `tunes_by_*` indexes are built on, so they must match them.
 */
const KEYS: Readonly<Record<ColumnId, string>> = {
  title: blankAsMissing('sk_title'),
  composer: blankAsMissing('sk_composer'),
  artist: blankAsMissing('sk_artist'),
  year: blankAsMissing('sk_year'),
  group: blankAsMissing('sk_group'),
  folder: blankAsMissing('sk_folder'),
  length: 't.sk_length',
  bpm: 't.sk_bpm',
  key: 't.sk_key',
  chip: unknownAsMissing('sk_chip'),
  clock: unknownAsMissing('sk_clock'),
  subtunes: 't.sk_subtunes',
  sids: 't.sk_sids',
};

/** Groupings whose nodes have none beneath them, so their children need no look for grandchildren. */
const FLAT: ReadonlySet<Grouping> = new Set([
  'composers',
  'groups',
  'years',
  'bpm',
  'key',
  'length',
  'chip',
]);

/** What a row reads for a composer, artist or song title that is not known. */
const UNKNOWN_LABEL = 'Unknown';

/**
 * The artists as one text: each once, in the order given, blank ones left out, and any `<?>` among
 * them read as a single `Unknown` at the end.
 */
function artistList(artists: readonly string[]): string {
  const names = new Set<string>();
  let unknown = false;
  for (const artist of artists) {
    const name = known(artist);
    if (name !== null) names.add(name);
    else if (artist.trim() !== '') unknown = true;
  }
  if (unknown) names.add(UNKNOWN_LABEL);
  return [...names].join(' / ');
}

const text = (value: unknown): string => String(value ?? '');
const maybeNumber = (value: unknown): number | null =>
  value === null || value === undefined ? null : Number(value);
const compare = <T extends string | number>(a: T, b: T): number => (a < b ? -1 : a > b ? 1 : 0);

interface Position {
  readonly id: number;
  readonly count: number;
}

/** The position of an empty node that has no row. No node has id 0: as a parent it is the top level. */
const NO_ROW: Position = { id: 0, count: 0 };

/**
 * One row of a page, as the row statement takes it: the tune's hash, the place (0 when not known),
 * and, for a place not known, the node to take the tune's first place in (0 for its first place read).
 */
type Entry = readonly [hash: string, place: number, node: number];

/** The key a node's children order by, then by value; a grouping's children all have the same type of key. */
function childKey(grouping: Grouping, value: string, label: string): string | number {
  const order = BUCKET_ORDER[grouping];
  if (order !== undefined) {
    const rank = order.indexOf(value);
    return rank < 0 ? order.length : rank;
  }
  if (grouping === 'years') return value;
  return label.toLowerCase();
}

const CHIP_MODELS: Readonly<Record<string, FileRow['chipModel']>> = {
  mos6581: '6581',
  mos8580: '8580',
  any: 'any',
};
const CLOCKS: Readonly<Record<string, FileRow['clock']>> = { pal: 'pal', ntsc: 'ntsc', any: 'any' };

/** The tree, row and subtune queries over the collection index on `db`. */
export function createQueries(db: DatabaseSync, options: QueriesOptions = {}): Queries {
  const scanFrom = options.scanFrom ?? DEFAULT_SCAN_FROM;
  const cheapScanFrom = options.cheapScanFrom ?? DEFAULT_CHEAP_SCAN_FROM;
  const nearEnd = options.nearEnd ?? DEFAULT_NEAR_END;
  const groupingSet: ReadonlySet<string> = new Set(GROUPINGS);
  const columnSet: ReadonlySet<string> = new Set(COLUMNS);

  const statements = new Map<string, StatementSync>();
  const prepare = (sql: string): StatementSync => {
    let statement = statements.get(sql);
    if (statement === undefined) {
      statement = db.prepare(sql);
      statements.set(sql, statement);
    }
    return statement;
  };

  const selectNode = db.prepare(
    'SELECT id, count FROM index_nodes WHERE grouping = ? AND parent = ? AND value = ?',
  );
  const selectChildren = db.prepare(
    'SELECT id, value, label, count, 0 AS has_children FROM index_nodes WHERE grouping = ? AND parent = ?',
  );
  const selectChildrenWithChildren = db.prepare(
    `SELECT n.id, n.value, n.label, n.count,
       EXISTS (SELECT 1 FROM index_nodes c WHERE c.grouping = n.grouping AND c.parent = n.id) AS has_children
     FROM index_nodes n WHERE n.grouping = ? AND n.parent = ?`,
  );
  const selectAnyChild = db.prepare(
    "SELECT 1 FROM index_nodes WHERE grouping = 'sources' AND parent = ? LIMIT 1",
  );
  const selectRoots = db.prepare('SELECT grouping, count FROM index_nodes WHERE parent = ?');
  const selectTuneCount = db.prepare('SELECT COUNT(*) AS count FROM tunes');
  const selectSources = db.prepare(
    "SELECT id, name, status FROM sources WHERE status <> 'removing' ORDER BY rowid",
  );
  const selectSourceStatus = db.prepare('SELECT status FROM sources WHERE id = ?');

  const selectTune = db.prepare('SELECT * FROM tunes WHERE sid_hash = ?');
  /**
   * The row of each `Entry` of the JSON array it is given, in that order, leaving out one whose tune
   * is gone, or whose place no longer holds it: a search's page may be of an older state than the one
   * it is read in, and a place's id is given out again. The start subtune's length and scan record are
   * looked up beside the tune.
   */
  const selectRows = db.prepare(
    `SELECT t.sid_hash AS hash, t.title, t.composer, t.released, t.songs, t.start_song, t.clock,
       t.chip_model, t.sid_count, t.fm, t.readable,
       p.id AS place, p.file_name, p.path, s.name AS source,
       u.length_ms, r.bpm, r.camelot
     FROM json_each(?) j
     CROSS JOIN tunes t ON t.sid_hash = json_extract(j.value, '$[0]')
     LEFT JOIN places p ON p.id = CASE
       WHEN json_extract(j.value, '$[1]') > 0 THEN json_extract(j.value, '$[1]')
       WHEN json_extract(j.value, '$[2]') > 0 THEN
         (SELECT MIN(place) FROM index_members WHERE node = json_extract(j.value, '$[2]') AND sid_hash = t.sid_hash)
       ELSE (SELECT id FROM places WHERE sid_hash = t.sid_hash AND read_state = 'read' ORDER BY id LIMIT 1)
     END
     LEFT JOIN sources s ON s.id = p.source
     LEFT JOIN subtunes u ON u.sid_hash = t.sid_hash AND u.subtune = COALESCE(t.start_song, 1)
     LEFT JOIN scan_records r ON r.sid_hash = t.sid_hash AND r.subtune = COALESCE(t.start_song, 1)
     WHERE json_extract(j.value, '$[1]') = 0 OR p.sid_hash = t.sid_hash
     ORDER BY j.key`,
  );
  /** Equal when no two places share a hash, in any source: then no node has a tune twice. */
  const selectPlacesAreTunes = db.prepare(
    `SELECT (SELECT COUNT(*) FROM tunes) =
       (SELECT COUNT(*) FROM places INDEXED BY places_by_hash WHERE sid_hash IS NOT NULL) AS same`,
  );
  const selectDuplicate = db.prepare(
    'SELECT 1 FROM index_members WHERE node = ? GROUP BY sid_hash HAVING COUNT(*) > 1 LIMIT 1',
  );
  const selectSubtunes = db.prepare(
    'SELECT subtune, length_ms, stil_name FROM subtunes WHERE sid_hash = ? ORDER BY subtune',
  );
  const selectCovers = db.prepare(
    'SELECT subtune, song, artist FROM subtune_covers WHERE sid_hash = ? ORDER BY subtune, position',
  );
  const selectScans = db.prepare(
    'SELECT subtune, bpm, camelot FROM scan_records WHERE sid_hash = ?',
  );

  function askWhetherReplaced(): void {
    if (options.abandoned?.()) throw new SearchAbandoned();
  }

  function notANode(ref: unknown): never {
    throw new Error(`no such node: ${JSON.stringify(ref)}`);
  }

  /** A source the tree lists: one that is there and not being removed. */
  const isListedSource = (id: string): boolean => {
    const status = selectSourceStatus.get(id)?.['status'];
    return status !== undefined && status !== 'removing';
  };

  /** How many tunes All holds. */
  const tuneCount = (): number => Number(selectTuneCount.get()?.['count'] ?? 0);

  /**
   * The node a ref names: All, or a grouping's root when its path is empty, else the end of the
   * path. All, an empty grouping's root, and a listed source with nothing indexed under it, have no
   * row.
   */
  function resolve(ref: NodeRef): Position {
    if (
      typeof ref !== 'object' ||
      ref === null ||
      (ref.grouping !== 'all' && !groupingSet.has(ref.grouping)) ||
      !Array.isArray(ref.path) ||
      ref.path.some((value) => typeof value !== 'string')
    ) {
      return notANode(ref);
    }
    if (ref.grouping === 'all') {
      return ref.path.length === 0 ? { id: NO_ROW.id, count: tuneCount() } : notANode(ref);
    }
    if (ref.path.length === 0) {
      if (ref.grouping === 'sources') return notANode(ref);
      const root = selectNode.get(ref.grouping, GROUPING_ROOT, '');
      return {
        id: root === undefined ? 0 : Number(root['id']),
        count: Number(root?.['count'] ?? 0),
      };
    }
    let parent = TOP_LEVEL;
    let found = NO_ROW;
    for (const value of ref.path) {
      const row = selectNode.get(ref.grouping, parent, value);
      if (row === undefined) {
        const emptySource =
          ref.grouping === 'sources' && ref.path.length === 1 && isListedSource(value);
        return emptySource ? NO_ROW : notANode(ref);
      }
      found = { id: Number(row['id']), count: Number(row['count']) };
      parent = found.id;
    }
    return found;
  }

  // ---- tree

  const sourceIsOffline = (id: string): boolean =>
    selectSourceStatus.get(id)?.['status'] === 'offline';

  /** The search's matches under a node below the roots: by its bit when it has one. */
  function matchesIn(
    found: SearchResult,
    grouping: Grouping,
    path: readonly string[],
    id: number,
  ): number {
    const bit = memberBit(grouping, path);
    return bit === null ? found.countNode(id) : found.countBit(bit);
  }

  function tree(node: NodeRef | null, search: string | null): readonly TreeNodeInfo[] {
    if (!isSearch(search)) throw new Error(`not a search: ${JSON.stringify(search)}`);
    // Before anything else is read: it is what takes in the state of the collection.
    const found = search === null ? null : searcher.search(search);
    if (node === null) return roots(found);
    const position = resolve(node);
    if (node.grouping === 'all') return [];
    if (node.path.length > 0 && position.id === NO_ROW.id) return [];
    const parent = node.path.length === 0 ? TOP_LEVEL : position.id;
    const grouping = node.grouping as Grouping;
    const offline = grouping === 'sources' && sourceIsOffline(node.path[0]!);
    const flat = FLAT.has(grouping);
    const statement = flat ? selectChildren : selectChildrenWithChildren;
    // A search reads them a row at a time, to ask between; `for…of` closes the statement if it throws.
    const rows =
      found === null ? statement.all(grouping, parent) : statement.iterate(grouping, parent);
    const children: { sort: string | number; value: string; info: TreeNodeInfo }[] = [];
    let listed = 0;
    for (const row of rows) {
      if (found !== null && ++listed % ITEMS_PER_ASK === 0) askWhetherReplaced();
      const value = text(row['value']);
      const path = [...node.path, value];
      const id = Number(row['id']);
      const count = found === null ? Number(row['count']) : matchesIn(found, grouping, path, id);
      if (found !== null && count === 0) continue;
      const hasChildren =
        found === null ? Number(row['has_children']) === 1 : !flat && found.hasMatchBeneath(id);
      children.push({
        sort: childKey(grouping, value, text(row['label'])),
        value,
        info: {
          ref: { grouping: node.grouping, path },
          label: text(row['label']),
          count,
          hasChildren,
          offline,
        },
      });
    }
    // The sort is one step.
    if (found !== null) askWhetherReplaced();
    return children
      .sort((a, b) => compare(a.sort, b.sort) || compare(a.value, b.value))
      .map((child) => child.info);
  }

  function roots(found: SearchResult | null): TreeNodeInfo[] {
    const counts = new Map(
      selectRoots.all(GROUPING_ROOT).map((row) => [text(row['grouping']), Number(row['count'])]),
    );
    const nodes: TreeNodeInfo[] = [
      {
        ref: ALL_NODE,
        label: ALL_LABEL,
        count: found === null ? tuneCount() : found.count,
        hasChildren: false,
        offline: false,
      },
    ];
    for (const grouping of GROUPINGS) {
      if (grouping === 'sources') continue;
      const count =
        found === null ? (counts.get(grouping) ?? 0) : found.countBit(memberBit(grouping, [])!);
      nodes.push({
        ref: { grouping, path: [] },
        label: GROUPING_LABELS[grouping],
        count,
        hasChildren: count > 0,
        offline: false,
      });
    }
    for (const source of selectSources.all()) {
      const id = text(source['id']);
      const node = selectNode.get('sources', TOP_LEVEL, id);
      let count = 0;
      let hasChildren = false;
      if (node !== undefined) {
        const nodeId = Number(node['id']);
        count = found === null ? Number(node['count']) : found.countNode(nodeId);
        hasChildren =
          found === null ? selectAnyChild.get(nodeId) !== undefined : found.hasMatchBeneath(nodeId);
      }
      nodes.push({
        ref: { grouping: 'sources', path: [id] },
        label: text(source['name']),
        count,
        hasChildren,
        offline: source['status'] === 'offline',
      });
    }
    return nodes;
  }

  // ---- rows

  /** The `ORDER BY` of a page: missing keys last, then the key, title and hash, each flipped when `reversed`. */
  function orderBy(
    column: ColumnId,
    descending: boolean,
    reversed: boolean,
    withPlace: boolean,
  ): string {
    const flip = reversed ? ' DESC' : '';
    const key = KEYS[column];
    const terms = [`(${key} IS NULL)${flip}`, `${key}${descending !== reversed ? ' DESC' : ''}`];
    if (column !== 'title') terms.push(`t.sk_title${flip}`);
    terms.push(`t.sid_hash${flip}`);
    if (withPlace) terms.push(`m.place${flip}`);
    return terms.join(', ');
  }

  const sortIndex = (column: ColumnId, descending: boolean): string =>
    `tunes_by_${column}${descending ? '_desc' : ''}`;

  const searcher = createSearcher(db, {
    abandoned: options.abandoned,
    smallResult: options.smallResult,
    resultState: options.resultState,
    columnOrder: ({ column, direction }) => {
      const descending = direction === 'descending';
      return {
        index: sortIndex(column, descending),
        orderBy: orderBy(column, descending, false, false),
      };
    },
  });

  /** A node's tunes in order, from its members sorted whole. */
  function sorted(withPlace: boolean, column: ColumnId, descending: boolean): StatementSync {
    return prepare(
      `SELECT t.sid_hash AS hash${withPlace ? ', m.place AS place' : ''}
       FROM index_members m CROSS JOIN tunes t ON t.sid_hash = m.sid_hash
       WHERE m.node = ? ORDER BY ${orderBy(column, descending, false, withPlace)} LIMIT ? OFFSET ?`,
    );
  }

  /** How a scan of the sort index tells the tunes in a node: `args` fill the clause's `?`s. */
  interface Filter {
    readonly clause: string;
    readonly args: readonly (string | number)[];
  }

  /** Any node: looks the tune up in the member table, which is a seek for each tune the scan passes. */
  const probe = (node: number): Filter => ({
    clause: `EXISTS (
      SELECT 1 FROM index_members m INDEXED BY ${MEMBER_KEY}
      WHERE m.node = ? AND m.sid_hash = t.sid_hash)`,
    args: [node],
  });

  /** A root or bucket with a bit in `sk_members`: the bit is in the index entry. */
  const hasBit = (bit: number): Filter => ({ clause: '(t.sk_members & ?) <> 0', args: [bit] });

  /**
   * A Sources node of tunes with one place each: the tune's first place is under the folder, which is
   * its `sk_folder_id` being one of the folder and the folders below it. The set is small and built once.
   */
  const underFolder = (source: string, folder: string): Filter => ({
    clause:
      folder === ''
        ? 't.sk_folder_id IN (SELECT id FROM folders WHERE source = ?)'
        : `t.sk_folder_id IN (
            SELECT id FROM folders WHERE source = ? AND (path = ? OR (path >= ? AND path < ?)))`,
    args: folder === '' ? [source] : [source, folder, `${folder}/`, `${folder}0`],
  });

  /** All holds every tune, so its scan has nothing to tell apart. */
  const everyTune: Filter = { clause: '1', args: [] };

  /** A node's tunes in order, from the tunes' sort index, keeping those `filter` accepts. One row per tune. */
  function scanned(
    filter: Filter,
    column: ColumnId,
    descending: boolean,
    reversed: boolean,
  ): StatementSync {
    return prepare(
      `SELECT t.sid_hash AS hash FROM tunes t INDEXED BY ${sortIndex(column, descending)}
       WHERE ${filter.clause}
       ORDER BY ${orderBy(column, descending, reversed, false)} LIMIT ? OFFSET ?`,
    );
  }

  /** Like `scanned` for a Sources node, with a row for each place of a tune in it. */
  function scannedWithPlaces(
    column: ColumnId,
    descending: boolean,
    reversed: boolean,
  ): StatementSync {
    return prepare(
      `SELECT t.sid_hash AS hash, m.place AS place
       FROM tunes t INDEXED BY ${sortIndex(column, descending)}
       CROSS JOIN index_members m INDEXED BY ${MEMBER_KEY}
         ON m.node = ? AND m.sid_hash = t.sid_hash
       ORDER BY ${orderBy(column, descending, reversed, true)} LIMIT ? OFFSET ?`,
    );
  }

  /** True when no two places in the collection share a hash, so no tune is in a node twice. */
  const placesAreTunes = (): boolean => Number(selectPlacesAreTunes.get()?.['same']) === 1;

  /** How to read a page: the node's members sorted whole, a scan with a filter, or a scan joined to places. */
  type Plan =
    | { readonly how: 'sort' }
    | { readonly how: 'places' }
    | { readonly how: 'scan'; readonly filter: Filter; readonly via: number };
  const SORT: Plan = { how: 'sort' };

  function planOf(node: Position, ref: NodeRef, nearTheEnd: boolean): Plan {
    const { grouping, path } = ref;
    if (grouping === 'all') return { how: 'scan', filter: everyTune, via: 0 };
    if (grouping !== 'sources') {
      const bit = memberBit(grouping, path);
      if (bit !== null) {
        return node.count > cheapScanFrom ? { how: 'scan', filter: hasBit(bit), via: 0 } : SORT;
      }
      return node.count > scanFrom ? { how: 'scan', filter: probe(node.id), via: 0 } : SORT;
    }
    if (placesAreTunes()) {
      const filter = underFolder(path[0]!, path.slice(1).join('/'));
      return node.count > cheapScanFrom ? { how: 'scan', filter, via: node.id } : SORT;
    }
    if (node.count <= scanFrom) return SORT;
    if (!nearTheEnd && selectDuplicate.get(node.id) === undefined) {
      return { how: 'scan', filter: probe(node.id), via: node.id };
    }
    return { how: 'places' };
  }

  /** The rows `start` to `start + count` of the node, browsed by `sort`. */
  function entriesOf(
    node: Position,
    ref: NodeRef,
    sort: RowSort,
    start: number,
    count: number,
  ): Entry[] {
    const { column, direction } = sort;
    const descending = direction === 'descending';
    const entry = (row: Record<string, unknown>, via = 0): Entry => [
      text(row['hash']),
      Number(row['place'] ?? 0),
      via,
    ];

    // A deep page is read from whichever end is nearer, flipped, and put right way round after.
    const after = node.count - (start + count);
    const reversed = after < start;
    const skip = reversed ? after : start;
    const plan = planOf(node, ref, Math.min(start, after) <= nearEnd);
    if (plan.how === 'sort') {
      return sorted(ref.grouping === 'sources', column, descending)
        .all(node.id, count, start)
        .map((row) => entry(row));
    }
    const entries =
      plan.how === 'places'
        ? scannedWithPlaces(column, descending, reversed)
            .all(node.id, count, skip)
            .map((row) => entry(row))
        : scanned(plan.filter, column, descending, reversed)
            .all(...plan.filter.args, count, skip)
            .map((row) => entry(row, plan.via));
    return reversed ? entries.reverse() : entries;
  }

  function fileRow(row: Record<string, unknown>, sources: boolean): FileRow {
    const hash = text(row['hash']);
    const placeId = Number(row['place'] ?? 0);
    const fileName = text(row['file_name']);
    const folders = text(row['path']).split('/').slice(0, -1).join('/');
    const released = text(row['released']);
    const title = text(row['title']);
    const composer = text(row['composer']);
    const startSubtune = Number(row['start_song'] ?? 1);
    const covers = selectCovers.all(hash).map((cover) => ({
      subtune: Number(cover['subtune']),
      artist: text(cover['artist']),
    }));
    const camelot = row['camelot'];
    const readable = Number(row['readable']) === 1;
    return {
      rowKey: sources ? String(placeId) : hash,
      sidHash: hash,
      place: placeId,
      fileName,
      // An unreadable tune's stored title is the name of whichever of its files was read first.
      title: readable && known(title) !== null ? title : fileName,
      composer: known(composer) === null ? UNKNOWN_LABEL : composer,
      artist: artistList(startFirst(covers, startSubtune).map((cover) => cover.artist)),
      year: yearText(released),
      group: groupOf(released) ?? '',
      folder:
        row['source'] == null ? '' : `${text(row['source'])}${folders === '' ? '' : `/${folders}`}`,
      lengthMs: maybeNumber(row['length_ms']),
      bpm: maybeNumber(row['bpm']),
      musicalKey: camelot == null ? null : text(camelot),
      chipModel: CHIP_MODELS[text(row['chip_model'])] ?? null,
      clock: CLOCKS[text(row['clock'])] ?? null,
      subtunes: Number(row['songs'] ?? 0),
      startSubtune,
      sids: Number(row['sid_count'] ?? 0),
      fm: Number(row['fm']) === 1,
      readable,
    };
  }

  /** A column and a direction, or null for best match, which only a search has. */
  function isOrder(sort: unknown, search: string | null): boolean {
    if (sort === null) return search !== null && parseSearch(search) !== null;
    const { column, direction } = (sort ?? {}) as Partial<RowSort>;
    return (
      columnSet.has(String(column)) && (direction === 'ascending' || direction === 'descending')
    );
  }

  /** How a search tells its matches in the node apart. */
  function filterOf(node: Position, ref: NodeRef): NodeFilter {
    const { grouping, path } = ref;
    if (grouping === 'all') return { in: 'all' };
    const bit = memberBit(grouping, path);
    if (bit !== null) return { in: 'bit', bit };
    const places = grouping === 'sources';
    return { in: 'members', node: node.id, ref, count: node.count, places };
  }

  function rows(query: RowsQuery): RowsPage {
    const given = query as Partial<Record<keyof RowsQuery, unknown>> | null;
    if (
      typeof given !== 'object' ||
      given === null ||
      !isSearch(given.search) ||
      !isOrder(given.sort, given.search) ||
      !Number.isInteger(query.offset) ||
      query.offset < 0 ||
      !Number.isInteger(query.limit) ||
      query.limit < 0
    ) {
      throw new Error(`not a rows query: ${JSON.stringify(query)}`);
    }
    // Before anything else is read, as in `tree`.
    const found = query.search === null ? null : searcher.search(query.search);
    const node = resolve(query.node);
    const sources = query.node.grouping === 'sources';
    const fileRows = (entries: readonly Entry[]): FileRow[] =>
      selectRows.all(JSON.stringify(entries)).map((row) => fileRow(row, sources));

    if (found !== null) {
      const filter = filterOf(node, query.node);
      const { total, entries } = found.page(filter, query.sort, query.offset, query.limit);
      const built: FileRow[] = [];
      for (let from = 0; from < entries.length; from += ROWS_PER_STEP) {
        askWhetherReplaced();
        const step = entries.slice(from, from + ROWS_PER_STEP);
        built.push(...fileRows(step.map(([hash, place]) => [hash, place, 0])));
      }
      return { total, rows: built, partial: found.partial };
    }
    const start = query.offset;
    const count = Math.min(query.limit, node.count - start);
    if (count <= 0) return { total: node.count, rows: [], partial: false };
    // Only a search has a best match, so a query that is browsing names a column.
    const entries = entriesOf(node, query.node, query.sort!, start, count);
    return { total: node.count, rows: fileRows(entries), partial: false };
  }

  // ---- subtunes

  function subtunes(sidHash: string): readonly SubtuneRow[] {
    if (typeof sidHash !== 'string') throw new Error('not a tune hash');
    const songs = Number(selectTune.get(sidHash)?.['songs'] ?? 0);
    if (songs <= 0) return [];
    const lengths = new Map<number, { length: number | null; name: string }>();
    for (const row of selectSubtunes.all(sidHash)) {
      const name = text(row['stil_name']).trim();
      lengths.set(Number(row['subtune']), {
        length: maybeNumber(row['length_ms']),
        name: name === '' ? '' : (known(name) ?? UNKNOWN_LABEL),
      });
    }
    const covers = new Map<number, { songs: string[]; artists: string[] }>();
    for (const row of selectCovers.all(sidHash)) {
      const subtune = Number(row['subtune']);
      const entry = covers.get(subtune) ?? { songs: [], artists: [] };
      const song = text(row['song']).trim();
      if (song !== '') entry.songs.push(known(song) ?? UNKNOWN_LABEL);
      entry.artists.push(text(row['artist']));
      covers.set(subtune, entry);
    }
    const scans = new Map(
      selectScans.all(sidHash).map((row) => [Number(row['subtune']), row] as const),
    );
    return Array.from({ length: songs }, (_, index): SubtuneRow => {
      const subtune = index + 1;
      const stored = lengths.get(subtune);
      const cover = covers.get(subtune);
      const scan = scans.get(subtune);
      return {
        subtune,
        title: cover?.songs.length ? cover.songs.join(' / ') : (stored?.name ?? ''),
        artist: artistList(cover?.artists ?? []),
        lengthMs: stored?.length ?? null,
        bpm: maybeNumber(scan?.['bpm']),
        musicalKey: scan?.['camelot'] == null ? null : text(scan['camelot']),
      };
    });
  }

  return { tree, rows, subtunes };
}

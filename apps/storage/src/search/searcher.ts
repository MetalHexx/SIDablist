import type { DatabaseSync, SQLInputValue, StatementSync } from 'node:sqlite';
import {
  parseSearch,
  type NodeRef,
  type RowSort,
  type SearchTerm,
  type SearchTerms,
} from '@live-sid/core';
import { MEMBER_KEY } from '../index/index-store.js';

/** Thrown out of a search, or of a question asked of its result, once `abandoned` says so. */
export class SearchAbandoned extends Error {
  constructor() {
    super('a newer search replaced this one');
    this.name = 'SearchAbandoned';
  }
}

/** How browsing orders the tunes by a column and direction. */
export interface ColumnOrder {
  /** The sort index that holds the order. */
  readonly index: string;
  /** The `ORDER BY` over `tunes` aliased `t`, down to the hash. */
  readonly orderBy: string;
}

export interface SearcherOptions {
  readonly columnOrder: (sort: RowSort) => ColumnOrder;
  /**
   * Asked between the steps of a search; true abandons it. Default never. No step is bounded: on
   * HVSC's 61,722 tunes `bench-library.mjs` measured up to 18 ms, and 37 ms on a busy machine.
   */
  readonly abandoned?: (() => boolean) | undefined;
  /**
   * At most this many tunes are looked up and sorted from their own rows; more are picked out of a
   * pass over every tune. Default 1000.
   */
  readonly smallResult?: number | undefined;
  /**
   * What a result belongs to: the result kept for a text is reused while this answers the same.
   * Default the state of the collection on `db`, so that every change shows in the next answer. One
   * that moves later lets an older result answer meanwhile.
   */
  readonly resultState?: (() => string | number) | undefined;
}

/** A node, as its matches are told apart. */
export type NodeFilter =
  | { readonly in: 'all' }
  /** A node with a bit of `tunes.sk_members`. */
  | { readonly in: 'bit'; readonly bit: number }
  /** Any other: its `count` rows of `index_members`, under Sources a row for each place. */
  | {
      readonly in: 'members';
      readonly node: number;
      /** Which node `node` is the id of: the index gives a gone node's id to a new one. */
      readonly ref: NodeRef;
      readonly count: number;
      readonly places: boolean;
    };

/** One row of a node: the tune's hash, and under Sources the place it is listed for, else 0. */
export type Listed = readonly [hash: string, place: number];

/** The matches of one text in one state of the collection. */
export interface SearchResult {
  /** No tune has every plain word, so these have some of them. Decided on the whole collection. */
  readonly partial: boolean;
  /** How many tunes match. */
  readonly count: number;
  /** The node's rows from `offset`, at most `limit`, by `sort` or by best match, and its total. */
  page(
    node: NodeFilter,
    sort: RowSort | null,
    offset: number,
    limit: number,
  ): { readonly total: number; readonly entries: readonly Listed[] };
  /** The matches in the node with this bit. */
  countBit(bit: number): number;
  /** The matches under the node with this id; under Sources, their places under it. */
  countNode(node: number): number;
  /** Whether a child of the node with this id has a match under it. */
  hasMatchBeneath(node: number): boolean;
}

export interface Searcher {
  /** The result of `text` over the collection as it is now, or null when `text` asks for nothing. */
  search(text: string): SearchResult | null;
}

/** Items gone through in JavaScript, with no statement to ask between, between two asks. */
export const ITEMS_PER_ASK = 250;

const DEFAULT_SMALL_RESULT = 1000;
/** The columns of `search`, the best place to be found in first. */
const COLUMNS = ['composer', 'title', 'covers', 'other'] as const;
/** The places of best match: the exact title, then each column. */
const PLACES = COLUMNS.length + 1;
/** Tunes one statement is asked about: counting the nodes of this many stays well under 10 ms. */
const CHUNK = 500;
const UNKNOWN_YEAR = 10_000;

const MATCH = 'SELECT rowid FROM search WHERE search MATCH ?';
/** The node's rows, each with its place and the `tune` columns of its tune. */
const membersOfNode = (tune: string): string => `SELECT m.place, ${tune} FROM index_members m
  CROSS JOIN tunes t ON t.sid_hash = m.sid_hash WHERE m.node = ?`;
/** The node's rows for the hashes of a JSON array, each with its hash's position in the array. */
const MEMBERS_AMONG = `SELECT j.key, m.place FROM json_each(?) j
  CROSS JOIN index_members m INDEXED BY ${MEMBER_KEY} ON m.node = ? AND m.sid_hash = j.value`;
const COUNT_BY_NODE = `SELECT m.node, COUNT(*) FROM json_each(?) j
  CROSS JOIN index_members m INDEXED BY index_members_by_hash ON m.sid_hash = j.value
  GROUP BY m.node`;
const THESE_TUNES = 'FROM json_each(?) j CROSS JOIN tunes t ON t.rowid = j.value';

/**
 * A term as FTS5 reads it: each reading a phrase, its last word a prefix when the term is one. The
 * words are folded to letters and digits, so none holds a quote.
 */
const phrasesOf = ({ readings, prefix }: SearchTerm): string =>
  readings.map((words) => `"${words.join(' ')}"${prefix ? '*' : ''}`).join(' OR ');

/** A year as exact titles order by it: `?` counts as 0; blank and `????` are unknown, and last. */
const yearRank = (year: string): number =>
  year === '' || year === '????' ? UNKNOWN_YEAR : Number(year.replaceAll('?', '0'));

/** Whether a sum of bits holds `bit`. The bits go past the 32 that `&` reads. */
const hasBit = (members: number, bit: number): boolean => Math.floor(members / bit) % 2 === 1;

/** Some tunes in title order, with what a search reads of each, by id (`tunes.rowid`). */
interface Tunes {
  readonly order: Int32Array;
  readonly hashes: readonly string[];
  readonly members: Float64Array;
}

/** Which tunes match, by id, before they are put in order. */
interface Matches {
  readonly tunes: Tunes;
  readonly matched: Uint8Array;
  /** How many of the plain terms each tune has. */
  readonly plain: Uint8Array;
  /** The best column any term was found in, from 1 as `COLUMNS` has them; 0 for none. */
  readonly column: Uint8Array;
  readonly partial: boolean;
}

/**
 * Searches the collection on `db` in short steps, asking between them whether to go on, since SQLite
 * cannot be interrupted. It keeps the title order of every tune while the collection has not changed,
 * and the last result, with that result's last ordering of a node, while `resultState` answers the
 * same. Its many statements see one state of the collection only if the caller keeps it still: a read
 * transaction, or running on the writer's own connection.
 */
export function createSearcher(db: DatabaseSync, options: SearcherOptions): Searcher {
  const { columnOrder } = options;
  const abandoned = options.abandoned ?? (() => false);
  const smallResult = options.smallResult ?? DEFAULT_SMALL_RESULT;
  const titleOrder = columnOrder({ column: 'title', direction: 'ascending' });

  const statements = new Map<string, StatementSync>();
  const prepare = (sql: string): StatementSync => {
    let statement = statements.get(sql);
    if (statement === undefined) {
      statement = db.prepare(sql);
      statement.setReturnArrays(true);
      statements.set(sql, statement);
    }
    return statement;
  };

  function check(): void {
    if (abandoned()) throw new SearchAbandoned();
  }

  /** Visits the rows of `sql` as arrays, asking before the statement and after each row. */
  function eachRow<Row extends readonly unknown[]>(
    sql: string,
    args: readonly SQLInputValue[],
    visit: (row: Row) => void,
  ): void {
    check();
    // Only `for…of`: it closes the statement when a step throws. One left open would go on reading
    // the old state of the collection after its transaction ended.
    for (const row of prepare(sql).iterate(...args) as unknown as Iterable<Row>) {
      visit(row);
      check();
    }
  }

  const scalar = (sql: string): unknown => (prepare(sql).get() as unknown as unknown[])[0];

  /** `data_version` moves when another connection commits, `total_changes()` when this one writes. */
  const stateNow = (): string =>
    `${String(scalar('PRAGMA data_version'))}:${String(scalar('SELECT total_changes()'))}`;
  const resultState = options.resultState ?? stateNow;

  function readTunes(size: number, sql: string, ...args: SQLInputValue[]): Tunes {
    const order: number[] = [];
    const hashes = new Array<string>(size);
    const members = new Float64Array(size);
    eachRow<[number, string, number]>(sql, args, ([id, hash, bits]) => {
      order.push(id);
      hashes[id] = hash;
      members[id] = bits;
    });
    return { order: Int32Array.from(order), hashes, members };
  }

  let catalogue: { readonly state: string; readonly tunes: Tunes } | undefined;

  /** Every tune, read from the title index without touching the rows. */
  function everyTune(state: string, size: number): Tunes {
    if (catalogue?.state !== state) {
      const tunes = readTunes(
        size,
        `SELECT t.rowid, t.sid_hash, t.sk_members FROM tunes t INDEXED BY ${titleOrder.index}
         ORDER BY ${titleOrder.orderBy}`,
      );
      catalogue = { state, tunes };
    }
    return catalogue.tunes;
  }

  /** The tunes of `ids`, or every tune when that is kept already or cheaper. */
  function tunesOf(ids: readonly number[], state: string, size: number): Tunes {
    if (catalogue?.state === state || ids.length > smallResult) return everyTune(state, size);
    return readTunes(
      size,
      `SELECT t.rowid, t.sid_hash, t.sk_members ${THESE_TUNES} ORDER BY ${titleOrder.orderBy}`,
      JSON.stringify(ids),
    );
  }

  function match(terms: SearchTerms, state: string, size: number): Matches {
    const column = new Uint8Array(size);
    const plain = new Uint8Array(size);
    const required = new Uint8Array(size);
    const excluded = new Uint8Array(size);
    /** The last term counted for each tune, so one found in two columns counts once. */
    const counted = new Uint8Array(size);
    let term = 0;

    /** Calls `found` for each column each tune has the term in, the best column first. */
    function holders(sought: SearchTerm, found: (id: number, column: number) => void): void {
      const phrases = phrasesOf(sought);
      COLUMNS.forEach((name, index) => {
        eachRow<[number]>(MATCH, [`${name} : (${phrases})`], ([id]) => found(id, index + 1));
      });
    }

    function tally(sought: readonly SearchTerm[], counts: Uint8Array): void {
      for (const one of sought) {
        term++;
        holders(one, (id, at) => {
          if (counted[id] !== term) {
            counted[id] = term;
            counts[id]!++;
          }
          if (column[id] === 0 || at < column[id]!) column[id] = at;
        });
      }
    }

    tally(terms.plain, plain);
    tally(terms.required, required);
    for (const one of terms.excluded) holders(one, (id) => (excluded[id] = 1));

    const matched = new Uint8Array(size);
    const take = (ids: Iterable<number>, wanted: (id: number) => boolean): number[] => {
      const taken: number[] = [];
      for (const id of ids) {
        check();
        if (excluded[id] || !wanted(id)) continue;
        matched[id] = 1;
        taken.push(id);
      }
      return taken;
    };

    if (terms.plain.length === 0 && terms.required.length === 0) {
      const tunes = everyTune(state, size);
      take(tunes.order, () => true);
      return { tunes, matched, plain, column, partial: false };
    }
    const ids = Array.from({ length: size }, (_, id) => id);
    const withRequired = (id: number): boolean => required[id] === terms.required.length;
    let found = take(ids, (id) => withRequired(id) && plain[id] === terms.plain.length);
    let partial = false;
    if (found.length === 0 && terms.plain.length > 0) {
      const anyTerm = (id: number): boolean => plain[id]! > 0 || terms.required.length > 0;
      found = take(ids, (id) => withRequired(id) && anyTerm(id));
      partial = found.length > 0;
    }
    return { tunes: tunesOf(found, state, size), matched, plain, column, partial };
  }

  /** The matches whose title is exactly what was typed, each with its year's rank. */
  function exactTitles(exact: string, matched: Uint8Array): ReadonlyMap<number, number> {
    const ids: number[] = [];
    if (exact !== '') {
      eachRow<[number]>('SELECT id FROM search_tunes WHERE title_key = ?', [exact], ([id]) => {
        if (matched[id]) ids.push(id);
      });
    }
    const years = new Map<number, number>();
    for (let from = 0; from < ids.length; from += CHUNK) {
      eachRow<[number, string | null]>(
        `SELECT t.rowid, t.sk_year ${THESE_TUNES}`,
        [JSON.stringify(ids.slice(from, from + CHUNK))],
        ([id, year]) => years.set(id, yearRank(year ?? '')),
      );
    }
    return years;
  }

  /** The matches in best-match order: a bucket for each rank, filled in title order. */
  function bestOrder(terms: SearchTerms, found: Matches): Int32Array {
    const { tunes, matched, plain, column, partial } = found;
    const exact = exactTitles(terms.exact, matched);
    const buckets: number[][] = [];
    for (const id of tunes.order) {
      check();
      if (!matched[id]) continue;
      const missing = partial ? terms.plain.length - plain[id]! : 0;
      const place = exact.has(id) ? 0 : column[id] || COLUMNS.length;
      (buckets[missing * PLACES + place] ??= []).push(id);
    }
    // Exact titles go by year; the sort is stable, so a year's stay in title order.
    buckets.forEach((bucket, rank) => {
      if (rank % PLACES === 0) bucket.sort((a, b) => exact.get(a)! - exact.get(b)!);
    });
    check();
    return Int32Array.from(buckets.flat());
  }

  function resultOf(terms: SearchTerms): SearchResult {
    // The title order kept is of the collection as it is, whatever the result is kept by.
    const state = stateNow();
    const size = Number(scalar('SELECT COALESCE(MAX(rowid), 0) FROM tunes')) + 1;
    const found = match(terms, state, size);
    const best = bestOrder(terms, found);
    const { tunes, matched, partial } = found;
    const bitCounts = new Map<number, number>();
    let nodeCounts: ReadonlyMap<number, number> | undefined;
    let matchedParents: ReadonlySet<number> | undefined;
    let listed: ({ readonly key: string } & ReturnType<typeof list>) | undefined;

    const hashesOf = (from: number): string =>
      JSON.stringify(Array.from(best.subarray(from, from + CHUNK), (id) => tunes.hashes[id]));

    /**
     * What a tune is read back by. A kept result is asked about a collection that has moved on, where
     * a removed tune's rowid may be another's, so then its hash is read for `isStill` to compare.
     * While nothing was written it is left out: it costs a full pass several ms.
     */
    const tuneColumns = (): string => (stateNow() === state ? 't.rowid' : 't.rowid, t.sid_hash');
    /** Whether `id` still names the tune it did when the result was made. */
    const isStill = (id: number, hash: string | undefined): boolean =>
      hash === undefined || tunes.hashes[id] === hash;

    /** The matches in `node`, in best-match order, and under Sources each one's places there. */
    function within(node: NodeFilter): {
      readonly ids: Int32Array;
      readonly has: (id: number) => boolean;
      readonly places?: ReadonlyMap<number, number[]>;
    } {
      if (node.in === 'all') return { ids: best, has: (id) => matched[id] === 1 };
      if (node.in === 'bit') {
        const has = (id: number): boolean =>
          matched[id] === 1 && hasBit(tunes.members[id]!, node.bit);
        return { ids: best.filter(has), has };
      }
      const places = new Map<number, number[]>();
      const add = (id: number, place: number): void => {
        const at = places.get(id);
        if (at === undefined) places.set(id, [place]);
        else at.push(place);
      };
      // From whichever side is smaller: the node's rows, or a probe for each match.
      if (node.count <= best.length) {
        eachRow<[number, number, string?]>(
          membersOfNode(tuneColumns()),
          [node.node],
          ([place, id, hash]) => {
            if (matched[id] && isStill(id, hash)) add(id, place);
          },
        );
      } else {
        for (let from = 0; from < best.length; from += CHUNK) {
          eachRow<[number, number]>(MEMBERS_AMONG, [hashesOf(from), node.node], ([at, place]) =>
            add(best[from + at]!, place),
          );
        }
      }
      const has = (id: number): boolean => places.has(id);
      return { ids: best.filter(has), has, places };
    }

    /** `ids`, which `has` tells from the rest, in the order browsing by `sort` reads them. */
    function byColumn(sort: RowSort, ids: Int32Array, has: (id: number) => boolean): Int32Array {
      if (sort.column === 'title' && sort.direction === 'ascending') return tunes.order.filter(has);
      const { index, orderBy } = columnOrder(sort);
      const ordered: number[] = [];
      if (ids.length <= smallResult) {
        eachRow<[number, string?]>(
          `SELECT ${tuneColumns()} ${THESE_TUNES} ORDER BY ${orderBy}`,
          [JSON.stringify(Array.from(ids))],
          ([id, hash]) => {
            if (isStill(id, hash)) ordered.push(id);
          },
        );
      } else {
        eachRow<[number, string?]>(
          `SELECT ${tuneColumns()} FROM tunes t INDEXED BY ${index} ORDER BY ${orderBy}`,
          [],
          ([id, hash]) => {
            if (has(id) && isStill(id, hash)) ordered.push(id);
          },
        );
      }
      return Int32Array.from(ordered);
    }

    /** The node's rows in order: a tune each, or under Sources one for each of its places there. */
    function list(node: NodeFilter, sort: RowSort | null) {
      check();
      const { ids: inBest, has, places } = within(node);
      const ids = sort === null ? inBest : byColumn(sort, inBest, has);
      if (node.in !== 'members' || !node.places) return { ids, places: null };
      const tuneOfRow: number[] = [];
      const placeOfRow: number[] = [];
      for (const id of ids) {
        for (const place of places!.get(id)!.sort((a, b) => a - b)) {
          tuneOfRow.push(id);
          placeOfRow.push(place);
          if (tuneOfRow.length % ITEMS_PER_ASK === 0) check();
        }
      }
      return { ids: Int32Array.from(tuneOfRow), places: Int32Array.from(placeOfRow) };
    }

    function countNodes(): ReadonlyMap<number, number> {
      const counts = new Map<number, number>();
      for (let from = 0; from < best.length; from += CHUNK) {
        eachRow<[number, number]>(COUNT_BY_NODE, [hashesOf(from)], ([node, count]) =>
          counts.set(node, (counts.get(node) ?? 0) + count),
        );
      }
      return counts;
    }

    const counted = (): ReadonlyMap<number, number> => (nodeCounts ??= countNodes());

    /** The parents of the nodes with a match: looked up together, not a query for each node's children. */
    function parentsOfMatched(): ReadonlySet<number> {
      const nodes = [...counted().keys()];
      const parents = new Set<number>();
      for (let from = 0; from < nodes.length; from += CHUNK) {
        eachRow<[number]>(
          'SELECT n.parent FROM json_each(?) j CROSS JOIN index_nodes n ON n.id = j.value',
          [JSON.stringify(nodes.slice(from, from + CHUNK))],
          ([parent]) => parents.add(parent),
        );
      }
      return parents;
    }

    return {
      partial,
      count: best.length,
      page(node, sort, offset, limit) {
        const key = JSON.stringify([node, sort]);
        if (listed?.key !== key) listed = { key, ...list(node, sort) };
        const { ids, places } = listed;
        const entries: Listed[] = [];
        for (let at = offset; at < Math.min(ids.length, offset + limit); at++) {
          entries.push([tunes.hashes[ids[at]!]!, places?.[at] ?? 0]);
        }
        return { total: ids.length, entries };
      },
      countBit(bit) {
        let count = bitCounts.get(bit);
        if (count === undefined) {
          check();
          count = best.filter((id) => hasBit(tunes.members[id]!, bit)).length;
          bitCounts.set(bit, count);
        }
        return count;
      },
      countNode: (node) => counted().get(node) ?? 0,
      hasMatchBeneath(node) {
        matchedParents ??= parentsOfMatched();
        return matchedParents.has(node);
      },
    };
  }

  let kept:
    | { readonly text: string; readonly state: string | number; readonly result: SearchResult }
    | undefined;

  return {
    search(text) {
      const terms = parseSearch(text);
      if (terms === null) return null;
      // Asked before anything is read: a state that moves meanwhile must not be kept by this result.
      const state = resultState();
      if (kept?.text !== text || kept.state !== state) {
        kept = { text, state, result: resultOf(terms) };
      }
      return kept.result;
    },
  };
}

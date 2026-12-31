import type { DatabaseSync } from 'node:sqlite';
import { searchKey, searchReadings } from '@live-sid/core';
import { yieldToLoop } from '../collection/slices.js';
import type { TunesChangedHook } from '../collection/tables.js';
import { known } from '../index/groupings.js';

export interface SearchIndex {
  /** An `onTunesChanged` hook, after the STIL join's: drops these tunes' rows and notes them for `fill`. */
  readonly drop: TunesChangedHook;
  /**
   * What the tune's row is made of as the tables stand, as one text to compare: while it stays the
   * same, so does the row. Queries only, no folding.
   */
  content(hash: string): string;
  /**
   * Writes the rows these tunes lack, at once and in the caller's transaction, for a change that
   * must not take one out of search until the next fill. The fill that `drop` makes due merges them.
   */
  writeNow(hashes: readonly string[]): void;
  /** Writes a row for each tune that has none. `turn` is awaited before each transaction. */
  fill(job: { turn(): Promise<void>; stopped(): boolean; onBatch(): void }): Promise<void>;
}

type FillJob = Parameters<SearchIndex['fill']>[0];

/** What a tune's row is made of, unfolded: its number, its title key's text, each column's pieces. */
interface RowParts {
  readonly id: number;
  readonly shown: string;
  readonly composer: readonly string[];
  readonly title: readonly string[];
  readonly covers: readonly string[];
  readonly other: readonly string[];
}

/** The most tunes one transaction writes. */
const MAX_BATCH = 64;
/** How long a transaction should take, commit included: FTS5 does its work in the commit. */
const BATCH_MS = 20;
/** Tunes the walk for missing rows looks at in one query. */
const WALK_WINDOW = 512;
/** Pages one merge step writes. */
const MERGE_PAGES = 16;

/**
 * Stands between readings and between pieces, so a phrase never matches across two: the tokenizer
 * keeps a private-use character as a word, and no typed text folds to one.
 */
const BREAK = ' \uE000 ';

/** One column's text: each piece's split words, then its joined words when they differ. */
function columnOf(pieces: readonly string[]): string {
  return pieces
    .flatMap((piece) => {
      const { split, joined } = searchReadings(piece);
      const first = split.join(' ');
      const second = joined.join(' ');
      return first === second ? [first] : [first, second];
    })
    .filter((reading) => reading !== '')
    .join(BREAK);
}

const textsOf = (...values: readonly unknown[]): string[] =>
  values.flatMap((value) => (value === null ? [] : [String(value)]));

const stemOf = (fileName: string): string => fileName.replace(/\.sid$/i, '');

const unique = (pieces: readonly string[]): string[] => [...new Set(pieces)];

/**
 * The full-text index of the tunes: `search` holds each one's folded words, `search_tunes` its hash
 * and title key, and both number it by its `tunes.rowid`. A row is there exactly when it is current:
 * a changed tune loses its row in the transaction that changed it, and `fill` writes the rows that
 * are missing.
 */
export function createSearchIndex(db: DatabaseSync): SearchIndex {
  /** Tunes dropped since the last `fill` took them. */
  const noted = new Set<string>();
  let batchSize = 16;

  const selectRow = db.prepare('SELECT id FROM search_tunes WHERE sid_hash = ?');
  const deleteText = db.prepare('DELETE FROM search WHERE rowid = ?');
  const deleteRow = db.prepare('DELETE FROM search_tunes WHERE id = ?');
  const insertRow = db.prepare(
    'INSERT INTO search_tunes (id, sid_hash, title_key) VALUES (?, ?, ?)',
  );
  const insertText = db.prepare(
    'INSERT INTO search (rowid, composer, title, covers, other) VALUES (?, ?, ?, ?, ?)',
  );
  const selectTune = db.prepare(
    'SELECT rowid AS id, readable, title, composer, released FROM tunes WHERE sid_hash = ?',
  );
  const selectSubtunes = db.prepare(
    'SELECT stil_composer, stil_name, stil_comment FROM subtunes WHERE sid_hash = ? ORDER BY subtune',
  );
  const selectCovers = db.prepare(
    'SELECT song, artist FROM subtune_covers WHERE sid_hash = ? ORDER BY subtune, position',
  );
  const selectFileNames = db.prepare(
    "SELECT file_name FROM places WHERE sid_hash = ? AND read_state = 'read' ORDER BY id",
  );
  // STIL's whole-file entry, read from the source: the join gives its fields only to a subtune that
  // lacks its own. `s.path` goes first in the comparison for its collation, which ignores case.
  const selectWholeFile = db.prepare(
    `SELECT s.author, s.name, s.comment FROM tune_hvsc h
     CROSS JOIN hvsc_stil s ON s.path = h.path AND s.subtune = 0 WHERE h.sid_hash = ?`,
  );
  const selectWholeFileCovers = db.prepare(
    `SELECT c.song, c.artist FROM tune_hvsc h
     CROSS JOIN hvsc_stil_covers c ON c.path = h.path AND c.subtune = 0
     WHERE h.sid_hash = ? ORDER BY c.position`,
  );
  const countMissing = db.prepare(
    'SELECT (SELECT COUNT(*) FROM tunes) - (SELECT COUNT(*) FROM search_tunes) AS n',
  );
  const selectWindow = db.prepare(
    `SELECT t.rowid AS id, t.sid_hash,
       EXISTS (SELECT 1 FROM search_tunes s WHERE s.id = t.rowid) AS indexed
     FROM tunes t WHERE t.rowid > ? ORDER BY t.rowid LIMIT ?`,
  );
  const mergeStep = db.prepare(
    `INSERT INTO search (search, rank) VALUES ('merge', ${MERGE_PAGES})`,
  );
  const totalChanges = db.prepare('SELECT total_changes() AS n');

  function inTransaction(change: () => void): void {
    db.exec('BEGIN IMMEDIATE');
    try {
      change();
      db.exec('COMMIT');
    } catch (error) {
      // Some failures, a full disk among them, have rolled back already.
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Reads what the tune's row is made of; undefined when there is no such tune. */
  function read(hash: string): RowParts | undefined {
    const tune = selectTune.get(hash);
    if (tune === undefined) return undefined;
    const readable = Number(tune['readable']) === 1;
    const title = String(tune['title']);
    const subtunes = selectSubtunes.all(hash);
    const wholeFile = readable ? selectWholeFile.all(hash) : [];
    const covers = [
      ...selectCovers.all(hash),
      ...(readable ? selectWholeFileCovers.all(hash) : []),
    ];
    const files = unique(selectFileNames.all(hash).map((row) => stemOf(String(row['file_name']))));
    return {
      id: Number(tune['id']),
      shown: (readable ? known(title) : null) ?? files[0] ?? '',
      composer: unique(
        textsOf(
          tune['composer'],
          ...subtunes.map((subtune) => subtune['stil_composer']),
          ...wholeFile.map((entry) => entry['author']),
        ),
      ),
      title: unique([...(readable ? [title] : []), ...files]),
      covers: unique(covers.flatMap((cover) => textsOf(cover['song'], cover['artist']))),
      other: unique(
        textsOf(
          tune['released'],
          ...subtunes.flatMap((subtune) => [subtune['stil_name'], subtune['stil_comment']]),
          ...wholeFile.flatMap((entry) => [entry['name'], entry['comment']]),
        ),
      ),
    };
  }

  /** Writes the tune's row, unless the tune is gone or has one. */
  function write(hash: string): boolean {
    if (selectRow.get(hash) !== undefined) return false;
    const parts = read(hash);
    if (parts === undefined) return false;
    insertRow.run(parts.id, hash, searchKey(parts.shown));
    insertText.run(
      parts.id,
      columnOf(parts.composer),
      columnOf(parts.title),
      columnOf(parts.covers),
      columnOf(parts.other),
    );
    return true;
  }

  /** Awaits a turn to write; false when the fill is to end instead. */
  async function turn(job: FillJob): Promise<boolean> {
    if (job.stopped()) return false;
    await job.turn();
    return !job.stopped();
  }

  /**
   * One step of the merging `search` does not do by itself, in a transaction of its own; false when
   * there was nothing to merge.
   */
  function merge(): boolean {
    const before = Number(totalChanges.get()?.['n']);
    inTransaction(() => {
      mergeStep.run();
    });
    // The command itself counts as one change.
    return Number(totalChanges.get()?.['n']) - before >= 2;
  }

  /** Writes the rows of `hashes`, merging between batches; false when stopped. */
  async function writeRows(hashes: readonly string[], job: FillJob): Promise<boolean> {
    for (let from = 0; from < hashes.length;) {
      if (!(await turn(job))) return false;
      const batch = hashes.slice(from, from + batchSize);
      let written = 0;
      const started = performance.now();
      inTransaction(() => {
        for (const hash of batch) if (write(hash)) written++;
      });
      const fits = Math.floor((batch.length * BATCH_MS) / (performance.now() - started));
      batchSize = Math.max(1, Math.min(MAX_BATCH, fits));
      from += batch.length;
      if (written > 0) job.onBatch();
      await yieldToLoop();
      if (written > 0) {
        if (!(await turn(job))) return false;
        merge();
        await yieldToLoop();
      }
    }
    return true;
  }

  return {
    drop(hashes) {
      for (const hash of hashes) {
        noted.add(hash);
        const row = selectRow.get(hash);
        if (row === undefined) continue;
        deleteText.run(Number(row['id']));
        deleteRow.run(Number(row['id']));
      }
    },

    content(hash) {
      return JSON.stringify(read(hash) ?? null);
    },

    writeNow(hashes) {
      for (const hash of hashes) write(hash);
    },

    async fill(job) {
      if (job.stopped()) return;
      const due = [...noted];
      noted.clear();
      if (!(await writeRows(due, job)) || job.stopped()) return;
      // More rows missing than tunes noted meanwhile: some were never noted, so look for them.
      if (Number(countMissing.get()?.['n']) > noted.size) {
        for (let after = 0; ;) {
          const window = selectWindow.all(after, WALK_WINDOW);
          if (window.length === 0) break;
          after = Number(window[window.length - 1]!['id']);
          const missing = window
            .filter((row) => Number(row['indexed']) === 0)
            .map((row) => String(row['sid_hash']));
          if (!(await writeRows(missing, job))) return;
          await yieldToLoop();
          if (job.stopped()) return;
        }
      }
      while ((await turn(job)) && merge()) await yieldToLoop();
    },
  };
}

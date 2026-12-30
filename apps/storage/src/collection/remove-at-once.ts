import type { DatabaseSync } from 'node:sqlite';
import type { SourceId } from '@live-sid/core';
import { createDocuments } from '../hvsc/documents.js';
import { createIndexStore } from '../index/index-store.js';
import { createSearchIndex } from '../search/search-index.js';
import type { StoreLog } from '../store.js';
import { createTables } from './tables.js';

/**
 * The tables whose rows are derived from a tune, each naming it in `sid_hash`. **A new one must be
 * added here, or its rows outlive their tunes.** `scan_records` is not one: a record outlives its
 * tune. `search` and `search_tunes` are not carried out: their rows are deleted by id.
 */
const TUNE_TABLES = ['tunes', 'subtunes', 'subtune_covers', 'tune_hvsc', 'index_members'] as const;
type TuneTable = (typeof TUNE_TABLES)[number];

/**
 * Whether removing `removing` places while other sources hold `staying` is cheaper in one
 * transaction than a few rows at a time: a row at a time costs about 4 ms for each that goes, at
 * once about 0.2 ms for each that stays. A handful goes a few rows at a time whatever stays.
 */
export function worthRemovingAtOnce(removing: number, staying: number): boolean {
  return removing > 50 && removing * 25 > staying;
}

/**
 * Fills `temp.staying` with the tunes other sources have places of, found from those places so that
 * few staying is cheap. Returns the hashes among them that `source` has a place of too.
 */
function findStaying(db: DatabaseSync, source: SourceId): string[] {
  db.exec('CREATE TEMP TABLE staying (tune INTEGER PRIMARY KEY, sid_hash TEXT NOT NULL)');
  db.prepare(
    `INSERT OR IGNORE INTO temp.staying (tune, sid_hash)
     SELECT t.rowid, t.sid_hash
     FROM (SELECT DISTINCT source FROM place_counts WHERE source <> ? AND n > 0) AS other
     CROSS JOIN places p ON p.source = other.source
     CROSS JOIN tunes t ON t.sid_hash = p.sid_hash`,
  ).run(source);
  return db
    .prepare(
      `SELECT s.sid_hash AS hash FROM temp.staying s WHERE EXISTS (
         SELECT 1 FROM places p INDEXED BY places_by_hash
         WHERE p.sid_hash = s.sid_hash AND p.source = ?)`,
    )
    .all(source)
    .map((row) => String(row['hash']));
}

/** Copies the staying rows of `table` into `temp.kept_<table>`; a tune takes its rowid with it. */
function carryOut(db: DatabaseSync, table: TuneTable): void {
  const [rowid, match] =
    table === 'tunes' ? ['t.rowid AS tune, ', 't.rowid = s.tune'] : ['', 't.sid_hash = s.sid_hash'];
  db.exec(
    `CREATE TEMP TABLE kept_${table} AS
     SELECT ${rowid}t.* FROM temp.staying s CROSS JOIN ${table} t ON ${match}`,
  );
}

/** Puts back what was carried out of `table`, in the order of its key. */
function putBack(db: DatabaseSync, table: TuneTable): void {
  const info = db.prepare(`PRAGMA table_info(${table})`).all();
  const columns = info.map((column) => `"${String(column['name'])}"`).join(', ');
  const [into, from, order] =
    table === 'tunes'
      ? [`rowid, ${columns}`, `tune, ${columns}`, 'tune']
      : [
          columns,
          columns,
          info
            .filter((column) => Number(column['pk']) > 0)
            .sort((a, b) => Number(a['pk']) - Number(b['pk']))
            .map((column) => `"${String(column['name'])}"`)
            .join(', '),
        ];
  db.exec(
    `INSERT INTO ${table} (${into}) SELECT ${from} FROM temp.kept_${table} ORDER BY ${order}`,
  );
}

/**
 * Deletes the source's places and folders, and every tune no other source has, in one transaction.
 * The cost follows what stays: its rows are carried out, the tables derived from tunes are emptied,
 * and the rows are put back. The `sources` row and its `hvsc_roots` are left for the caller.
 *
 * Every index and every table's copy is a statement of its own, as ending the thread that runs this
 * takes effect, and frees the database, only between statements.
 */
export function removeAtOnce(db: DatabaseSync, source: SourceId, log: StoreLog): void {
  const tables = createTables(db);
  const documents = createDocuments({ db, tables, log, onBatch: () => undefined });
  const indexStore = createIndexStore(db);
  const search = createSearchIndex(db);

  db.exec('BEGIN IMMEDIATE');
  try {
    const shared = findStaying(db, source);
    const searchedBefore = shared.map((hash) => search.content(hash));
    for (const table of TUNE_TABLES) carryOut(db, table);

    const indexes = db
      .prepare(
        `SELECT name, tbl_name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL
         AND tbl_name IN (${TUNE_TABLES.map(() => '?').join(', ')})`,
      )
      .all(...TUNE_TABLES)
      .map((row) => ({
        name: String(row['name']),
        table: String(row['tbl_name']),
        sql: String(row['sql']),
      }));
    for (const { name } of indexes) db.exec(`DROP INDEX "${name}"`);
    for (const table of TUNE_TABLES) {
      // With no WHERE and no trigger, SQLite empties a table without visiting its rows.
      db.exec(`DELETE FROM ${table}`);
      putBack(db, table);
    }
    // The hooks find a tune's members by its hash. The sort indexes wait until its keys are set.
    for (const index of indexes) if (index.table !== 'tunes') db.exec(index.sql);

    db.prepare('DELETE FROM places WHERE source = ?').run(source);
    db.prepare('DELETE FROM folders WHERE source = ?').run(source);

    db.exec(
      'DELETE FROM index_nodes WHERE NOT EXISTS (SELECT 1 FROM index_members m WHERE m.node = index_nodes.id)',
    );
    db.exec(
      'UPDATE index_nodes SET count = (SELECT COUNT(*) FROM index_members m WHERE m.node = index_nodes.id)',
    );

    // The search rows of the tunes that go. A tune's row is under its `tunes.rowid`.
    db.exec(
      'DELETE FROM search WHERE rowid IN (SELECT id FROM search_tunes WHERE id NOT IN (SELECT tune FROM temp.staying))',
    );
    db.exec('DELETE FROM search_tunes WHERE id NOT IN (SELECT tune FROM temp.staying)');

    // What the hooks run, on the shared tunes: their first place, folder, Sources membership and
    // file names may have gone with the source.
    documents.join(shared, db);
    indexStore.reindex(shared);
    // Only a search row that would now be written differently: a dropped one is out of search until
    // the fill gets to it.
    const stale = shared.filter((hash, at) => search.content(hash) !== searchedBefore[at]);
    search.drop(stale, db);

    for (const index of indexes) if (index.table === 'tunes') db.exec(index.sql);
    db.exec('DROP TABLE temp.staying');
    for (const table of TUNE_TABLES) db.exec(`DROP TABLE temp.kept_${table}`);
    db.exec('COMMIT');
  } catch (error) {
    // Some failures, a full disk among them, have rolled back already.
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

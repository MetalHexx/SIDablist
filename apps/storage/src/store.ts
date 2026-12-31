import { existsSync, renameSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { StoredPatch } from '@live-sid/core';
import { MEMBER_NODES, sortText } from './index/groupings.js';

/** What the database held, parsed but not validated: `null` where a record is missing or unreadable. */
export interface RawSnapshot {
  readonly settings: unknown;
  readonly devices: readonly unknown[];
  readonly layout: unknown;
  readonly window: unknown;
}

export interface Store {
  load(): RawSnapshot;
  /** Atomic: either every part of the patch is written or none is. */
  save(patch: StoredPatch): void;
  /** Idempotent. */
  close(): void;
}

export interface StoreLog {
  warn(message: string): void;
  error(message: string): void;
}

export interface OpenStoreOptions {
  readonly log?: StoreLog;
}

/** Sets `tunes.sk_members` from the member rows a tune already has: the bit of each of its nodes in `MEMBER_NODES`. */
const MEMBER_BITS_BACKFILL = `UPDATE tunes SET sk_members = COALESCE((
     SELECT SUM(CASE ${MEMBER_NODES.map(({ grouping, value, bit }) =>
       value === null
         ? `WHEN n.grouping = '${grouping}' AND n.parent = -1 THEN ${bit}`
         : `WHEN n.grouping = '${grouping}' AND n.parent = 0 AND n.value = '${value}' THEN ${bit}`,
     ).join(' ')} ELSE 0 END)
     FROM index_members m JOIN index_nodes n ON n.id = m.node
     WHERE m.sid_hash = tunes.sid_hash AND m.place = 0), 0);`;

/** Applied in order; `PRAGMA user_version` is the count already applied. Append, never edit. */
const MIGRATIONS: readonly string[] = [
  `CREATE TABLE records (key TEXT PRIMARY KEY, json TEXT NOT NULL);
   CREATE TABLE devices (id TEXT PRIMARY KEY, position INTEGER NOT NULL, json TEXT NOT NULL);`,
  // The collection. No foreign keys: the collection code deletes in the order it needs and owns the
  // joins. `places.sid_hash` is NULL until the file is read; `places.read_state` is
  // 'pending' | 'read' | 'failed'. `tunes` is keyed by the file's MD5, so a duplicate is one row.
  `CREATE TABLE sources (
     id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     path TEXT NOT NULL,
     name TEXT NOT NULL,
     status TEXT NOT NULL,
     last_caught_up INTEGER
   );
   CREATE TABLE folders (
     id INTEGER PRIMARY KEY,
     source TEXT NOT NULL,
     parent INTEGER,
     name TEXT NOT NULL,
     path TEXT NOT NULL
   );
   CREATE UNIQUE INDEX folders_by_path ON folders (source, path);
   CREATE TABLE places (
     id INTEGER PRIMARY KEY,
     source TEXT NOT NULL,
     folder INTEGER NOT NULL,
     file_name TEXT NOT NULL,
     path TEXT NOT NULL,
     size INTEGER NOT NULL,
     modified_ms INTEGER NOT NULL,
     sid_hash TEXT,
     read_state TEXT NOT NULL DEFAULT 'pending'
   );
   CREATE UNIQUE INDEX places_by_path ON places (source, path);
   CREATE INDEX places_by_hash ON places (sid_hash);
   CREATE INDEX places_by_state ON places (source, read_state);
   CREATE TABLE tunes (
     sid_hash TEXT PRIMARY KEY,
     readable INTEGER NOT NULL,
     format TEXT,
     version INTEGER,
     title TEXT NOT NULL,
     composer TEXT NOT NULL,
     released TEXT NOT NULL,
     songs INTEGER,
     start_song INTEGER,
     clock TEXT,
     chip_model TEXT,
     sid_count INTEGER,
     fm INTEGER NOT NULL DEFAULT 0
   );
   CREATE TABLE subtunes (
     sid_hash TEXT NOT NULL,
     subtune INTEGER NOT NULL,
     length_ms INTEGER,
     stil_title TEXT,
     stil_artist TEXT,
     stil_composer TEXT,
     PRIMARY KEY (sid_hash, subtune)
   ) WITHOUT ROWID;`,
  // HVSC's documents, stored once and kept. `gen` stamps the load a row came from, so a newer
  // release replaces an older one's rows by upsert and then a chunked sweep of the other `gen`s.
  // Paths compare without case: a copy of HVSC may differ from the documents in the case of a name.
  // `hvsc_roots` maps a source's relative place paths to HVSC paths: a place under `strip` (or any
  // place, when `strip` is empty) is at `/` + `add_prefix` + the rest. `tune_hvsc` and
  // `subtune_covers` are the join's result for a tune, beside the `stil_*` columns on `subtunes`.
  `ALTER TABLE subtunes ADD COLUMN stil_comment TEXT;
   ALTER TABLE subtunes ADD COLUMN stil_name TEXT;
   CREATE TABLE hvsc_documents (
     name TEXT PRIMARY KEY,
     state TEXT NOT NULL,
     release INTEGER,
     origin TEXT NOT NULL,
     signature TEXT NOT NULL
   );
   CREATE TABLE hvsc_songlengths (
     md5 TEXT NOT NULL UNIQUE,
     path TEXT NOT NULL COLLATE NOCASE,
     lengths_ms TEXT NOT NULL,
     gen INTEGER NOT NULL
   );
   CREATE INDEX hvsc_songlengths_by_path ON hvsc_songlengths (path);
   CREATE TABLE hvsc_stil (
     path TEXT NOT NULL COLLATE NOCASE,
     subtune INTEGER NOT NULL,
     author TEXT,
     name TEXT,
     comment TEXT,
     gen INTEGER NOT NULL,
     PRIMARY KEY (path, subtune)
   );
   CREATE TABLE hvsc_stil_covers (
     path TEXT NOT NULL COLLATE NOCASE,
     subtune INTEGER NOT NULL,
     position INTEGER NOT NULL,
     song TEXT NOT NULL,
     album TEXT,
     timestamp TEXT,
     artist TEXT NOT NULL,
     gen INTEGER NOT NULL,
     PRIMARY KEY (path, subtune, position)
   );
   CREATE TABLE hvsc_roots (
     source TEXT NOT NULL,
     strip TEXT NOT NULL,
     add_prefix TEXT NOT NULL,
     PRIMARY KEY (source, strip, add_prefix)
   ) WITHOUT ROWID;
   CREATE TABLE tune_hvsc (sid_hash TEXT PRIMARY KEY, path TEXT NOT NULL) WITHOUT ROWID;
   CREATE TABLE subtune_covers (
     sid_hash TEXT NOT NULL,
     subtune INTEGER NOT NULL,
     position INTEGER NOT NULL,
     song TEXT NOT NULL,
     album TEXT,
     timestamp TEXT,
     artist TEXT NOT NULL,
     PRIMARY KEY (sid_hash, subtune, position)
   ) WITHOUT ROWID;`,
  // Songlengths is read by hash only; the path index was a write per row for no reader.
  'DROP INDEX hvsc_songlengths_by_path;',
  // The collection index. `index_nodes` holds each node with its count; `parent` is 0 at the top of a
  // grouping (NULL would defeat the UNIQUE). `index_members` is who is under a node: `place` is 0 for a
  // tune and a place's id under Sources. A count changes only with a member row, in the same
  // transaction. `scan_records` is keyed by hash, so it outlives its tune. The `sk_*` columns on
  // `tunes` are the sort keys, recomputed with the membership.
  `CREATE TABLE index_nodes (
     id INTEGER PRIMARY KEY,
     grouping TEXT NOT NULL,
     parent INTEGER NOT NULL,
     value TEXT NOT NULL,
     label TEXT NOT NULL,
     count INTEGER NOT NULL,
     UNIQUE (grouping, parent, value)
   );
   CREATE TABLE index_members (
     node INTEGER NOT NULL,
     sid_hash TEXT NOT NULL,
     place INTEGER NOT NULL,
     PRIMARY KEY (node, sid_hash, place)
   ) WITHOUT ROWID;
   CREATE INDEX index_members_by_hash ON index_members (sid_hash);
   CREATE TABLE scan_records (
     sid_hash TEXT NOT NULL,
     subtune INTEGER NOT NULL,
     record_json TEXT NOT NULL,
     bpm REAL,
     camelot TEXT,
     PRIMARY KEY (sid_hash, subtune)
   ) WITHOUT ROWID;
   ALTER TABLE tunes ADD COLUMN sk_title TEXT;
   ALTER TABLE tunes ADD COLUMN sk_composer TEXT;
   ALTER TABLE tunes ADD COLUMN sk_artist TEXT;
   ALTER TABLE tunes ADD COLUMN sk_year TEXT;
   ALTER TABLE tunes ADD COLUMN sk_group TEXT;
   ALTER TABLE tunes ADD COLUMN sk_folder TEXT;
   ALTER TABLE tunes ADD COLUMN sk_length INTEGER;
   ALTER TABLE tunes ADD COLUMN sk_bpm REAL;
   ALTER TABLE tunes ADD COLUMN sk_key INTEGER;
   ALTER TABLE tunes ADD COLUMN sk_chip TEXT;
   ALTER TABLE tunes ADD COLUMN sk_clock TEXT;
   ALTER TABLE tunes ADD COLUMN sk_subtunes INTEGER;
   ALTER TABLE tunes ADD COLUMN sk_sids INTEGER;
   CREATE INDEX tunes_by_title ON tunes (sk_title);
   CREATE INDEX tunes_by_composer ON tunes (sk_composer);
   CREATE INDEX tunes_by_artist ON tunes (sk_artist);
   CREATE INDEX tunes_by_year ON tunes (sk_year);
   CREATE INDEX tunes_by_group ON tunes (sk_group);
   CREATE INDEX tunes_by_folder ON tunes (sk_folder);
   CREATE INDEX tunes_by_length ON tunes (sk_length);
   CREATE INDEX tunes_by_bpm ON tunes (sk_bpm);
   CREATE INDEX tunes_by_key ON tunes (sk_key);
   CREATE INDEX tunes_by_chip ON tunes (sk_chip);
   CREATE INDEX tunes_by_clock ON tunes (sk_clock);
   CREATE INDEX tunes_by_subtunes ON tunes (sk_subtunes);
   CREATE INDEX tunes_by_sids ON tunes (sk_sids);`,
  // A root node per grouping but Sources: parent -1, value '', and every tune the grouping holds as
  // a member (place 0), so its count is the grouping's tunes. `reindex` keeps them from here on; this
  // files the tunes an earlier index already holds.
  `INSERT INTO index_nodes (grouping, parent, value, label, count)
     SELECT n.grouping, -1, '', '', COUNT(DISTINCT m.sid_hash)
     FROM index_nodes n JOIN index_members m ON m.node = n.id
     WHERE n.parent = 0 AND n.grouping <> 'sources'
     GROUP BY n.grouping;
   INSERT INTO index_members (node, sid_hash, place)
     SELECT DISTINCT r.id, m.sid_hash, 0
     FROM index_nodes n
     JOIN index_members m ON m.node = n.id
     JOIN index_nodes r ON r.grouping = n.grouping AND r.parent = -1
     WHERE n.parent = 0 AND n.grouping <> 'sources';`,
  // The sort indexes the rows query pages through, one per column and direction, replacing the single
  // column ones. Each is the order `rows` asks for in full: a missing key last (a blank text key, and a
  // chip or clock that is 'unknown', are missing like a NULL), then the key, then title, then hash; the
  // descending index keeps title ascending. The key expressions are the ones in `index/queries.ts`.
  // The two columns at the end of each index are tested in the scan itself: `sk_members` holds a bit
  // for each node of `MEMBER_NODES` the tune is in, `sk_folder_id` the folder of the tune's first place.
  `ALTER TABLE tunes ADD COLUMN sk_members INTEGER NOT NULL DEFAULT 0;
   ALTER TABLE tunes ADD COLUMN sk_folder_id INTEGER;
   ${MEMBER_BITS_BACKFILL}
   UPDATE tunes SET sk_folder_id = (
     SELECT folder FROM places WHERE sid_hash = tunes.sid_hash AND read_state = 'read'
     ORDER BY id LIMIT 1);
   DROP INDEX tunes_by_title;
   DROP INDEX tunes_by_composer;
   DROP INDEX tunes_by_artist;
   DROP INDEX tunes_by_year;
   DROP INDEX tunes_by_group;
   DROP INDEX tunes_by_folder;
   DROP INDEX tunes_by_length;
   DROP INDEX tunes_by_bpm;
   DROP INDEX tunes_by_key;
   DROP INDEX tunes_by_chip;
   DROP INDEX tunes_by_clock;
   DROP INDEX tunes_by_subtunes;
   DROP INDEX tunes_by_sids;
   CREATE INDEX tunes_by_title ON tunes ((NULLIF(sk_title, '') IS NULL), NULLIF(sk_title, ''), sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_title_desc ON tunes ((NULLIF(sk_title, '') IS NULL), NULLIF(sk_title, '') DESC, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_composer ON tunes ((NULLIF(sk_composer, '') IS NULL), NULLIF(sk_composer, ''), sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_composer_desc ON tunes ((NULLIF(sk_composer, '') IS NULL), NULLIF(sk_composer, '') DESC, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_artist ON tunes ((NULLIF(sk_artist, '') IS NULL), NULLIF(sk_artist, ''), sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_artist_desc ON tunes ((NULLIF(sk_artist, '') IS NULL), NULLIF(sk_artist, '') DESC, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_year ON tunes ((NULLIF(sk_year, '') IS NULL), NULLIF(sk_year, ''), sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_year_desc ON tunes ((NULLIF(sk_year, '') IS NULL), NULLIF(sk_year, '') DESC, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_group ON tunes ((NULLIF(sk_group, '') IS NULL), NULLIF(sk_group, ''), sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_group_desc ON tunes ((NULLIF(sk_group, '') IS NULL), NULLIF(sk_group, '') DESC, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_folder ON tunes ((NULLIF(sk_folder, '') IS NULL), NULLIF(sk_folder, ''), sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_folder_desc ON tunes ((NULLIF(sk_folder, '') IS NULL), NULLIF(sk_folder, '') DESC, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_length ON tunes ((sk_length IS NULL), sk_length, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_length_desc ON tunes ((sk_length IS NULL), sk_length DESC, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_bpm ON tunes ((sk_bpm IS NULL), sk_bpm, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_bpm_desc ON tunes ((sk_bpm IS NULL), sk_bpm DESC, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_key ON tunes ((sk_key IS NULL), sk_key, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_key_desc ON tunes ((sk_key IS NULL), sk_key DESC, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_chip ON tunes ((NULLIF(NULLIF(sk_chip, ''), 'unknown') IS NULL), NULLIF(NULLIF(sk_chip, ''), 'unknown'), sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_chip_desc ON tunes ((NULLIF(NULLIF(sk_chip, ''), 'unknown') IS NULL), NULLIF(NULLIF(sk_chip, ''), 'unknown') DESC, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_clock ON tunes ((NULLIF(NULLIF(sk_clock, ''), 'unknown') IS NULL), NULLIF(NULLIF(sk_clock, ''), 'unknown'), sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_clock_desc ON tunes ((NULLIF(NULLIF(sk_clock, ''), 'unknown') IS NULL), NULLIF(NULLIF(sk_clock, ''), 'unknown') DESC, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_subtunes ON tunes ((sk_subtunes IS NULL), sk_subtunes, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_subtunes_desc ON tunes ((sk_subtunes IS NULL), sk_subtunes DESC, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_sids ON tunes ((sk_sids IS NULL), sk_sids, sk_title, sid_hash, sk_members, sk_folder_id);
   CREATE INDEX tunes_by_sids_desc ON tunes ((sk_sids IS NULL), sk_sids DESC, sk_title, sid_hash, sk_members, sk_folder_id);`,
  // A source's places by read state, kept by triggers so a count is a read of three rows, not a scan
  // of every place: the scan took 20 to 30 ms on HVSC and ran several times a second during a read.
  `CREATE TABLE place_counts (
     source TEXT NOT NULL,
     read_state TEXT NOT NULL,
     n INTEGER NOT NULL,
     PRIMARY KEY (source, read_state)
   ) WITHOUT ROWID;
   INSERT INTO place_counts (source, read_state, n)
     SELECT source, read_state, COUNT(*) FROM places GROUP BY source, read_state;
   CREATE TRIGGER places_counted_on_insert AFTER INSERT ON places BEGIN
     INSERT INTO place_counts (source, read_state, n) VALUES (NEW.source, NEW.read_state, 1)
       ON CONFLICT (source, read_state) DO UPDATE SET n = n + 1;
   END;
   CREATE TRIGGER places_counted_on_delete AFTER DELETE ON places BEGIN
     UPDATE place_counts SET n = n - 1 WHERE source = OLD.source AND read_state = OLD.read_state;
   END;
   CREATE TRIGGER places_counted_on_update AFTER UPDATE OF source, read_state ON places
     WHEN OLD.source IS NOT NEW.source OR OLD.read_state IS NOT NEW.read_state BEGIN
     UPDATE place_counts SET n = n - 1 WHERE source = OLD.source AND read_state = OLD.read_state;
     INSERT INTO place_counts (source, read_state, n) VALUES (NEW.source, NEW.read_state, 1)
       ON CONFLICT (source, read_state) DO UPDATE SET n = n + 1;
   END;`,
  // A tune whose header names no title, or that could not be read, sorts by the file name of its
  // first place read. `sort_text` is `sortText`: SQLite's own `lower` changes ASCII letters only.
  `UPDATE tunes SET sk_title = sort_text(COALESCE((
     SELECT file_name FROM places WHERE sid_hash = tunes.sid_hash AND read_state = 'read'
     ORDER BY id LIMIT 1), ''))
   WHERE sk_title = '' OR readable = 0;`,
  // `<?>` is HVSC's mark for not known, so a sort key holding it is brought to what `sortKeysOf` now
  // gives: a composer is missing, a title is the file name as a blank one is, and the artist is the
  // first known one, the start subtune's first. Only a key that is exactly `<?>` differs.
  `UPDATE tunes SET sk_composer = '' WHERE sk_composer = '<?>';
   UPDATE tunes SET sk_title = sort_text(COALESCE((
     SELECT file_name FROM places WHERE sid_hash = tunes.sid_hash AND read_state = 'read'
     ORDER BY id LIMIT 1), ''))
   WHERE sk_title = '<?>';
   UPDATE tunes SET sk_artist = sort_text(COALESCE((
     SELECT artist FROM subtune_covers
     WHERE sid_hash = tunes.sid_hash AND sort_text(artist) NOT IN ('', '<?>')
     ORDER BY (subtune = COALESCE(tunes.start_song, 1)) DESC, subtune, position LIMIT 1), ''))
   WHERE sk_artist = '<?>';`,
  // The search index (`search/search-index.ts`), created empty: filling it here would take seconds at
  // start. `search` holds no text, only the words of each tune; its rowid, `search_tunes.id` and
  // `tunes.rowid` are one number. FTS5 merging by itself makes some commits slow, so it is switched
  // off and the fill merges.
  `CREATE TABLE search_tunes (id INTEGER PRIMARY KEY, sid_hash TEXT NOT NULL UNIQUE, title_key TEXT NOT NULL);
   CREATE INDEX search_tunes_by_title ON search_tunes (title_key);
   CREATE VIRTUAL TABLE search USING fts5(composer, title, covers, other,
     content='', contentless_delete=1, prefix='1 2 3', tokenize='unicode61 remove_diacritics 0');
   INSERT INTO search (search, rank) VALUES ('automerge', 0);`,
  // A search row now holds STIL's whole-file entry and folds `´` and `ł đ ħ` differently, so every
  // row goes, for the fill to write again. `delete-all` empties FTS5 without visiting its rows.
  `INSERT INTO search (search) VALUES ('delete-all');
   DELETE FROM search_tunes;`,
  // A composer's own song is no longer a cover, which the STIL join decides: every tune is owed one
  // again, by the row of `hvsc_documents` that `hvsc/documents.ts` leaves while a re-join is owed.
  `INSERT INTO hvsc_documents (name, state, release, origin, signature)
     SELECT 'join', 'owed', 0, '', '' WHERE EXISTS (SELECT 1 FROM hvsc_documents)
     ON CONFLICT (name) DO NOTHING;`,
];

const RECORD_KEYS = ['settings', 'layout', 'window'] as const;

// SQLITE_CORRUPT and SQLITE_NOTADB: the file is there but is not a usable database.
const UNUSABLE_FILE_CODES: readonly unknown[] = [11, 26];

/** How long a write waits inside SQLite for another connection's lock before it fails. */
export const BUSY_TIMEOUT_MS = 15_000;

/**
 * The cache and map of a connection that writes. A deep page of the rows query probes the member
 * index tens of thousands of times: with SQLite's default 2 MB cache and no map each probe is a file
 * read and the page takes five times as long.
 */
export function useLargeCache(db: DatabaseSync): void {
  db.exec('PRAGMA cache_size = -65536');
  db.exec('PRAGMA mmap_size = 1073741824');
}

function openAndMigrate(path: string): DatabaseSync {
  const db = new DatabaseSync(path, { timeout: BUSY_TIMEOUT_MS });
  try {
    db.exec('PRAGMA journal_mode = WAL');
    useLargeCache(db);
    db.function('sort_text', { deterministic: true }, (value) => sortText(String(value)));
    const row = db.prepare('PRAGMA user_version').get();
    const applied = Number(row?.['user_version'] ?? 0);
    for (let version = applied; version < MIGRATIONS.length; version++) {
      db.exec('BEGIN');
      try {
        db.exec(MIGRATIONS[version]!);
        db.exec(`PRAGMA user_version = ${version + 1}`);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function setAside(path: string): string {
  const aside = `${path}.corrupt-${Date.now()}`;
  renameSync(path, aside);
  // A leftover journal belongs to the old file and would corrupt its replacement.
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(path + suffix)) renameSync(path + suffix, aside + suffix);
  }
  return aside;
}

/**
 * Opens the database at `path` (`':memory:'` allowed): WAL on, every migration applied, and a file
 * that is not a database set aside. The settings store and the collection share the one connection.
 */
export function openDatabase(path: string, log?: StoreLog): DatabaseSync {
  try {
    return openAndMigrate(path);
  } catch (error) {
    const code = (error as { errcode?: unknown }).errcode;
    if (path === ':memory:' || !UNUSABLE_FILE_CODES.includes(code)) throw error;
    const aside = setAside(path);
    log?.error(`${path} is not a usable database; moved it to ${aside} and started a new one`);
    return openAndMigrate(path);
  }
}

/** Opens (creating and migrating if need be) the database at `path`; `':memory:'` is allowed. */
export function openStore(path: string, options: OpenStoreOptions = {}): Store {
  return createStore(openDatabase(path, options.log), options);
}

/** The settings store on an open database. It owns the connection: `close()` closes `db`. */
export function createStore(db: DatabaseSync, options: OpenStoreOptions = {}): Store {
  const { log } = options;
  let closed = false;

  const parse = (json: string, what: string): unknown => {
    try {
      return JSON.parse(json) as unknown;
    } catch {
      log?.warn(`${what} holds unreadable JSON; loading it as missing`);
      return null;
    }
  };

  const readRecord = db.prepare('SELECT json FROM records WHERE key = ?');
  const readDevices = db.prepare('SELECT id, json FROM devices ORDER BY position');
  const writeRecord = db.prepare(
    'INSERT INTO records (key, json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json',
  );
  const clearDevices = db.prepare('DELETE FROM devices');
  const writeDevice = db.prepare('INSERT INTO devices (id, position, json) VALUES (?, ?, ?)');

  return {
    load() {
      const record = (key: (typeof RECORD_KEYS)[number]): unknown => {
        const row = readRecord.get(key);
        return row === undefined ? null : parse(String(row['json']), `record ${key}`);
      };
      return {
        settings: record('settings'),
        devices: readDevices
          .all()
          .map((row) => parse(String(row['json']), `device ${String(row['id'])}`)),
        layout: record('layout'),
        window: record('window'),
      };
    },

    save(patch) {
      db.exec('BEGIN IMMEDIATE');
      try {
        for (const key of RECORD_KEYS) {
          const value = patch[key];
          if (value !== undefined) writeRecord.run(key, JSON.stringify(value));
        }
        if (patch.devices !== undefined) {
          clearDevices.run();
          patch.devices.forEach((device, position) => {
            writeDevice.run(device.id, position, JSON.stringify(device));
          });
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}

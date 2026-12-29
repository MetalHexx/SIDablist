import type { DatabaseSync } from 'node:sqlite';
import type { SourceId, SourceStatus } from '@live-sid/core';
import type { SourceFile } from '../sources/source.js';

export type ReadState = 'pending' | 'read' | 'failed';

export interface SourceRow {
  readonly id: SourceId;
  readonly kind: 'folder';
  readonly path: string;
  readonly name: string;
  /** `removing` is stored only: the source is hidden and its rows are being deleted. */
  readonly status: SourceStatus | 'removing';
  readonly lastCaughtUp: number | null;
}

export interface PlaceRow {
  readonly id: number;
  readonly path: string;
  readonly fileName: string;
  readonly size: number;
  readonly modifiedMs: number;
  readonly sidHash: string | null;
  readonly readState: ReadState;
}

/** What a `tunes` row holds. Header text is kept as `parseSidFile` decoded it. */
export interface TuneRecord {
  readonly readable: boolean;
  readonly format: string | null;
  readonly version: number | null;
  readonly title: string;
  readonly composer: string;
  readonly released: string;
  readonly songs: number | null;
  readonly startSong: number | null;
  readonly clock: string | null;
  readonly chipModel: string | null;
  readonly sidCount: number | null;
  readonly fm: boolean;
}

/** The outcome of reading one place: its tune, or a failure to get its bytes at all. */
export type ReadResult =
  | { readonly place: number; readonly failed: true }
  | {
      readonly place: number;
      readonly failed?: false;
      readonly hash: string;
      readonly tune: TuneRecord;
      /** One entry per subtune, in order: its embedded length in ms, or null. Empty when unreadable. */
      readonly lengthsMs: readonly (number | null)[];
    };

export interface SourceCounts {
  /** Places listed. */
  readonly total: number;
  /** Places the reader has been through, whether or not they were readable tunes. */
  readonly read: number;
  /** Places read and hashed. */
  readonly tunes: number;
}

/**
 * Called inside the open transaction of every change to `places`, `tunes` or `subtunes` that
 * involves a hash, with the distinct hashes the change touched: those read, re-read, moved away
 * from, and removed. `tx` is the connection itself, so SQL run on it commits or rolls back with the
 * change. Do not begin or commit; a throw rolls the change back. The one exception is
 * `removeAllIfAlone`, which drops every tune without naming them.
 */
export type TunesChangedHook = (hashes: readonly string[], tx: DatabaseSync) => void;

export interface Tables {
  /** Returns the function that removes the hook. */
  onTunesChanged(hook: TunesChangedHook): () => void;

  insertSource(row: SourceRow): void;
  sources(): readonly SourceRow[];
  setSourceStatus(id: SourceId, status: SourceRow['status']): void;
  setCaughtUp(id: SourceId, ms: number): void;
  counts(id: SourceId): SourceCounts;
  /** Drops the `sources` row; the source's folders and places go first, in chunks. */
  deleteSource(id: SourceId): void;

  /** Creates the folder, and any ancestors, that are missing. The root is the empty path. */
  ensureFolders(source: SourceId, paths: readonly string[]): void;
  /** Folders of the source with an id above `afterId`, in id order, the root excluded. */
  foldersAfter(
    source: SourceId,
    afterId: number,
    limit: number,
  ): readonly { readonly id: number; readonly path: string }[];
  folderExists(source: SourceId, path: string): boolean;
  deleteFolders(ids: readonly number[]): void;

  place(source: SourceId, path: string): PlaceRow | undefined;
  /** The places that held `sidHash` when last read, with their source. */
  placesOfHash(sidHash: string): readonly (PlaceRow & { readonly source: SourceId })[];
  /** Sends a place back to pending, for the next read to take up. */
  markPending(place: number): void;
  /** Places of the source with an id above `afterId`, in id order. */
  placesAfter(source: SourceId, afterId: number, limit: number): readonly PlaceRow[];
  /** Adds the files no place has, and resets to pending the places whose size or time moved. */
  upsertFiles(source: SourceId, files: readonly SourceFile[]): { added: number; changed: number };
  /** Puts places that failed to read back to pending, for a catch-up to retry. */
  retryFailed(source: SourceId): void;
  pendingPlaces(source: SourceId, limit: number): readonly PlaceRow[];
  commitReads(results: readonly ReadResult[]): void;
  /** Removes places, then any tune left with no place. */
  removePlaces(ids: readonly number[]): void;
  /** Removes up to `limit` of the source's places; returns how many went. */
  removeSourcePlaces(source: SourceId, limit: number): number;
  /**
   * When no other source has a place, drops the source's places and folders and every tune and
   * subtune, in one transaction. `alongside` runs inside it, to drop what is derived from the
   * tunes: the `onTunesChanged` hooks are not called, as going tune by tune is what makes a removal
   * slow. False, with nothing done, when another source has places.
   */
  removeAllIfAlone(source: SourceId, alongside: () => void): boolean;

  /** Hashes of tunes above `afterHash`, in hash order. */
  tuneHashesAfter(afterHash: string, limit: number): readonly string[];
  /** Runs the hooks on these hashes in one transaction, for a change that lives outside the tables. */
  touchTunes(hashes: readonly string[]): void;
}

const parentOf = (path: string): string => path.slice(0, Math.max(path.lastIndexOf('/'), 0));
const nameOf = (path: string): string => path.slice(path.lastIndexOf('/') + 1);

export function createTables(db: DatabaseSync): Tables {
  const hooks = new Set<TunesChangedHook>();

  function write<T>(change: (touch: (hash: string | null | undefined) => void) => T): T {
    const touched = new Set<string>();
    db.exec('BEGIN');
    try {
      const result = change((hash) => {
        if (hash) touched.add(hash);
      });
      if (touched.size > 0) for (const hook of hooks) hook([...touched], db);
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const insertSourceRow = db.prepare(
    'INSERT INTO sources (id, kind, path, name, status, last_caught_up) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const allSources = db.prepare('SELECT * FROM sources ORDER BY rowid');
  const updateStatus = db.prepare('UPDATE sources SET status = ? WHERE id = ?');
  const updateCaughtUp = db.prepare('UPDATE sources SET last_caught_up = ? WHERE id = ?');
  const countStates = db.prepare(
    'SELECT read_state AS state, n FROM place_counts WHERE source = ? AND n > 0',
  );
  const sourceName = db.prepare('SELECT name FROM sources WHERE id = ?');
  const deleteSourceFolders = db.prepare('DELETE FROM folders WHERE source = ?');
  const deleteSourceRow = db.prepare('DELETE FROM sources WHERE id = ?');
  const deleteSourceCounts = db.prepare('DELETE FROM place_counts WHERE source = ?');

  const folderId = db.prepare('SELECT id FROM folders WHERE source = ? AND path = ?');
  const insertFolder = db.prepare(
    'INSERT INTO folders (source, parent, name, path) VALUES (?, ?, ?, ?)',
  );
  const selectFolders = db.prepare(
    "SELECT id, path FROM folders WHERE source = ? AND id > ? AND path <> '' ORDER BY id LIMIT ?",
  );
  const deleteFolder = db.prepare('DELETE FROM folders WHERE id = ?');

  const selectPlace = db.prepare('SELECT * FROM places WHERE source = ? AND path = ?');
  const selectPlacesOfHash = db.prepare(
    "SELECT * FROM places WHERE sid_hash = ? AND read_state = 'read' ORDER BY id",
  );
  const markPlacePending = db.prepare("UPDATE places SET read_state = 'pending' WHERE id = ?");
  const selectPlaceById = db.prepare('SELECT sid_hash FROM places WHERE id = ?');
  const selectPlacesAfter = db.prepare(
    'SELECT * FROM places WHERE source = ? AND id > ? ORDER BY id LIMIT ?',
  );
  const selectPending = db.prepare(
    "SELECT * FROM places WHERE source = ? AND read_state = 'pending' ORDER BY id LIMIT ?",
  );
  const selectSourcePlaceIds = db.prepare('SELECT id FROM places WHERE source = ? LIMIT ?');
  const insertPlace = db.prepare(
    'INSERT INTO places (source, folder, file_name, path, size, modified_ms) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const restatPlace = db.prepare(
    "UPDATE places SET size = ?, modified_ms = ?, read_state = 'pending' WHERE id = ?",
  );
  const retry = db.prepare(
    "UPDATE places SET read_state = 'pending' WHERE source = ? AND read_state = 'failed'",
  );
  const markRead = db.prepare("UPDATE places SET sid_hash = ?, read_state = 'read' WHERE id = ?");
  const markFailed = db.prepare("UPDATE places SET read_state = 'failed' WHERE id = ?");
  const deletePlace = db.prepare('DELETE FROM places WHERE id = ?');
  const selectTuneHashes = db.prepare(
    'SELECT sid_hash FROM tunes WHERE sid_hash > ? ORDER BY sid_hash LIMIT ?',
  );
  const hashHasPlace = db.prepare('SELECT 1 AS found FROM places WHERE sid_hash = ? LIMIT 1');

  const upsertTune = db.prepare(
    `INSERT INTO tunes (sid_hash, readable, format, version, title, composer, released, songs,
       start_song, clock, chip_model, sid_count, fm)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (sid_hash) DO UPDATE SET readable = excluded.readable, format = excluded.format,
       version = excluded.version, title = excluded.title, composer = excluded.composer,
       released = excluded.released, songs = excluded.songs, start_song = excluded.start_song,
       clock = excluded.clock, chip_model = excluded.chip_model, sid_count = excluded.sid_count,
       fm = excluded.fm`,
  );
  const insertUnreadableTune = db.prepare(
    `INSERT OR IGNORE INTO tunes (sid_hash, readable, title, composer, released, fm)
     VALUES (?, 0, ?, '', '', 0)`,
  );
  const upsertSubtune = db.prepare(
    `INSERT INTO subtunes (sid_hash, subtune, length_ms) VALUES (?, ?, ?)
     ON CONFLICT (sid_hash, subtune) DO UPDATE SET length_ms = excluded.length_ms`,
  );
  const deleteSubtunes = db.prepare('DELETE FROM subtunes WHERE sid_hash = ?');
  const deleteTune = db.prepare('DELETE FROM tunes WHERE sid_hash = ?');
  const otherSourceWithPlaces = db.prepare(
    'SELECT 1 AS found FROM place_counts WHERE source <> ? AND n > 0 LIMIT 1',
  );
  const deleteSourcePlaces = db.prepare('DELETE FROM places WHERE source = ?');
  // With no WHERE and no trigger, SQLite empties a table and its indexes without visiting each row.
  const deleteAllSubtunes = db.prepare('DELETE FROM subtunes');
  const deleteAllTunes = db.prepare('DELETE FROM tunes');

  const toPlace = (row: Record<string, unknown>): PlaceRow => ({
    id: Number(row['id']),
    path: String(row['path']),
    fileName: String(row['file_name']),
    size: Number(row['size']),
    modifiedMs: Number(row['modified_ms']),
    sidHash: row['sid_hash'] === null ? null : String(row['sid_hash']),
    readState: String(row['read_state']) as ReadState,
  });

  function ensureFolder(source: SourceId, path: string): number {
    const found = folderId.get(source, path);
    if (found !== undefined) return Number(found['id']);
    if (path === '') {
      const root = sourceName.get(source);
      return Number(
        insertFolder.run(source, null, String(root?.['name'] ?? ''), '').lastInsertRowid,
      );
    }
    const parent = ensureFolder(source, parentOf(path));
    return Number(insertFolder.run(source, parent, nameOf(path), path).lastInsertRowid);
  }

  /** Deletes a tune, and its subtunes, that no place points at any more. */
  function dropIfOrphan(hash: string): void {
    if (hashHasPlace.get(hash) !== undefined) return;
    deleteSubtunes.run(hash);
    deleteTune.run(hash);
  }

  function removeWithin(ids: readonly number[], touch: (hash: string | null) => void): void {
    const hashes = new Set<string>();
    for (const id of ids) {
      const row = selectPlaceById.get(id);
      if (row === undefined) continue;
      deletePlace.run(id);
      if (row['sid_hash'] !== null) hashes.add(String(row['sid_hash']));
    }
    for (const hash of hashes) {
      touch(hash);
      dropIfOrphan(hash);
    }
  }

  return {
    onTunesChanged(hook) {
      hooks.add(hook);
      return () => {
        hooks.delete(hook);
      };
    },

    insertSource(row) {
      insertSourceRow.run(row.id, row.kind, row.path, row.name, row.status, row.lastCaughtUp);
    },

    sources() {
      return allSources.all().map((row) => ({
        id: String(row['id']),
        kind: 'folder' as const,
        path: String(row['path']),
        name: String(row['name']),
        status: String(row['status']) as SourceRow['status'],
        lastCaughtUp: row['last_caught_up'] === null ? null : Number(row['last_caught_up']),
      }));
    },

    setSourceStatus(id, status) {
      updateStatus.run(status, id);
    },

    setCaughtUp(id, ms) {
      updateCaughtUp.run(ms, id);
    },

    counts(id) {
      let total = 0;
      let read = 0;
      let tunes = 0;
      for (const row of countStates.all(id)) {
        const n = Number(row['n']);
        total += n;
        if (row['state'] !== 'pending') read += n;
        if (row['state'] === 'read') tunes += n;
      }
      return { total, read, tunes };
    },

    deleteSource(id) {
      deleteSourceFolders.run(id);
      deleteSourceCounts.run(id);
      deleteSourceRow.run(id);
    },

    ensureFolders(source, paths) {
      write(() => {
        ensureFolder(source, '');
        for (const path of paths) ensureFolder(source, path);
      });
    },

    foldersAfter(source, afterId, limit) {
      return selectFolders
        .all(source, afterId, limit)
        .map((row) => ({ id: Number(row['id']), path: String(row['path']) }));
    },

    folderExists(source, path) {
      return folderId.get(source, path) !== undefined;
    },

    deleteFolders(ids) {
      write(() => {
        for (const id of ids) deleteFolder.run(id);
      });
    },

    place(source, path) {
      const row = selectPlace.get(source, path);
      return row === undefined ? undefined : toPlace(row);
    },

    placesOfHash(sidHash) {
      return selectPlacesOfHash
        .all(sidHash)
        .map((row) => ({ ...toPlace(row), source: String(row['source']) }));
    },

    markPending(place) {
      markPlacePending.run(place);
    },

    placesAfter(source, afterId, limit) {
      return selectPlacesAfter.all(source, afterId, limit).map(toPlace);
    },

    upsertFiles(source, files) {
      return write((touch) => {
        let added = 0;
        let changed = 0;
        for (const file of files) {
          const row = selectPlace.get(source, file.path);
          if (row === undefined) {
            const folder = ensureFolder(source, parentOf(file.path));
            insertPlace.run(
              source,
              folder,
              nameOf(file.path),
              file.path,
              file.size,
              file.modifiedMs,
            );
            added++;
          } else if (
            Number(row['size']) !== file.size ||
            Number(row['modified_ms']) !== file.modifiedMs
          ) {
            restatPlace.run(file.size, file.modifiedMs, Number(row['id']));
            touch(row['sid_hash'] === null ? null : String(row['sid_hash']));
            changed++;
          }
        }
        return { added, changed };
      });
    },

    retryFailed(source) {
      retry.run(source);
    },

    pendingPlaces(source, limit) {
      return selectPending.all(source, limit).map(toPlace);
    },

    commitReads(results) {
      write((touch) => {
        const replaced = new Set<string>();
        for (const result of results) {
          const row = selectPlaceById.get(result.place);
          if (row === undefined) continue;
          if (result.failed) {
            markFailed.run(result.place);
            continue;
          }
          const { hash, tune } = result;
          if (tune.readable) {
            upsertTune.run(
              hash,
              1,
              tune.format,
              tune.version,
              tune.title,
              tune.composer,
              tune.released,
              tune.songs,
              tune.startSong,
              tune.clock,
              tune.chipModel,
              tune.sidCount,
              tune.fm ? 1 : 0,
            );
            result.lengthsMs.forEach((length, index) => {
              upsertSubtune.run(hash, index + 1, length);
            });
          } else {
            insertUnreadableTune.run(hash, tune.title);
          }
          markRead.run(hash, result.place);
          touch(hash);
          const before = row['sid_hash'] === null ? null : String(row['sid_hash']);
          if (before !== null && before !== hash) {
            touch(before);
            replaced.add(before);
          }
        }
        for (const hash of replaced) dropIfOrphan(hash);
      });
    },

    removePlaces(ids) {
      write((touch) => removeWithin(ids, touch));
    },

    removeSourcePlaces(source, limit) {
      const ids = selectSourcePlaceIds.all(source, limit).map((row) => Number(row['id']));
      if (ids.length > 0) write((touch) => removeWithin(ids, touch));
      return ids.length;
    },

    removeAllIfAlone(source, alongside) {
      if (otherSourceWithPlaces.get(source) !== undefined) return false;
      write(() => {
        alongside();
        deleteAllSubtunes.run();
        deleteAllTunes.run();
        deleteSourcePlaces.run(source);
        deleteSourceFolders.run(source);
      });
      return true;
    },

    tuneHashesAfter(afterHash, limit) {
      return selectTuneHashes.all(afterHash, limit).map((row) => String(row['sid_hash']));
    },

    touchTunes(hashes) {
      write((touch) => {
        for (const hash of hashes) touch(hash);
      });
    },
  };
}

import { readFile, stat } from 'node:fs/promises';
import type { DatabaseSync } from 'node:sqlite';
import { searchKey, type SourceId } from '@live-sid/core';
import { decodeWindows1252 } from '@sidablist/core';
import { createWriteTurns, type WriteTurns } from '../collection/slices.js';
import type { Tables, TunesChangedHook } from '../collection/tables.js';
import type { StoreLog } from '../store.js';
import { findRootAbove, findRootsBeneath, type HvscRoot } from './detect.js';
import { readRelease, type ReleaseRead } from './release.js';
import { parseSonglengths } from './songlengths.js';
import { parseStil } from './stil.js';

export interface DocumentsOptions {
  readonly db: DatabaseSync;
  readonly tables: Tables;
  readonly log: StoreLog;
  /** Called after each batch of tunes is re-joined, so the collection can announce the change. */
  readonly onBatch: () => void;
  /** Awaited before each of `update`'s writes. Default: its own, which never waits. */
  readonly turns?: WriteTurns;
}

/** The part of a source that detection needs. */
export interface DocumentSource {
  readonly id: SourceId;
  /** The source's folder on this machine. */
  readonly path: string;
}

export interface Documents {
  /** Joins tunes to the stored documents. Register it with `Tables.onTunesChanged`. */
  readonly join: TunesChangedHook;
  /**
   * Looks for HVSC beneath and above the source after its walk, stores the documents of the best
   * release found when they are new or newer than the stored ones, and re-joins the tunes the
   * change reaches. Never rejects: a document that cannot be read is recorded as unreadable.
   */
  update(
    source: DocumentSource,
    folders: ReadonlySet<string>,
    stopped: () => boolean,
  ): Promise<void>;
  /** Drops what detection recorded for a source that is gone. */
  forget(source: SourceId): void;
}

type DocumentName = 'stil' | 'songlengths';

/** How long parsing, or writing, runs before it lets the event loop go. */
const SLICE_MS = 8;
const DECODE_CHUNK = 256 * 1024;
/** A document larger than this is not a document: the real STIL is about 4 MB. */
const MAX_DOCUMENT_BYTES = 256 * 1024 * 1024;
/** Rows deleted per transaction while a replaced release's rows are swept. */
const SWEEP_STEP = 2000;
/** Tunes re-joined per transaction. */
const JOIN_BATCH = 50;
/**
 * The row of `hvsc_documents` that says every tune is owed a re-join. It is written before the
 * document that owes it is recorded and deleted when the re-join ends, so a quit between the two
 * leaves it for the next walk.
 */
const JOIN_OWED = 'join';

const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
const reasonOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Windows-1252 is one byte a character, so the bytes can be decoded in pieces. */
async function decodeInSlices(bytes: Uint8Array, stopped: () => boolean): Promise<string | null> {
  const parts: string[] = [];
  let started = performance.now();
  for (let from = 0; from < bytes.length; from += DECODE_CHUNK) {
    parts.push(decodeWindows1252(bytes.subarray(from, from + DECODE_CHUNK)));
    if (performance.now() - started >= SLICE_MS) {
      await yieldToLoop();
      if (stopped()) return null;
      started = performance.now();
    }
  }
  return parts.join('');
}

/**
 * Pulls `items` through `write` in batches, one batch per slice of time, each after a turn. Returns
 * how many there were, or `null` when told to stop.
 */
async function drain<T>(
  items: Iterable<T>,
  write: (batch: readonly T[]) => void,
  turns: WriteTurns,
  stopped: () => boolean,
): Promise<number | null> {
  let batch: T[] = [];
  let count = 0;
  let started = performance.now();
  for (const item of items) {
    batch.push(item);
    count++;
    if (performance.now() - started >= SLICE_MS) {
      await turns.turn();
      if (stopped()) return null;
      write(batch);
      batch = [];
      await yieldToLoop();
      if (stopped()) return null;
      started = performance.now();
    }
  }
  if (batch.length > 0) {
    await turns.turn();
    if (stopped()) return null;
    write(batch);
  }
  return count;
}

const text = (value: unknown): string => String(value);
const maybeText = (value: unknown): string | null => (value === null ? null : String(value));
/** A name folded, without a handle in brackets: how a cover's artist and a composer are compared. */
const nameKey = (name: string): string => searchKey(name.replace(/\([^)]*\)/g, ''));

/** The stored documents, and the join of tunes to them. See the module specs for the rules. */
export function createDocuments(options: DocumentsOptions): Documents {
  const { db, tables, log, onBatch } = options;
  const turns = options.turns ?? createWriteTurns();
  let chain: Promise<void> = Promise.resolve();

  function inTransaction(change: () => void): void {
    db.exec('BEGIN IMMEDIATE');
    try {
      change();
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  const selectDocument = db.prepare('SELECT * FROM hvsc_documents WHERE name = ?');
  const deleteDocument = db.prepare('DELETE FROM hvsc_documents WHERE name = ?');
  const putDocument = db.prepare(
    `INSERT INTO hvsc_documents (name, state, release, origin, signature) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT (name) DO UPDATE SET state = excluded.state, release = excluded.release,
       origin = excluded.origin, signature = excluded.signature`,
  );
  const putSonglength = db.prepare(
    `INSERT INTO hvsc_songlengths (md5, path, lengths_ms, gen) VALUES (?, ?, ?, ?)
     ON CONFLICT (md5) DO UPDATE SET path = excluded.path, lengths_ms = excluded.lengths_ms,
       gen = excluded.gen`,
  );
  const putStil = db.prepare(
    `INSERT INTO hvsc_stil (path, subtune, author, name, comment, gen) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT (path, subtune) DO UPDATE SET author = excluded.author, name = excluded.name,
       comment = excluded.comment, gen = excluded.gen`,
  );
  const deleteStilCovers = db.prepare(
    'DELETE FROM hvsc_stil_covers WHERE path = ? AND subtune = ?',
  );
  const putStilCover = db.prepare(
    `INSERT INTO hvsc_stil_covers (path, subtune, position, song, album, timestamp, artist, gen)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const sweptWith = {
    songlengths: ['hvsc_songlengths'],
    stil: ['hvsc_stil', 'hvsc_stil_covers'],
  } as const;
  const sweepStatements = {
    hvsc_songlengths: db.prepare(
      'DELETE FROM hvsc_songlengths WHERE rowid > ? AND rowid <= ? AND gen <> ?',
    ),
    hvsc_stil: db.prepare('DELETE FROM hvsc_stil WHERE rowid > ? AND rowid <= ? AND gen <> ?'),
    hvsc_stil_covers: db.prepare(
      'DELETE FROM hvsc_stil_covers WHERE rowid > ? AND rowid <= ? AND gen <> ?',
    ),
  };
  const maxRowids = {
    hvsc_songlengths: db.prepare('SELECT COALESCE(MAX(rowid), 0) AS top FROM hvsc_songlengths'),
    hvsc_stil: db.prepare('SELECT COALESCE(MAX(rowid), 0) AS top FROM hvsc_stil'),
    hvsc_stil_covers: db.prepare('SELECT COALESCE(MAX(rowid), 0) AS top FROM hvsc_stil_covers'),
  };
  const selectRoots = db.prepare('SELECT strip, add_prefix FROM hvsc_roots WHERE source = ?');
  const deleteRoots = db.prepare('DELETE FROM hvsc_roots WHERE source = ?');
  const insertRoot = db.prepare(
    'INSERT OR IGNORE INTO hvsc_roots (source, strip, add_prefix) VALUES (?, ?, ?)',
  );

  const selectTune = db.prepare(
    'SELECT readable, songs, start_song, composer FROM tunes WHERE sid_hash = ?',
  );
  const selectSonglength = db.prepare(
    'SELECT path, lengths_ms FROM hvsc_songlengths WHERE md5 = ?',
  );
  const selectPlaceRoots = db.prepare(
    `SELECT p.path AS place, r.strip AS strip, r.add_prefix AS add_prefix
     FROM places p JOIN hvsc_roots r ON r.source = p.source
     WHERE p.sid_hash = ? AND p.read_state = 'read'`,
  );
  const selectStil = db.prepare(
    'SELECT subtune, author, name, comment FROM hvsc_stil WHERE path = ?',
  );
  const selectCovers = db.prepare(
    `SELECT subtune, song, album, timestamp, artist FROM hvsc_stil_covers
     WHERE path = ? ORDER BY subtune, position`,
  );
  const putTuneHvsc = db.prepare(
    `INSERT INTO tune_hvsc (sid_hash, path) VALUES (?, ?)
     ON CONFLICT (sid_hash) DO UPDATE SET path = excluded.path`,
  );
  const deleteTuneHvsc = db.prepare('DELETE FROM tune_hvsc WHERE sid_hash = ?');
  const deleteJoinedCovers = db.prepare('DELETE FROM subtune_covers WHERE sid_hash = ?');
  const insertJoinedCover = db.prepare(
    `INSERT INTO subtune_covers (sid_hash, subtune, position, song, album, timestamp, artist)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const updateSubtune = db.prepare(
    `UPDATE subtunes SET length_ms = COALESCE(?, length_ms), stil_title = ?, stil_artist = ?,
       stil_composer = ?, stil_comment = ?, stil_name = ? WHERE sid_hash = ? AND subtune = ?`,
  );

  /** The tune's path in HVSC: its Songlengths entry first, else a read place inside a detected root. */
  function hvscPathOf(hash: string, listed: string | null): string | null {
    if (listed) return listed;
    for (const row of selectPlaceRoots.all(hash)) {
      const place = text(row['place']);
      const strip = text(row['strip']);
      const add = text(row['add_prefix']);
      if (strip !== '' && !place.startsWith(`${strip}/`)) continue;
      const rest = strip === '' ? place : place.slice(strip.length + 1);
      return `/${add === '' ? '' : `${add}/`}${rest}`;
    }
    return null;
  }

  function joinTune(hash: string): void {
    const tune = selectTune.get(hash);
    if (tune === undefined) {
      deleteTuneHvsc.run(hash);
      deleteJoinedCovers.run(hash);
      return;
    }
    const lengthRow = selectSonglength.get(hash);
    const listed = lengthRow === undefined ? '' : text(lengthRow['path']);
    const path = hvscPathOf(hash, listed === '' ? null : listed);
    if (path === null) deleteTuneHvsc.run(hash);
    else putTuneHvsc.run(hash, path);
    deleteJoinedCovers.run(hash);
    if (Number(tune['readable']) !== 1) return;

    const lengths =
      lengthRow === undefined ? [] : text(lengthRow['lengths_ms']).split(' ').map(Number);
    const own = path === null ? [] : selectStil.all(path);
    const quoted = path === null ? [] : selectCovers.all(path);
    const songs = Number(tune['songs'] ?? 0);
    const start = Number(tune['start_song'] ?? 1);
    for (let subtune = 1; subtune <= songs; subtune++) {
      // The whole-file fields fill what the subtune's own `(#n)` fields leave out.
      const wholeFile = songs === 1 || subtune === start;
      const fields = own.find((row) => Number(row['subtune']) === subtune);
      const whole = wholeFile ? own.find((row) => Number(row['subtune']) === 0) : undefined;
      let covers = quoted.filter((row) => Number(row['subtune']) === subtune);
      if (covers.length === 0 && wholeFile) {
        covers = quoted.filter((row) => Number(row['subtune']) === 0);
      }
      // A composer's own song is not a cover: the credit keeps the song's name, not the artist.
      const author = maybeText(fields?.['author'] ?? whole?.['author'] ?? null);
      const composer = nameKey(author ?? text(tune['composer']));
      covers = covers.map((row) =>
        composer !== '' && nameKey(text(row['artist'])) === composer ? { ...row, artist: '' } : row,
      );
      const first = covers[0];
      updateSubtune.run(
        lengths[subtune - 1] ?? null,
        first === undefined || text(first['song']) === '' ? null : text(first['song']),
        first === undefined || text(first['artist']) === '' ? null : text(first['artist']),
        author,
        maybeText(fields?.['comment'] ?? whole?.['comment'] ?? null),
        maybeText(fields?.['name'] ?? whole?.['name'] ?? null),
        hash,
        subtune,
      );
      covers.forEach((row, position) => {
        insertJoinedCover.run(
          hash,
          subtune,
          position,
          text(row['song']),
          maybeText(row['album']),
          maybeText(row['timestamp']),
          text(row['artist']),
        );
      });
    }
  }

  const join: TunesChangedHook = (hashes) => {
    for (const hash of hashes) joinTune(hash);
  };

  /** Deletes the rows of a document's tables that its load did not write, a range of rowids at a time. */
  async function sweep(name: DocumentName, gen: number, stopped: () => boolean): Promise<void> {
    for (const table of sweptWith[name]) {
      const top = Number(maxRowids[table].get()?.['top'] ?? 0);
      for (let from = 0; from < top; from += SWEEP_STEP) {
        await turns.turn();
        if (stopped()) return;
        sweepStatements[table].run(from, from + SWEEP_STEP, gen);
        await yieldToLoop();
      }
    }
  }

  async function parseInto(
    name: DocumentName,
    content: string,
    gen: number,
    stopped: () => boolean,
  ): Promise<number | null> {
    if (name === 'songlengths') {
      return drain(
        parseSonglengths(content),
        (batch) =>
          inTransaction(() => {
            for (const entry of batch) {
              putSonglength.run(entry.md5, entry.path, entry.lengthsMs.join(' '), gen);
            }
          }),
        turns,
        stopped,
      );
    }
    return drain(
      parseStil(content),
      (batch) =>
        inTransaction(() => {
          for (const entry of batch) {
            for (const subtune of entry.subtunes) {
              putStil.run(
                entry.path,
                subtune.subtune,
                subtune.author,
                subtune.name,
                subtune.comment,
                gen,
              );
              deleteStilCovers.run(entry.path, subtune.subtune);
              subtune.covers.forEach((cover, position) => {
                putStilCover.run(
                  entry.path,
                  subtune.subtune,
                  position,
                  cover.song,
                  cover.album,
                  cover.timestamp,
                  cover.artist,
                  gen,
                );
              });
            }
          }
        }),
      turns,
      stopped,
    );
  }

  /** Reads, parses and stores one document. `'stopped'` leaves the stored state as it was. */
  async function load(
    name: DocumentName,
    file: string,
    release: number | null,
    signature: string,
    stopped: () => boolean,
  ): Promise<'read' | 'unreadable' | 'stopped'> {
    let state: 'read' | 'unreadable' = 'unreadable';
    try {
      if ((await stat(file)).size > MAX_DOCUMENT_BYTES) throw new Error('the file is too large');
      const content = await decodeInSlices(await readFile(file), stopped);
      if (content === null) return 'stopped';
      const gen = Date.now();
      const count = await parseInto(name, content, gen, stopped);
      if (count === null) return 'stopped';
      if (count > 0) {
        await sweep(name, gen, stopped);
        if (stopped()) return 'stopped';
        state = 'read';
      }
    } catch (error) {
      log.warn(`HVSC ${name} at ${file} could not be read: ${reasonOf(error)}`);
    }
    await turns.turn();
    if (stopped()) return 'stopped';
    if (state === 'read') putDocument.run(JOIN_OWED, 'owed', 0, '', '');
    putDocument.run(name, state, release, file, signature);
    return state;
  }

  function wanted(name: DocumentName, release: number | null, signature: string): boolean {
    const stored = selectDocument.get(name);
    if (stored === undefined) return true;
    const have = Number(stored['release'] ?? 0);
    const next = release ?? 0;
    if (next !== have) return next > have;
    return text(stored['state']) === 'unreadable' && text(stored['signature']) !== signature;
  }

  async function signatureOf(file: string): Promise<string> {
    try {
      const info = await stat(file);
      return `${info.size}:${Math.floor(info.mtimeMs)}`;
    } catch {
      return 'missing';
    }
  }

  /** Makes the stored roots of the source the ones found; true when that changed anything. */
  function replaceRoots(source: SourceId, roots: readonly HvscRoot[]): boolean {
    const key = (strip: string, add: string): string => `${strip}\u0000${add}`;
    const before = selectRoots
      .all(source)
      .map((row) => key(text(row['strip']), text(row['add_prefix'])))
      .sort();
    const after = roots.map((root) => key(root.strip, root.add)).sort();
    if (before.length === after.length && before.every((value, index) => value === after[index])) {
      return false;
    }
    inTransaction(() => {
      deleteRoots.run(source);
      for (const root of roots) insertRoot.run(source, root.strip, root.add);
    });
    return true;
  }

  async function rejoinAll(stopped: () => boolean): Promise<void> {
    for (let after = ''; !stopped();) {
      const hashes = tables.tuneHashesAfter(after, JOIN_BATCH);
      if (hashes.length === 0) return;
      after = hashes[hashes.length - 1]!;
      await turns.turn();
      if (stopped()) return;
      tables.touchTunes(hashes);
      onBatch();
      await yieldToLoop();
    }
  }

  async function rejoinSource(source: SourceId, stopped: () => boolean): Promise<void> {
    for (let after = 0; !stopped();) {
      const places = tables.placesAfter(source, after, JOIN_BATCH);
      if (places.length === 0) return;
      after = places[places.length - 1]!.id;
      const hashes = [
        ...new Set(places.flatMap((place) => (place.sidHash ? [place.sidHash] : []))),
      ];
      if (hashes.length > 0) {
        await turns.turn();
        if (stopped()) return;
        tables.touchTunes(hashes);
        onBatch();
      }
      await yieldToLoop();
    }
  }

  async function refresh(
    source: DocumentSource,
    folders: ReadonlySet<string>,
    stopped: () => boolean,
  ): Promise<void> {
    const roots = await findRootsBeneath(source.path, folders);
    const above = await findRootAbove(source.path);
    if (above) roots.push(above);
    await turns.turn();
    if (stopped()) return;
    const rootsChanged = replaceRoots(source.id, roots);

    const releases = await Promise.all(
      roots.map(async (root): Promise<ReleaseRead> =>
        root.releaseFile === null
          ? { state: 'read', release: null }
          : readRelease(root.releaseFile),
      ),
    );
    const releaseOf = (read: ReleaseRead): number | null =>
      read.state === 'read' ? read.release : null;
    let best = 0;
    releases.forEach((read, index) => {
      if ((releaseOf(read) ?? 0) > (releaseOf(releases[best]!) ?? 0)) best = index;
    });
    const root = roots[best];
    const read = releases[best];
    if (root !== undefined && read !== undefined) {
      const release = releaseOf(read);
      if (root.releaseFile !== null) {
        await turns.turn();
        if (stopped()) return;
        putDocument.run('release', read.state, release, root.releaseFile, '');
      }
      const files: readonly (readonly [DocumentName, string])[] = [
        ['stil', root.stilFile],
        ['songlengths', root.songlengthsFile],
      ];
      for (const [name, file] of files) {
        const signature = await signatureOf(file);
        if (!wanted(name, release, signature)) continue;
        const outcome = await load(name, file, release, signature, stopped);
        if (outcome === 'stopped') return;
      }
    }
    if (selectDocument.get(JOIN_OWED) !== undefined) {
      await rejoinAll(stopped);
      await turns.turn();
      if (!stopped()) deleteDocument.run(JOIN_OWED);
    } else if (rootsChanged) await rejoinSource(source.id, stopped);
  }

  return {
    join,

    update(source, folders, stopped) {
      chain = chain.then(async () => {
        try {
          if (!stopped()) await refresh(source, folders, stopped);
        } catch (error) {
          log.error(`looking for HVSC in ${source.path}: ${reasonOf(error)}`);
        }
      });
      return chain;
    },

    forget(source) {
      deleteRoots.run(source);
    },
  };
}

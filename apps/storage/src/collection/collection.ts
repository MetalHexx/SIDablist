import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import { basename, isAbsolute, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { TuneIndexRecord } from '@sidablist/analysis';
import type {
  NodeRef,
  RowsPage,
  RowsQuery,
  SourceId,
  SourceInfo,
  SourceStatus,
  SubtuneRow,
  TreeNodeInfo,
} from '@live-sid/core';
import { createDocuments } from '../hvsc/documents.js';
import { createIndexStore } from '../index/index-store.js';
import { createQueries } from '../index/queries.js';
import { createScanRecords } from '../index/scan-records.js';
import { createSearchIndex } from '../search/search-index.js';
import { createFolderSource, type FolderSourceOptions } from '../sources/folder-source.js';
import { isSidPath, type Source, type SourceChange, type SourceFile } from '../sources/source.js';
import type { StoreLog } from '../store.js';
import { catchUp } from './catch-up.js';
import { md5Of, readPending } from './reader.js';
import { removeAtOnce, worthRemovingAtOnce } from './remove-at-once.js';
import {
  createWriteTurns,
  createYielder,
  ROW_CHUNK,
  yieldToLoop,
  type WriteTurns,
} from './slices.js';
import { createTables, type SourceRow, type Tables, type TunesChangedHook } from './tables.js';

export interface CollectionOptions {
  readonly log: StoreLog;
  /** How often an offline source is checked for its root coming back. Default 5000. */
  readonly offlinePollMs?: number;
  /** How long after a watcher fails on a reachable root before it is restarted. Default 5000. */
  readonly watchRetryMs?: number;
  /** At most one `collection-changed` per this long. Default 2000. */
  readonly changedIntervalMs?: number;
  /** At most one `sources` progress broadcast per this long. Default 250. */
  readonly progressIntervalMs?: number;
  /** Timing of the folder sources' watchers. */
  readonly folderWatch?: Pick<FolderSourceOptions, 'debounceMs' | 'rootCheckMs'>;
  /** The turns at writing, shared with whatever else writes the database. Default: its own. */
  readonly turns?: WriteTurns;
  /**
   * Removes a source in one transaction, rejecting with nothing done when it cannot. Default:
   * `removeAtOnce` on this connection, which holds this thread while it runs.
   */
  readonly removeAtOnce?: (source: SourceId) => Promise<void>;
  /** Forces how every removal is done, for specs. Default: whichever `worthRemovingAtOnce` picks. */
  readonly removal?: 'at-once' | 'rows';
}

export interface Collection {
  /** The sources in the order they were added, with their live counts. */
  sources(): readonly SourceInfo[];
  /** Rejects with a reason when `path` is not an existing folder, or is already a source. */
  addFolder(path: string): Promise<SourceInfo>;
  /**
   * Resolves once the source is no longer one: gone from `sources()` and no longer read or watched.
   * Its places, folders and any tune left with no place are deleted afterwards in the background:
   * in one transaction when that is cheaper (`worthRemovingAtOnce`), else in short slices, with
   * `collection-changed` as they go. A start that finds one half deleted finishes it.
   */
  removeSource(id: SourceId): Promise<void>;
  /** Starts every persisted source: a catch-up for each, or offline when its root is missing. */
  resume(): void;
  /** `sources` changed: a status moved, or progress did (throttled). Returns the unsubscribe. */
  onSourcesChanged(listener: (sources: readonly SourceInfo[]) => void): () => void;
  /** Something in the places, tunes or folders changed (coalesced). Returns the unsubscribe. */
  onCollectionChanged(listener: (revision: number) => void): () => void;
  /**
   * Runs inside the transaction of every change to places, tunes or subtunes that names its tunes,
   * so what is kept in step with them commits or rolls back together. A removal in one transaction
   * names none and runs only the collection's own join, index and search drop. See
   * `TunesChangedHook`.
   */
  onTunesChanged(hook: TunesChangedHook): () => void;
  /**
   * Stores a scan record, moves its tune into its BPM and Key nodes and announces the change. While
   * a removal has the database this returns at once, the record is stored when it ends, and a
   * failure is logged.
   */
  putScanRecord(record: TuneIndexRecord): void;
  /** The stored record, or null. It outlives its tune's removal. */
  getScanRecord(sidHash: string, subtune: number): TuneIndexRecord | null;
  /**
   * The bytes of the tune with this hash, read from the first place that still holds them, or null
   * when none does. A place whose file no longer hashes to `sidHash` is sent back to pending and its
   * source catches up; a place whose source is offline is skipped.
   */
  readTune(sidHash: string): Promise<Uint8Array | null>;
  /**
   * The Browser's three questions, answered from the index in one synchronous call each. `tree` and
   * `rows` throw for a node that is not there; see `Queries` in `index/queries.ts`.
   */
  tree(node: NodeRef | null, search: string | null): readonly TreeNodeInfo[];
  rows(query: RowsQuery): RowsPage;
  subtunes(sidHash: string): readonly SubtuneRow[];
  /** Stops watchers, timers and jobs. Does not close the database. Idempotent. */
  close(): void;
}

const DEFAULT_OFFLINE_POLL_MS = 5000;
const DEFAULT_WATCH_RETRY_MS = 5000;
const DEFAULT_CHANGED_INTERVAL_MS = 2000;
const DEFAULT_PROGRESS_INTERVAL_MS = 250;
/** Watcher changes statted at once. */
const CHANGE_BATCH = 200;
/** The search index is filled once this many tunes wait for a row, */
const FILL_AT = 64;
/** or this long after the first of them. */
const FILL_DELAY_MS = 500;

interface Runtime {
  readonly row: SourceRow;
  readonly source: Source;
  status: SourceStatus;
  removed: boolean;
  /** Jobs queued or running. */
  jobs: number;
  /** The end of the job chain: one source's jobs never overlap. */
  tail: Promise<void>;
  stopWatching: (() => void) | undefined;
  /** The pending offline check, or the pending watcher restart. */
  timer: NodeJS.Timeout | undefined;
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Runs now when `intervalMs` has passed since the last run, else once more when it has. */
function createThrottle(run: () => void, intervalMs: number) {
  let timer: NodeJS.Timeout | undefined;
  let last = -Infinity;
  const fire = (): void => {
    clearTimeout(timer);
    timer = undefined;
    last = Date.now();
    run();
  };
  return {
    call(): void {
      if (timer) return;
      const wait = last + intervalMs - Date.now();
      if (wait <= 0) {
        fire();
      } else {
        timer = setTimeout(fire, wait);
        timer.unref();
      }
    },
    /** Runs now and drops any run waiting. */
    now: fire,
    cancel(): void {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

const sameFolder = (a: string, b: string): boolean =>
  process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;

/**
 * The collection: sources, the places and tunes read from them, and the change events about both.
 * Everything runs on `db`, the connection the settings store shares, but a removal in one
 * transaction, which `removeAtOnce` may run elsewhere while `turns` holds every write here back.
 * Each source has one chain of jobs (catch-up, read, apply watcher changes), so its rows never
 * change under a running job.
 */
export function createCollection(db: DatabaseSync, options: CollectionOptions): Collection {
  const { log } = options;
  const turns = options.turns ?? createWriteTurns();
  const removeInOne = options.removeAtOnce ?? (async (id: SourceId) => removeAtOnce(db, id, log));
  const offlinePollMs = options.offlinePollMs ?? DEFAULT_OFFLINE_POLL_MS;
  const watchRetryMs = options.watchRetryMs ?? DEFAULT_WATCH_RETRY_MS;
  const tables: Tables = createTables(db);
  const documents = createDocuments({ db, tables, log, turns, onBatch: dataChanged });
  tables.onTunesChanged(documents.join);
  // After the join: the index reads the covers, authors and lengths the join writes.
  const index = createIndexStore(db);
  tables.onTunesChanged((hashes) => index.reindex(hashes));
  const search = createSearchIndex(db);
  /** Set while a removal takes a few places, in one synchronous transaction. */
  let takingPlaces = false;
  tables.onTunesChanged((hashes, tx) => {
    search.drop(hashes, tx);
    // A tune another folder holds too stays findable all through its folder's removal.
    if (takingPlaces) search.writeNow(hashes);
    fillSoon(hashes.length);
  });
  const scanRecords = createScanRecords(db, index, dataChanged);
  const queries = createQueries(db);
  const runtimes = new Map<SourceId, Runtime>();
  const sourceListeners = new Set<(sources: readonly SourceInfo[]) => void>();
  const changeListeners = new Set<(revision: number) => void>();
  let revision = 0;
  let closed = false;
  /** Tunes dropped from the search index since the last fill began. */
  let unfilled = 0;
  let filling = false;
  let fillTimer: NodeJS.Timeout | undefined;

  const progress = createThrottle(() => {
    const sources = collection.sources();
    for (const listener of [...sourceListeners]) listener(sources);
  }, options.progressIntervalMs ?? DEFAULT_PROGRESS_INTERVAL_MS);

  const changed = createThrottle(() => {
    for (const listener of [...changeListeners]) listener(revision);
  }, options.changedIntervalMs ?? DEFAULT_CHANGED_INTERVAL_MS);

  /** Something in the tables changed: tell the links, coalesced. */
  function dataChanged(): void {
    if (closed) return;
    revision++;
    changed.call();
    progress.call();
  }

  /**
   * Makes a fill of the search index due for `tunes` more: at once when `FILL_AT` wait, else
   * `FILL_DELAY_MS` after the first. A running fill makes the next one due when it ends. Safe to
   * call inside a transaction: the fill starts from a timer.
   */
  function fillSoon(tunes: number): void {
    const before = unfilled;
    unfilled += tunes;
    if (closed || filling || unfilled === 0) return;
    const full = unfilled >= FILL_AT;
    if (fillTimer && (!full || before >= FILL_AT)) return;
    clearTimeout(fillTimer);
    fillTimer = setTimeout(() => void fillSearch(), full ? 0 : FILL_DELAY_MS);
    fillTimer.unref();
  }

  async function fillSearch(): Promise<void> {
    fillTimer = undefined;
    if (closed) return;
    filling = true;
    unfilled = 0;
    try {
      await search.fill({ turn: () => turns.turn(), stopped: () => closed, onBatch: dataChanged });
    } catch (error) {
      log.error(`search index: ${reasonOf(error)}`);
    }
    filling = false;
    fillSoon(0);
  }

  const alive = (rt: Runtime): boolean => !closed && !rt.removed;
  /** A job's cue to stop at its next batch: the collection closed, the source went, or its root did. */
  const stopped = (rt: Runtime): boolean => !alive(rt) || rt.status === 'offline';

  function info(rt: Runtime): SourceInfo {
    const { total, read, tunes } = tables.counts(rt.row.id);
    return {
      id: rt.row.id,
      kind: 'folder',
      name: rt.row.name,
      path: rt.row.path,
      status: rt.status,
      read,
      total,
      tunes,
    };
  }

  /**
   * A write from outside the jobs. Made now when it can be, and a failure throws here; held while a
   * removal has the database, it returns at once and a failure is logged.
   */
  function writeSoon(what: string, work: () => void): void {
    let returned = false;
    const thrown: unknown[] = [];
    void turns.write(() => {
      try {
        work();
      } catch (error) {
        if (returned) log.error(`${what}: ${reasonOf(error)}`);
        else thrown.push(error);
      }
    });
    returned = true;
    if (thrown.length > 0) throw thrown[0];
  }

  function setStatus(rt: Runtime, status: SourceStatus): void {
    if (rt.status === status || closed) return;
    rt.status = status;
    if (!rt.removed) {
      writeSoon(rt.row.name, () => tables.setSourceStatus(rt.row.id, status));
      progress.now();
    }
  }

  function stopWatching(rt: Runtime): void {
    rt.stopWatching?.();
    rt.stopWatching = undefined;
  }

  function clearTimer(rt: Runtime): void {
    clearTimeout(rt.timer);
    rt.timer = undefined;
  }

  /** Queues a job behind the source's others. The status reads `reading` while any are queued. */
  function enqueue(rt: Runtime, job: () => Promise<void>): void {
    rt.jobs++;
    rt.tail = rt.tail
      .then(async () => {
        if (stopped(rt)) return;
        setStatus(rt, 'reading');
        try {
          await job();
        } catch (error) {
          log.error(`${rt.row.name}: ${reasonOf(error)}`);
          if (alive(rt) && !(await rt.source.available())) goOffline(rt);
        }
      })
      .catch((error: unknown) => log.error(`${rt.row.name}: ${reasonOf(error)}`))
      .then(() => {
        rt.jobs--;
        if (rt.jobs === 0 && !stopped(rt)) setStatus(rt, 'watching');
      });
  }

  async function readAndReport(rt: Runtime): Promise<void> {
    const failures = await readPending({
      source: rt.source,
      tables,
      turns,
      stopped: () => stopped(rt),
      onBatch: dataChanged,
    });
    if (failures > 0) {
      log.warn(
        `${rt.row.name}: ${failures} file(s) could not be read; retried at the next catch-up`,
      );
    }
  }

  /**
   * Walks the source and brings its places in line, then looks for HVSC's documents beneath and
   * above it, so its files are read with them in hand. False when the job should end here.
   */
  async function walk(rt: Runtime): Promise<boolean> {
    const folders = new Set<string>();
    const outcome = await catchUp({
      source: rt.source,
      tables,
      turns,
      stopped: () => stopped(rt),
      onBatch: dataChanged,
      onFolder: (path) => folders.add(path),
    });
    if (outcome === 'unavailable') goOffline(rt);
    if (outcome !== 'done') return false;
    await documents.update({ id: rt.row.id, path: rt.row.path }, folders, () => stopped(rt));
    return true;
  }

  /** Walk, compare, read what is pending. */
  async function catchUpAndRead(rt: Runtime): Promise<void> {
    if (!(await walk(rt))) return;
    await readAndReport(rt);
    if (stopped(rt)) return;
    const now = Date.now();
    writeSoon(rt.row.name, () => tables.setCaughtUp(rt.row.id, now));
  }

  async function inChunks<T>(
    rt: Runtime,
    items: readonly T[],
    run: (chunk: readonly T[]) => void,
  ): Promise<void> {
    const pause = createYielder();
    for (let from = 0; from < items.length && !stopped(rt); from += ROW_CHUNK) {
      await turns.turn();
      if (stopped(rt)) return;
      run(items.slice(from, from + ROW_CHUNK));
      await pause();
    }
  }

  function goesAtOnce(id: SourceId): boolean {
    if (options.removal !== undefined) return options.removal === 'at-once';
    return worthRemovingAtOnce(tables.counts(id).total, tables.placesElsewhere(id));
  }

  /** Deletes the source's places a few at a time, with any tune left with no place. */
  async function removeByRows(id: SourceId): Promise<void> {
    const pause = createYielder();
    while (!closed) {
      await turns.turn();
      if (closed) return;
      takingPlaces = true;
      let taken: number;
      try {
        taken = tables.removeSourcePlaces(id, ROW_CHUNK);
      } finally {
        takingPlaces = false;
      }
      if (taken === 0) return;
      dataChanged();
      await pause();
    }
  }

  /**
   * Deletes a hidden source's places, folders and row: in one transaction when that is cheaper,
   * else a few rows at a time, which also finishes what a failed transaction left. Waits for the
   * source's last job. Stops quietly when the collection closes: the row is still marked removing,
   * so the next start finishes it.
   */
  async function finishRemoval(id: SourceId, jobsDone: Promise<void>): Promise<void> {
    try {
      await jobsDone;
      // The removal is answered before anything is deleted.
      await yieldToLoop();
      if (!closed && goesAtOnce(id)) {
        try {
          await turns.alone(async () => {
            if (!closed) await removeInOne(id);
          });
          dataChanged();
          // Any rows of shared tunes it dropped were not noted here.
          fillSoon(FILL_AT);
        } catch (error) {
          if (!closed) {
            log.error(
              `removing source ${id} at once failed, so it goes a few rows at a time: ${reasonOf(error)}`,
            );
          }
        }
      }
      await removeByRows(id);
      await turns.turn();
      if (closed) return;
      documents.forget(id);
      tables.deleteSource(id);
      dataChanged();
    } catch (error) {
      log.error(`removing source ${id}: ${reasonOf(error)}`);
    }
  }

  /** What the watcher saw: drop the places gone, re-stat the files changed, then read. */
  async function applyChanges(rt: Runtime, changes: readonly SourceChange[]): Promise<void> {
    let foldersChanged = false;
    const gone = new Set<number>();
    const present: SourceFile[] = [];
    const files: SourceChange[] = [];
    for (const change of changes) {
      if (isSidPath(change.path)) {
        files.push(change);
      } else if (change.kind === 'added' || tables.folderExists(rt.row.id, change.path)) {
        foldersChanged = true;
      }
    }
    for (let from = 0; from < files.length; from += CHANGE_BATCH) {
      if (stopped(rt)) return;
      const slice = files.slice(from, from + CHANGE_BATCH);
      const found = await Promise.all(
        slice.map(async (change): Promise<SourceFile | null | undefined> => {
          if (change.kind === 'removed') return null;
          try {
            return await rt.source.stat(change.path);
          } catch (error) {
            log.warn(`${rt.row.name}: could not look at ${change.path}: ${reasonOf(error)}`);
            return undefined;
          }
        }),
      );
      slice.forEach((change, index) => {
        const file = found[index];
        if (file) {
          present.push(file);
        } else if (file === null) {
          const place = tables.place(rt.row.id, change.path);
          if (place) gone.add(place.id);
        }
      });
    }
    await inChunks(rt, [...gone], (ids) => {
      tables.removePlaces(ids);
      dataChanged();
    });
    await inChunks(rt, present, (chunk) => {
      tables.upsertFiles(rt.row.id, chunk);
      dataChanged();
    });
    if (foldersChanged && !(await walk(rt))) return;
    await readAndReport(rt);
  }

  function startWatching(rt: Runtime): void {
    if (rt.stopWatching || !rt.source.watch) return;
    rt.stopWatching = rt.source.watch(
      (changes) => enqueue(rt, () => applyChanges(rt, changes)),
      (error) => void onWatchError(rt, error),
    );
  }

  /** The watcher died. Offline if the root is gone, else restart it later and catch up. */
  async function onWatchError(rt: Runtime, error: unknown): Promise<void> {
    stopWatching(rt);
    if (!alive(rt) || rt.status === 'offline') return;
    log.warn(`${rt.row.name}: watching stopped: ${reasonOf(error)}`);
    if (!(await rt.source.available())) return goOffline(rt);
    if (!alive(rt) || rt.timer) return;
    rt.timer = setTimeout(() => {
      rt.timer = undefined;
      if (stopped(rt)) return;
      startWatching(rt);
      enqueue(rt, () => catchUpAndRead(rt));
    }, watchRetryMs);
    rt.timer.unref();
  }

  function goOffline(rt: Runtime): void {
    if (!alive(rt) || rt.status === 'offline') return;
    stopWatching(rt);
    clearTimer(rt);
    setStatus(rt, 'offline');
    const poll = (): void => {
      rt.timer = setTimeout(() => {
        rt.timer = undefined;
        void (async () => {
          if (!alive(rt)) return;
          if (!(await rt.source.available())) return poll();
          if (!alive(rt)) return;
          setStatus(rt, 'reading');
          startWatching(rt);
          enqueue(rt, () => catchUpAndRead(rt));
        })();
      }, offlinePollMs);
      rt.timer.unref();
    };
    poll();
  }

  /** Starts a source: offline if its root is not there, else watch it and catch up. */
  async function begin(rt: Runtime): Promise<void> {
    if (!(await rt.source.available())) return goOffline(rt);
    if (!alive(rt)) return;
    startWatching(rt);
    enqueue(rt, () => catchUpAndRead(rt));
  }

  function register(row: SourceRow): Runtime {
    const source = createFolderSource({ id: row.id, root: row.path, ...options.folderWatch });
    const rt: Runtime = {
      row,
      source,
      status: 'reading',
      removed: false,
      jobs: 0,
      tail: Promise.resolve(),
      stopWatching: undefined,
      timer: undefined,
    };
    runtimes.set(row.id, rt);
    if (row.status !== 'reading') {
      writeSoon(row.name, () => tables.setSourceStatus(row.id, 'reading'));
    }
    return rt;
  }

  const collection: Collection = {
    sources() {
      return [...runtimes.values()].map(info);
    },

    async addFolder(requested) {
      if (closed) throw new Error('storage is shutting down');
      if (typeof requested !== 'string' || !isAbsolute(requested)) {
        throw new Error('the folder path must be absolute');
      }
      const path = resolve(requested);
      let isDirectory = false;
      try {
        isDirectory = (await stat(path)).isDirectory();
      } catch {
        isDirectory = false;
      }
      if (!isDirectory) throw new Error(`${path} is not an existing folder`);
      if ([...runtimes.values()].some((rt) => sameFolder(rt.row.path, path))) {
        throw new Error(`${path} is already a source`);
      }
      if (closed) throw new Error('storage is shutting down');
      const row: SourceRow = {
        id: randomUUID(),
        kind: 'folder',
        path,
        name: basename(path) || path,
        status: 'reading',
        lastCaughtUp: null,
      };
      writeSoon(row.name, () => tables.insertSource(row));
      const rt = register(row);
      const added = info(rt);
      void begin(rt);
      progress.now();
      return added;
    },

    async removeSource(id) {
      if (closed) throw new Error('storage is shutting down');
      const rt = runtimes.get(id);
      if (!rt) throw new Error(`no source ${id}`);
      rt.removed = true;
      runtimes.delete(id);
      stopWatching(rt);
      clearTimer(rt);
      writeSoon(rt.row.name, () => tables.setSourceStatus(id, 'removing'));
      progress.now();
      void finishRemoval(id, rt.tail);
    },

    resume() {
      for (const row of tables.sources()) {
        if (row.status === 'removing') {
          void finishRemoval(row.id, Promise.resolve());
        } else if (!runtimes.has(row.id)) {
          void begin(register(row));
        }
      }
      // A library from before search, or a fill cut short, has tunes without a row.
      fillSoon(FILL_AT);
    },

    onSourcesChanged(listener) {
      sourceListeners.add(listener);
      return () => {
        sourceListeners.delete(listener);
      };
    },

    onCollectionChanged(listener) {
      changeListeners.add(listener);
      return () => {
        changeListeners.delete(listener);
      };
    },

    onTunesChanged(hook) {
      return tables.onTunesChanged(hook);
    },

    putScanRecord(record) {
      writeSoon(`scan record ${record.sidHash}`, () => scanRecords.putScanRecord(record));
    },

    getScanRecord(sidHash, subtune) {
      return scanRecords.getScanRecord(sidHash, subtune);
    },

    async readTune(sidHash) {
      const stale = new Set<Runtime>();
      let found: Uint8Array | null = null;
      for (const place of tables.placesOfHash(sidHash)) {
        const rt = runtimes.get(place.source);
        if (!rt || stopped(rt)) continue;
        let bytes: Uint8Array;
        try {
          bytes = await rt.source.read(place.path);
        } catch {
          continue;
        }
        if (md5Of(bytes) === sidHash) {
          found = bytes;
          break;
        }
        writeSoon(rt.row.name, () => tables.markPending(place.id));
        stale.add(rt);
      }
      for (const rt of stale) if (!stopped(rt)) enqueue(rt, () => catchUpAndRead(rt));
      return found;
    },

    tree(node, search) {
      return queries.tree(node, search);
    },

    rows(query) {
      return queries.rows(query);
    },

    subtunes(sidHash) {
      return queries.subtunes(sidHash);
    },

    close() {
      if (closed) return;
      closed = true;
      for (const rt of runtimes.values()) {
        stopWatching(rt);
        clearTimer(rt);
      }
      progress.cancel();
      changed.cancel();
      clearTimeout(fillTimer);
      sourceListeners.clear();
      changeListeners.clear();
    },
  };
  return collection;
}

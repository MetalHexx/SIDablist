import {
  TUNE_NOT_FOUND,
  tuneId,
  type EngineTune,
  type TuneFacts,
  type TuneKey,
} from '@live-sid/core';
import {
  beatsPerMinute,
  positionBasisFor,
  type DetectedBeatGrid,
  type TuneIndexRecord,
} from '@sidablist/analysis';
import { frames, type EngineLog } from '@sidablist/core';
import type { OpenedTune, TrackLoop } from '@sidablist/dj';
import { createTuneResolver, type TuneStore } from '@sidablist/tunes';
import type { Urgency, WorkPool } from '../work/work-pool.js';

/** A tune ready to launch. */
export interface ShelfTune {
  readonly key: TuneKey;
  /** `loopStart` is added when it has been made. */
  readonly opened: OpenedTune;
  readonly facts: TuneFacts;
  readonly trackLoop: TrackLoop;
  readonly grid: DetectedBeatGrid | null;
}

/** The tunes asked for, on their way to ready. */
export interface TuneShelf {
  /** A tune's bytes from the interface. They win over storage's. */
  give(sidHash: string, bytes: Uint8Array): void;
  /** Every tune to have ready, soonest wanted first. Replaces the last list. */
  want(tunes: readonly TuneKey[]): void;
  /** The tune if it is ready, else null. */
  get(tune: TuneKey): ShelfTune | null;
  /**
   * Gets it ready ahead of everything else. Rejects with a reason a person can read. `onScan` is called once, as soon as it is
   * known that a scan has to be waited for, and never when the record was already there.
   */
  fetch(tune: TuneKey, onScan: () => void): Promise<ShelfTune>;
  /** It broke while playing: it reads `failed` until it is fetched again. */
  broke(tune: TuneKey, reason: string): void;
  /** What changed since the last call; everything known with `all`. */
  take(all: boolean): readonly EngineTune[];
  dispose(): void;
}

/** How many tunes of the wanted list are on their way at once. */
const AHEAD_AT_ONCE = 4;
/** How long a tune whose bytes were given waits for storage's record before it is scanned. */
const GIVEN_INDEX_WAIT_MS = 1000;
const NO_MUTES: readonly boolean[] = [false, false, false];

interface Waiter {
  /** Null once called. */
  onScan: (() => void) | null;
  resolve(tune: ShelfTune): void;
  reject(error: Error): void;
}

interface Entry {
  readonly key: TuneKey;
  status: 'waiting' | 'working' | 'ready' | 'failed';
  /** Set while `ready`. */
  tune: ShelfTune | null;
  /** Why it is `failed`. */
  reason: string;
  /** Something was fetched and waits for it. */
  urgent: boolean;
  /** A scan has to be waited for. */
  scanning: boolean;
  /** Counts the attempts: the result of one that is no longer the latest is ignored. */
  attempt: number;
  waiters: Waiter[];
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function shelfTune(key: TuneKey, opened: OpenedTune, record: TuneIndexRecord): ShelfTune {
  const grid = record.beatGrid;
  const { loopStartFrame, loopPeriodFrames, endedAtFrame } = record;
  return {
    key,
    opened,
    grid,
    trackLoop: { loopStartFrame, loopPeriodFrames, endedAtFrame },
    facts: {
      lengthFrames: positionBasisFor(record),
      repeatFrame: (loopPeriodFrames ?? 0) > 0 ? (loopStartFrame ?? 0) : null,
      // The figure the BPM is worked out from, so the two never disagree.
      frameMs: opened.playIntervalUs / 1000,
      bpm: grid === null ? null : beatsPerMinute(grid.beatFrames, opened.playIntervalUs, 1),
    },
  };
}

export function createTuneShelf(options: {
  readonly store: TuneStore;
  readonly work: WorkPool;
  /** `tuneId`s a deck holds: never forgotten. */
  readonly inUse: () => ReadonlySet<string>;
  /** `take` has something. */
  readonly onChange: () => void;
  readonly log?: EngineLog;
}): TuneShelf {
  const { store, work, inUse, onChange, log } = options;
  const entries = new Map<string, Entry>();
  const changed = new Set<string>();
  /** Bytes from the interface, by hash. */
  const given = new Map<string, Uint8Array>();
  /** Reads of storage that given bytes would end, by hash. */
  const reading = new Map<string, Set<(bytes: Uint8Array) => void>>();
  let wanted: readonly string[] = [];
  let ahead = 0;
  let disposed = false;

  const urgencyOf = (entry: Entry | undefined): Urgency => (entry?.urgent ? 'now' : 'ahead');

  /** Storage's bytes, unless the interface gave them or gives them while storage is still at it. */
  function readBytes(sidHash: string): Promise<Uint8Array | null> {
    const held = given.get(sidHash);
    if (held !== undefined) return Promise.resolve(held);
    return new Promise((resolve, reject) => {
      const takers = reading.get(sidHash) ?? new Set();
      reading.set(sidHash, takers.add(resolve));
      Promise.resolve()
        .then(() => store.getBytes(sidHash))
        .then(
          (bytes) => resolve(given.get(sidHash) ?? bytes),
          (error: unknown) => {
            const late = given.get(sidHash);
            if (late === undefined) reject(error);
            else resolve(late);
          },
        )
        .finally(() => {
          takers.delete(resolve);
          if (takers.size === 0) reading.delete(sidHash);
        });
    });
  }

  /** Storage's record, or null when it fails, or is too slow for a tune that does not need storage. */
  function readIndex(sidHash: string, subtune: number): Promise<TuneIndexRecord | null> {
    return new Promise((resolve) => {
      const timer = given.has(sidHash)
        ? setTimeout(() => {
            log?.warn(`no scan record for ${sidHash}:${subtune}: storage did not answer in time`);
            resolve(null);
          }, GIVEN_INDEX_WAIT_MS)
        : undefined;
      Promise.resolve()
        .then(() => store.getIndex(sidHash, subtune))
        .then(resolve, (error: unknown) => {
          log?.warn(`could not read the scan record of ${sidHash}:${subtune}: ${describe(error)}`);
          resolve(null);
        })
        .finally(() => clearTimeout(timer));
    });
  }

  const resolver = createTuneResolver(
    {
      getBytes: readBytes,
      putBytes: (sidHash, bytes) => store.putBytes(sidHash, bytes),
      getIndex: readIndex,
      putIndex(record) {
        void Promise.resolve()
          .then(() => store.putIndex(record))
          .catch((error: unknown) =>
            log?.warn(
              `could not store the scan record of ${record.sidHash}:${record.subtune}: ${describe(error)}`,
            ),
          );
        return Promise.resolve();
      },
    },
    {
      index: (bytes, identity) =>
        work.scan(identity, bytes, urgencyOf(entries.get(tuneId(identity)))),
    },
  );

  function create(key: TuneKey): Entry {
    const entry: Entry = {
      key: { sidHash: key.sidHash, subtune: key.subtune },
      status: 'waiting',
      tune: null,
      reason: '',
      urgent: false,
      scanning: false,
      attempt: 0,
      waiters: [],
    };
    entries.set(tuneId(key), entry);
    changed.add(tuneId(key));
    return entry;
  }

  function tell(waiter: Waiter): void {
    const { onScan } = waiter;
    waiter.onScan = null;
    try {
      onScan?.();
    } catch (error) {
      log?.error(`a scan notice failed: ${describe(error)}`);
    }
  }

  /** The one way an entry stops being on its way. */
  function settle(entry: Entry, outcome: ShelfTune | string): void {
    const ready = typeof outcome === 'string' ? null : outcome;
    entry.status = ready === null ? 'failed' : 'ready';
    entry.tune = ready;
    entry.reason = typeof outcome === 'string' ? outcome : '';
    entry.urgent = false;
    entry.scanning = false;
    for (const waiter of entry.waiters.splice(0)) {
      if (typeof outcome === 'string') waiter.reject(new Error(outcome));
      else waiter.resolve(outcome);
    }
    changed.add(tuneId(entry.key));
    onChange();
  }

  /** So that a deck that loads the tune needs no replay for its first lap. */
  function makeLoopStart(entry: Entry, tune: ShelfTune): void {
    const { repeatFrame } = tune.facts;
    if (repeatFrame === null || repeatFrame <= 0) return;
    const { file, subtune, images } = tune.opened;
    work
      .replay(
        { file, subtune, targetFrame: frames(repeatFrame), mutes: NO_MUTES, start: images[0] },
        'ahead',
      )
      .then(
        (loopStart) => {
          if (entry.tune === tune) entry.tune = { ...tune, opened: { ...tune.opened, loopStart } };
        },
        (error: unknown) => {
          if (!disposed) {
            log?.warn(`no loop start for ${tuneId(tune.key)}: ${describe(error)}`);
          }
        },
      );
  }

  async function make(entry: Entry): Promise<ShelfTune> {
    const playable = await resolver.resolve(entry.key, {
      onScanStart: () => {
        entry.scanning = true;
        for (const waiter of entry.waiters) tell(waiter);
      },
    });
    entry.scanning = false;
    if (playable === null) throw new Error(TUNE_NOT_FOUND);
    const { bytes, index } = playable;
    const opened = await work.open(
      bytes,
      entry.key.subtune,
      { grid: index.beatGrid },
      urgencyOf(entry),
    );
    return shelfTune(entry.key, opened, index);
  }

  /** Never rejects: what goes wrong is the entry's `failed`. */
  function begin(entry: Entry): Promise<void> {
    entry.status = 'working';
    const attempt = ++entry.attempt;
    const current = (): boolean => !disposed && entry.attempt === attempt;
    return make(entry).then(
      (tune) => {
        if (!current()) return;
        settle(entry, tune);
        makeLoopStart(entry, tune);
      },
      (error: unknown) => {
        if (!current()) return;
        log?.warn(`${tuneId(entry.key)} is not ready: ${describe(error)}`);
        settle(entry, describe(error));
      },
    );
  }

  /** Starts the next wanted tunes, as many as may be on their way. */
  function workAhead(): void {
    for (const id of wanted) {
      if (disposed || ahead >= AHEAD_AT_ONCE) return;
      const entry = entries.get(id);
      if (entry?.status !== 'waiting') continue;
      ahead++;
      void begin(entry).finally(() => {
        ahead--;
        workAhead();
      });
    }
  }

  /** Drops the tunes neither wanted nor held, and the bytes given for none of those kept. */
  function forget(): void {
    const used = inUse();
    const listed = new Set(wanted);
    for (const [id, entry] of entries) {
      if (listed.has(id) || used.has(id) || entry.status === 'working') continue;
      entries.delete(id);
      changed.delete(id);
    }
    const kept = new Set([...entries.values()].map((entry) => entry.key.sidHash));
    for (const id of used) kept.add(id.slice(0, id.lastIndexOf(':')));
    for (const sidHash of given.keys()) if (!kept.has(sidHash)) given.delete(sidHash);
  }

  return {
    give(sidHash, bytes) {
      if (disposed) return;
      given.set(sidHash, bytes);
      for (const take of reading.get(sidHash) ?? []) take(bytes);
    },

    want(tunes) {
      if (disposed) return;
      wanted = [...new Set(tunes.map(tuneId))];
      let added = false;
      for (const tune of tunes) {
        if (entries.has(tuneId(tune))) continue;
        create(tune);
        added = true;
      }
      forget();
      if (added) onChange();
      workAhead();
    },

    get: (tune) => entries.get(tuneId(tune))?.tune ?? null,

    fetch(tune, onScan) {
      if (disposed) return Promise.reject(new Error('the tune shelf was disposed'));
      const known = entries.get(tuneId(tune));
      if (known?.tune) return Promise.resolve(known.tune);
      const entry = known ?? create(tune);
      const again = entry.status === 'failed';
      if (again) {
        entry.status = 'waiting';
        changed.add(tuneId(tune));
      }
      entry.urgent = true;
      return new Promise<ShelfTune>((resolve, reject) => {
        const waiter: Waiter = { onScan, resolve, reject };
        entry.waiters.push(waiter);
        if (known === undefined || again) onChange();
        if (entry.scanning) tell(waiter);
        if (entry.status === 'waiting') void begin(entry);
        else work.hurry(entry.key);
      });
    },

    broke(tune, reason) {
      if (disposed) return;
      const entry = entries.get(tuneId(tune)) ?? create(tune);
      entry.attempt++;
      settle(entry, reason);
    },

    take(all) {
      const ids = all ? [...entries.keys()] : [...changed];
      changed.clear();
      return ids.flatMap((id): EngineTune[] => {
        const entry = entries.get(id);
        if (entry === undefined) return [];
        if (entry.tune !== null) {
          return [{ tune: entry.key, status: 'ready', facts: entry.tune.facts }];
        }
        if (entry.status === 'failed') {
          return [{ tune: entry.key, status: 'failed', reason: entry.reason }];
        }
        return [{ tune: entry.key, status: 'scanning' }];
      });
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of entries.values()) {
        for (const waiter of entry.waiters.splice(0)) {
          waiter.reject(new Error('the tune shelf was disposed'));
        }
      }
      entries.clear();
      changed.clear();
      given.clear();
    },
  };
}

import { createHash } from 'node:crypto';
import { parseSidFile, type SidFile } from '@sidablist/core';
import type { Source } from '../sources/source.js';
import type { PlaceRow, ReadResult, Tables, TuneRecord } from './tables.js';

/** Files read at once. Each is async I/O; hashing and parsing one file is microseconds. */
const READ_CONCURRENCY = 8;
/** Places committed per transaction: a few milliseconds of synchronous SQLite work. */
const BATCH_SIZE = 64;

export interface ReadJob {
  readonly source: Source;
  readonly tables: Tables;
  /** Checked between batches; the job stops at the next one once this is true. */
  readonly stopped: () => boolean;
  /** Called after each committed batch. */
  readonly onBatch: () => void;
}

/** Pauses so queued I/O callbacks, and the links' messages, run between batches. */
const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

function tuneOf(sid: SidFile): TuneRecord {
  return {
    readable: true,
    format: sid.format,
    version: sid.version,
    title: sid.name,
    composer: sid.author,
    released: sid.released,
    songs: sid.songs,
    startSong: sid.startSong,
    clock: sid.clock,
    chipModel: sid.chips[0]?.model ?? 'unknown',
    sidCount: sid.chips.length,
    fm: sid.fm,
  };
}

function unreadableTune(fileName: string): TuneRecord {
  return {
    readable: false,
    format: null,
    version: null,
    title: fileName,
    composer: '',
    released: '',
    songs: null,
    startSong: null,
    clock: null,
    chipModel: null,
    sidCount: null,
    fm: false,
  };
}

/** The tune identity: the lowercase hex MD5 of the whole file. */
const md5Of = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex');

async function readPlace(source: Source, place: PlaceRow): Promise<ReadResult> {
  let bytes: Uint8Array;
  try {
    bytes = await source.read(place.path);
  } catch {
    return { place: place.id, failed: true };
  }
  const hash = md5Of(bytes);
  try {
    const sid = parseSidFile(bytes);
    const lengths = sid.songLengthsMs;
    return {
      place: place.id,
      hash,
      tune: tuneOf(sid),
      lengthsMs: Array.from({ length: sid.songs }, (_, index) => lengths?.[index] ?? null),
    };
  } catch {
    return { place: place.id, hash, tune: unreadableTune(place.fileName), lengthsMs: [] };
  }
}

async function readAll(source: Source, places: readonly PlaceRow[]): Promise<ReadResult[]> {
  const results = new Array<ReadResult>(places.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < places.length) {
      const index = next++;
      results[index] = await readPlace(source, places[index]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(READ_CONCURRENCY, places.length) }, worker));
  return results;
}

/**
 * Reads every pending place of the source: bytes, hash, parse, then one transaction per batch.
 * A file that does not parse is recorded as an unreadable tune titled by its file name; one that
 * cannot be read at all is marked failed and left for the next catch-up. Returns how many failed.
 */
export async function readPending(job: ReadJob): Promise<number> {
  const { source, tables, stopped, onBatch } = job;
  let failures = 0;
  while (!stopped()) {
    const places = tables.pendingPlaces(source.id, BATCH_SIZE);
    if (places.length === 0) break;
    const results = await readAll(source, places);
    if (stopped()) break;
    tables.commitReads(results);
    failures += results.filter((result) => result.failed).length;
    onBatch();
    await yieldToLoop();
  }
  return failures;
}

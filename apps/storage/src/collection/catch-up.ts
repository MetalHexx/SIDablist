import type { Source } from '../sources/source.js';
import type { WriteTurns } from './slices.js';
import type { Tables } from './tables.js';

/** Folders written per transaction while the walk reports them. */
const FOLDER_BATCH = 200;
/** Rows looked at per transaction while sweeping for what the walk did not see. */
const SWEEP_BATCH = 500;

const yieldToLoop = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

export interface CatchUpJob {
  readonly source: Source;
  readonly tables: Tables;
  /** The listing is written `during`; each step of the sweeps after a `turn`. */
  readonly turns: WriteTurns;
  readonly stopped: () => boolean;
  /** Called after each committed change to the tree. */
  readonly onBatch: () => void;
  /** Called with every folder the walk visits, the root excluded. */
  readonly onFolder?: (path: string) => void;
}

/**
 * - `done`: the folders and places now match what the source listed.
 * - `stopped`: the job was told to stop; the tables are whatever the walk had written so far.
 * - `unavailable`: the root went away during the walk. Nothing was swept: a half walk must not read
 *   as everything deleted.
 */
export type CatchUpOutcome = 'done' | 'stopped' | 'unavailable';

/**
 * Lists the source and brings its folders and places in line with it: new files become places with
 * no hash, files whose size or time moved go back to pending, and what the walk did not see is
 * dropped along with any tune left with no place. Failed reads go back to pending too. Safe on a
 * source never listed before, which is how adding a folder lists it.
 */
export async function catchUp(job: CatchUpJob): Promise<CatchUpOutcome> {
  const { source, tables, turns, stopped, onBatch } = job;

  const seenFolders = new Set<string>();
  const seenFiles = new Set<string>();
  let folderBuffer: string[] = [];
  const flushFolders = (): void => {
    if (folderBuffer.length === 0) return;
    tables.ensureFolders(source.id, folderBuffer);
    folderBuffer = [];
    onBatch();
  };

  // Kept once true: a source can come back online while it is still being listed, and a listing
  // that was ever told to stop is only part of the tree, so it must not be swept against.
  let interrupted = false;
  const halted = (): boolean => (interrupted ||= stopped());

  // The listing's callbacks are synchronous, so they cannot wait for a turn.
  const listed = await turns.during(async (): Promise<CatchUpOutcome> => {
    if (halted()) return 'stopped';
    tables.retryFailed(source.id);
    tables.ensureFolders(source.id, []);
    await source.list({
      folder(path) {
        if (halted()) return;
        seenFolders.add(path);
        job.onFolder?.(path);
        folderBuffer.push(path);
        if (folderBuffer.length >= FOLDER_BATCH) flushFolders();
      },
      files(batch) {
        if (halted()) return;
        flushFolders();
        for (const file of batch) seenFiles.add(file.path);
        const { added, changed } = tables.upsertFiles(source.id, batch);
        if (added > 0 || changed > 0) onBatch();
      },
      stopped: halted,
    });
    if (halted()) return 'stopped';
    if (!(await source.available())) return 'unavailable';
    flushFolders();
    return 'done';
  });
  if (listed !== 'done') return listed;

  for (let after = 0; ;) {
    const places = tables.placesAfter(source.id, after, SWEEP_BATCH);
    if (places.length === 0) break;
    after = places[places.length - 1]!.id;
    const gone = places.filter((place) => !seenFiles.has(place.path)).map((place) => place.id);
    if (gone.length > 0) {
      await turns.turn();
      if (stopped()) return 'stopped';
      tables.removePlaces(gone);
      onBatch();
    }
    await yieldToLoop();
    if (stopped()) return 'stopped';
  }

  for (let after = 0; ;) {
    const folders = tables.foldersAfter(source.id, after, SWEEP_BATCH);
    if (folders.length === 0) break;
    after = folders[folders.length - 1]!.id;
    const gone = folders.filter((folder) => !seenFolders.has(folder.path)).map((f) => f.id);
    if (gone.length > 0) {
      await turns.turn();
      if (stopped()) return 'stopped';
      tables.deleteFolders(gone);
      onBatch();
    }
    await yieldToLoop();
    if (stopped()) return 'stopped';
  }
  return 'done';
}

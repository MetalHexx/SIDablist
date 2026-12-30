// Times storage's slow paths over a copy of a real library: `node apps/storage/scripts/bench-library.mjs
// <live-sid.db> [--only removal|fill]` after `pnpm --filter @live-sid/storage build`. The library is opened
// read-only and never written: each section works on a copy of its own, made with `backup()` in a temp
// folder and deleted at the end. It prints one JSON report and exits 0 once every section has run.
//
// removal: removes every source of the library through the built removal worker, beside a folder of one
// file that stays, and reports how long it took and the longest the main thread's event loop waited.
// fill: opens the copy, which migrates it, and fills the search index of the tunes that have no row,
// reading no folder. It reports how long that took, the longest the event loop waited and the
// megabytes the database grew by, from before it was opened.
// It is not run in CI.
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { RSID_12345, sidBytes, withTitle } from '../dist/__fixtures__/sids.js';
import { createCollection } from '../dist/collection/collection.js';
import { createRemovalWorker } from '../dist/collection/removal-worker.js';
import { createWriteTurns } from '../dist/collection/slices.js';
import { createSearchIndex } from '../dist/search/search-index.js';
import { openDatabase } from '../dist/store.js';

/** A section that runs this long is given up on: it is meant to take about a minute. */
const LIMIT_MS = 120_000;
const POLL_MS = 20;
const TICK_MS = 5;

const log = (message) => console.error(`[bench] ${message}`);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const seconds = (ms) => Math.round(ms / 100) / 10;

/** False when `check` is still false after `LIMIT_MS`. */
async function until(check) {
  const started = performance.now();
  while (!check()) {
    if (performance.now() - started > LIMIT_MS) return false;
    await sleep(POLL_MS);
  }
  return true;
}

/** Returns the function that stops watching and gives the longest the event loop made a timer wait. */
function watchEventLoop() {
  let worst = 0;
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    worst = Math.max(worst, now - last - TICK_MS);
    last = now;
  }, TICK_MS);
  return () => {
    clearInterval(timer);
    return Math.round(worst);
  };
}

async function removal(dbPath, dir) {
  const folder = join(dir, 'staying');
  mkdirSync(folder);
  writeFileSync(join(folder, 'bench.sid'), withTitle(sidBytes(RSID_12345), 'bench-library'));
  const db = openDatabase(dbPath);
  const count = (sql) => Number(db.prepare(sql).get().n);
  const turns = createWriteTurns();
  const worker = createRemovalWorker({
    workerUrl: new URL('../dist/removal.worker.js', import.meta.url),
    dbPath,
  });
  const failures = [];
  const collection = createCollection(db, {
    log: { warn: log, error: log },
    turns,
    removal: 'at-once',
    removeAtOnce: (source) =>
      worker.remove(source).catch((error) => {
        failures.push(error.message);
        throw error;
      }),
  });
  try {
    const removedPlaces = count('SELECT COUNT(*) AS n FROM places');
    // Only the bench's folder is added. The library's own are marked as half removed, so `resume`
    // removes them without ever reading their folders.
    const staying = await collection.addFolder(folder);
    const read = await until(() => collection.sources()[0].status === 'watching');
    if (!read) throw new Error('the bench folder was not read');
    db.prepare("UPDATE sources SET status = 'removing' WHERE id <> ?").run(staying.id);

    const stopWatching = watchEventLoop();
    const started = performance.now();
    collection.resume();
    const finished = await until(() => count('SELECT COUNT(*) AS n FROM sources') === 1);
    const took = performance.now() - started;
    return {
      removedPlaces,
      stayingPlaces: count('SELECT COUNT(*) AS n FROM places'),
      stayingTunes: count('SELECT COUNT(*) AS n FROM tunes'),
      finished,
      atOnce: failures.length === 0,
      failures,
      seconds: seconds(took),
      longestWaitMs: stopWatching(),
    };
  } finally {
    worker.dispose();
    turns.flush();
    collection.close();
    db.close();
  }
}

async function fill(dbPath) {
  const megabytes = () => statSync(dbPath).size / 2 ** 20;
  const before = megabytes();
  const db = openDatabase(dbPath);
  const count = (table) => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
  try {
    const stopWatching = watchEventLoop();
    const started = performance.now();
    await createSearchIndex(db).fill({
      turn: () => Promise.resolve(),
      stopped: () => performance.now() - started > LIMIT_MS,
      onBatch: () => undefined,
    });
    const took = performance.now() - started;
    const longestWaitMs = stopWatching();
    const tunes = count('tunes');
    const indexed = count('search_tunes');
    // What the log holds goes into the file, so its size says what was added.
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    return {
      tunes,
      indexed,
      finished: indexed === tunes && took <= LIMIT_MS,
      seconds: seconds(took),
      longestWaitMs,
      megabytesAdded: Math.round((megabytes() - before) * 10) / 10,
    };
  } finally {
    db.close();
  }
}

const SECTIONS = { removal, fill };

const args = process.argv.slice(2);
const only = args.indexOf('--only');
const names = only === -1 ? Object.keys(SECTIONS) : args.splice(only, 2).slice(1);
const library = args[0] === undefined ? undefined : resolve(args[0]);
if (
  library === undefined ||
  !statSync(library, { throwIfNoEntry: false })?.isFile() ||
  !names.every((name) => Object.hasOwn(SECTIONS, name))
) {
  console.error(
    `usage: node apps/storage/scripts/bench-library.mjs <live-sid.db> [--only ${Object.keys(SECTIONS).join('|')}]`,
  );
  process.exit(2);
}

const dir = mkdtempSync(join(tmpdir(), 'storage-bench-library-'));
try {
  const report = { library };
  for (const name of names) {
    const work = join(dir, name);
    mkdirSync(work);
    const copy = join(work, 'library.db');
    log(`${name}: copying the library`);
    const original = new DatabaseSync(library, { readOnly: true });
    try {
      await backup(original, copy);
    } finally {
      original.close();
    }
    log(`${name}: running`);
    report[name] = await SECTIONS[name](copy, work);
    rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
  console.log(JSON.stringify(report, null, 2));
} finally {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exit(0);

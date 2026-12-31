// Times storage's slow paths over a copy of a real library: `node apps/storage/scripts/bench-library.mjs
// <live-sid.db> [--only removal|fill|search]` after `pnpm --filter @live-sid/storage build`. The library is opened
// read-only and never written: each section works on a copy of its own, made with `backup()` in a temp
// folder and deleted at the end. It prints one JSON report and exits 0 once every section has run.
//
// removal: removes every source of the library through the built removal worker, beside a folder of one
// file that stays, and reports how long it took and the longest the main thread's event loop waited.
// fill: opens the copy, which migrates it, and fills the search index of the tunes that have no row,
// reading no folder. It reports how long that took, the longest the event loop waited and the
// megabytes the database grew by, from before it was opened.
// search: opens the copy, fills the search index if it needs it, and asks through the built query worker
// for the first page of All by best match and the tree's roots of each of `SEARCHES`, `REPEATS` times
// with the result kept from the last one out of the way. It reports the median and worst ms of each, the
// matches, the longest step of each (the longest the search went without asking whether a newer one had
// replaced it, on a connection that has kept nothing), and how long a "commando" sent right behind a
// "c" takes. Then, for each of `BROAD`: the same with a node chosen, a column sorted or Composers
// opened, both with nothing kept and with the search's result kept; and the tree's roots and a page
// with the copy's writer committing before each, the commits unannounced and then announced. It passes
// or fails nothing.
// It is not run in CI.
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { ALL_NODE } from '@live-sid/core';
import { RSID_12345, sidBytes, withTitle } from '../dist/__fixtures__/sids.js';
import { createCollection } from '../dist/collection/collection.js';
import { createWorkerAnswers } from '../dist/collection/query-protocol.js';
import { createQueryWorker } from '../dist/collection/query-worker.js';
import { createRemovalWorker } from '../dist/collection/removal-worker.js';
import { createWriteTurns } from '../dist/collection/slices.js';
import { createSearchIndex } from '../dist/search/search-index.js';
import { openDatabase, useLargeCache } from '../dist/store.js';

/** A removal or a fill still going after this long is given up on: each is meant to take well under it. */
const LIMIT_MS = 120_000;
const POLL_MS = 20;
const TICK_MS = 5;
const SEARCHES = [
  'commando',
  'hubbard',
  'last ninja',
  '"last ninja"',
  'comm',
  'com',
  'co',
  'c',
  's',
  'the',
  'monty depeche',
];
const REPEATS = 5;
/** The broad searches also timed with a node chosen, a column sorted and a writer committing. */
const BROAD = ['commando', 'com', 'c', 's'];
/** A search with no match, asked before each timed one so that none is answered from a kept result. */
const OTHER_SEARCH = 'qzxqzx';
/** The first page the bench asks for. */
const PAGE = 200;
/** How long a "c" is left to run before the "commando" that replaces it is sent. */
const BEHIND_MS = 20;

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

/** The median and worst of `times`, in ms to a tenth. */
function spread(times) {
  const sorted = [...times].sort((a, b) => a - b);
  const round = (ms) => Math.round(ms * 10) / 10;
  return { medianMs: round(sorted[Math.floor(sorted.length / 2)]), worstMs: round(sorted.at(-1)) };
}

/** What `ask` answered, and how long it took. */
async function timed(ask) {
  const started = performance.now();
  const reply = await ask();
  return { reply, ms: performance.now() - started };
}

/**
 * The longest stretch `requests` are worked on without asking whether they have been replaced,
 * answered here as the worker answers them, on a connection that has kept nothing.
 */
function longestStep(dbPath, requests) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  useLargeCache(db);
  let last = 0;
  let worst = 0;
  const step = () => {
    const now = performance.now();
    worst = Math.max(worst, now - last);
    last = now;
    return false;
  };
  try {
    const answer = createWorkerAnswers(db, new Int32Array(1), new Int32Array(1), {
      abandoned: step,
    });
    for (const request of requests) {
      last = performance.now();
      const reply = answer({ ...request, id: 1, searchNumber: 0 });
      step();
      if (reply.kind === 'failed') throw new Error(reply.reason);
    }
  } finally {
    db.close();
  }
  return worst;
}

const steps = (dbPath, requests) =>
  spread(Array.from({ length: REPEATS }, () => longestStep(dbPath, requests)));

const rowsRequest = (text, node = ALL_NODE, sort = null) => ({
  kind: 'rows',
  query: { node, search: text, sort, offset: 0, limit: PAGE },
});
const treeRequest = (text, node = null) => ({ kind: 'tree', node, search: text });
const ask = (worker, request) =>
  request.kind === 'tree' ? worker.tree(request.node, request.search) : worker.rows(request.query);

/** What a broad search is also asked with: a node of each kind, a column, both, and a grouping opened. */
async function choicesOf(worker) {
  const largestUnder = async (grouping) => {
    const children = await worker.tree({ grouping, path: [] }, null);
    return children.reduce((a, b) => (b.count > a.count ? b : a));
  };
  const source = (await worker.tree(null, null)).find((node) => node.ref.grouping === 'sources');
  const composer = await largestUnder('composers');
  const chip = await largestUnder('chip');
  const byComposer = { column: 'composer', direction: 'ascending' };
  const byYear = { column: 'year', direction: 'descending' };
  const composers = { grouping: 'composers', path: [] };
  return [
    ['All by composer', (text) => rowsRequest(text, ALL_NODE, byComposer)],
    ['All by year, descending', (text) => rowsRequest(text, ALL_NODE, byYear)],
    [`Chip > ${chip.label} (${chip.count})`, (text) => rowsRequest(text, chip.ref)],
    [
      `Composers > ${composer.label} (${composer.count})`,
      (text) => rowsRequest(text, composer.ref),
    ],
    [`source folder (${source.count})`, (text) => rowsRequest(text, source.ref)],
    ['source folder by composer', (text) => rowsRequest(text, source.ref, byComposer)],
    ['Composers opened', (text) => treeRequest(text, composers)],
  ];
}

/** The tree's roots and a page of `text`, timed together, with the writer committing before each. */
async function whileWriting(db, worker, text) {
  const commit = db.prepare('UPDATE sources SET last_caught_up = ?');
  let commits = 0;
  const pair = async ({ writing, announced }) => {
    let ms = 0;
    for (const request of [treeRequest(text), rowsRequest(text)]) {
      if (writing) commit.run(++commits);
      // Once for the two, as the page asks both after one `collection-changed`.
      if (announced && request.kind === 'tree') worker.announce();
      ms += (await timed(() => ask(worker, request))).ms;
    }
    return ms;
  };
  const times = async (how) => {
    const all = [];
    for (let i = 0; i < REPEATS; i++) all.push(await pair(how));
    return spread(all);
  };
  await pair({ writing: false, announced: false });
  return {
    search: text,
    noCommit: await times({ writing: false, announced: false }),
    commitBetween: await times({ writing: true, announced: false }),
    commitAndAnnounce: await times({ writing: true, announced: true }),
  };
}

async function search(dbPath) {
  const db = openDatabase(dbPath);
  const count = (table) => Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n);
  let worker;
  try {
    const started = performance.now();
    await createSearchIndex(db).fill({
      turn: () => Promise.resolve(),
      stopped: () => performance.now() - started > LIMIT_MS,
      onBatch: () => undefined,
    });
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    worker = createQueryWorker({
      workerUrl: new URL('../dist/query.worker.js', import.meta.url),
      dbPath,
    });
    const page = (text) =>
      worker.rows({ node: ALL_NODE, search: text, sort: null, offset: 0, limit: PAGE });
    const forget = () => page(OTHER_SEARCH);

    const searches = [];
    for (const text of SEARCHES) {
      const pages = [];
      const roots = [];
      let found;
      for (let i = 0; i < REPEATS; i++) {
        await forget();
        const first = await timed(() => page(text));
        found = first.reply;
        pages.push(first.ms);
        roots.push((await timed(() => worker.tree(null, text))).ms);
      }
      const longest = steps(dbPath, [rowsRequest(text), treeRequest(text)]);
      searches.push({
        search: text,
        matches: found.total,
        partial: found.partial,
        page: spread(pages),
        roots: spread(roots),
        longestStep: longest,
      });
    }

    const choices = await choicesOf(worker);
    const chosen = [];
    for (const text of BROAD) {
      for (const [name, requestOf] of choices) {
        const request = requestOf(text);
        const first = [];
        const kept = [];
        let reply;
        for (let i = 0; i < REPEATS; i++) {
          await forget();
          first.push((await timed(() => ask(worker, request))).ms);
          await forget();
          await page(text);
          const again = await timed(() => ask(worker, request));
          reply = again.reply;
          kept.push(again.ms);
        }
        chosen.push({
          search: text,
          chosen: name,
          total: reply.total ?? reply.length,
          nothingKept: spread(first),
          resultKept: spread(kept),
          longestStep: steps(dbPath, [request]),
        });
      }
    }

    const writing = [];
    for (const text of BROAD) writing.push(await whileWriting(db, worker, text));

    const behind = [];
    let abandoned = 0;
    for (let i = 0; i < REPEATS; i++) {
      await forget();
      const replaced = page('c').then(
        () => false,
        () => true,
      );
      await sleep(BEHIND_MS);
      behind.push((await timed(() => page('commando'))).ms);
      if (await replaced) abandoned++;
    }
    return {
      tunes: count('tunes'),
      indexed: count('search_tunes'),
      searches,
      chosen,
      whileWriting: writing,
      commandoBehindC: { sentAfterMs: BEHIND_MS, ...spread(behind), cAbandoned: abandoned },
    };
  } finally {
    worker?.dispose();
    db.close();
  }
}

const SECTIONS = { removal, fill, search };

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

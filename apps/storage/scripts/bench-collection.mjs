// Times the Browser's three queries over a real collection: `node apps/storage/scripts/bench-collection.mjs
// <hvscFolder>` after `pnpm --filter @live-sid/storage build`. It opens a temp database, adds the folder,
// waits for every file to be read, then asks over a link (so the reply's structured clone is in the time)
// for: every tree call; the first page, last page and two mid-list jumps (limit 200) of All, every grouping root,
// of each grouping's largest node, and of the largest folder under each source, at every sort column both
// ways; and the subtunes of the tunes with the most and of every 150th. Each is asked three times. It
// prints one JSON report of the worst ms per kind of query against the budget, and exits 1 on a miss.
// It is not run in CI.
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createLinkPair } from '@live-sid/core/testing';
import { createCollection } from '../dist/collection/collection.js';
import { serveCollection } from '../dist/collection/serve-collection.js';
import { openDatabase } from '../dist/store.js';

const BUDGET_MS = 50;
const REPEATS = 3;
const PAGE = 200;
const COLUMNS = [
  'title',
  'composer',
  'artist',
  'year',
  'length',
  'bpm',
  'key',
  'chip',
  'clock',
  'subtunes',
  'sids',
  'group',
  'folder',
];

const folder = process.argv[2] === undefined ? undefined : resolve(process.argv[2]);
if (folder === undefined || !statSync(folder, { throwIfNoEntry: false })?.isDirectory()) {
  console.error(
    'usage: node apps/storage/scripts/bench-collection.mjs <folder of SID files, e.g. C64Music>',
  );
  process.exit(2);
}

const log = (message) => console.error(`[bench] ${message}`);
const dir = mkdtempSync(join(tmpdir(), 'storage-bench-'));
const db = openDatabase(join(dir, 'bench.db'));
const collection = createCollection(db, {
  log: { warn: (message) => log(message), error: (message) => log(message) },
});

const [coreEnd, storageEnd] = createLinkPair();
serveCollection(collection, storageEnd);
let nextId = 1;
const waiting = new Map();
coreEnd.onMessage((message) => {
  const wait = waiting.get(message.id);
  if (wait === undefined) return;
  waiting.delete(message.id);
  if (message.kind === 'failed') wait.reject(new Error(message.reason));
  else wait.resolve(message);
});
const ask = (request) =>
  new Promise((resolveReply, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve: resolveReply, reject });
    coreEnd.send({ ...request, id });
  });

/** Asks `REPEATS` times; returns the worst time and the last reply. */
async function timed(request) {
  let worst = 0;
  let reply;
  for (let i = 0; i < REPEATS; i++) {
    const start = performance.now();
    reply = await ask(request);
    worst = Math.max(worst, performance.now() - start);
  }
  return { worst, reply };
}

const kinds = new Map();
function record(kind, label, ms) {
  const entry = kinds.get(kind) ?? { calls: 0, worstMs: 0, worstQuery: '' };
  entry.calls++;
  if (ms > entry.worstMs) {
    entry.worstMs = ms;
    entry.worstQuery = label;
  }
  kinds.set(kind, entry);
}

async function waitForRead() {
  const started = performance.now();
  await collection.addFolder(folder);
  for (let last = 0; ;) {
    await new Promise((done) => setTimeout(done, 500));
    const source = collection.sources()[0];
    if (performance.now() - last > 10_000) {
      log(`${source.status}: ${source.read} of ${source.total} read`);
      last = performance.now();
    }
    if (source.status === 'watching' && source.total > 0 && source.read === source.total) {
      return { readMs: performance.now() - started, tunes: source.tunes };
    }
  }
}

async function benchTree() {
  const roots = await timed({ kind: 'tree', node: null, search: null });
  record('tree(null)', 'tree(null)', roots.worst);
  const queue = [...roots.reply.nodes];
  while (queue.length > 0) {
    const node = queue.shift();
    if (!node.hasChildren) continue;
    const { worst, reply } = await timed({ kind: 'tree', node: node.ref, search: null });
    const depth = node.ref.path.length === 0 ? 'root' : 'node';
    record(`tree(${depth})`, `tree(${node.ref.grouping}/${node.ref.path.join('/')})`, worst);
    queue.push(...reply.nodes);
  }
  return roots.reply.nodes;
}

/** The nodes whose pages are timed: All, every grouping root, and the biggest child of each root and of each source. */
async function pageNodes(rootNodes) {
  const nodes = [];
  for (const root of rootNodes) {
    if (root.count === 0) continue;
    nodes.push(root);
    if (!root.hasChildren) continue;
    const { reply } = await timed({ kind: 'tree', node: root.ref, search: null });
    const biggest = reply.nodes.reduce((a, b) => (b.count > a.count ? b : a), reply.nodes[0]);
    nodes.push(biggest);
  }
  return nodes;
}

async function benchRows(nodes) {
  for (const node of nodes) {
    const where = `${node.ref.grouping}/${node.ref.path.join('/')} (${node.count})`;
    const last = Math.max(0, node.count - PAGE);
    const offsets = [
      ['first', [0]],
      ['last', [last]],
      ['jump', [Math.floor(node.count * 0.5), Math.floor(node.count * 0.7)]],
    ];
    for (const column of COLUMNS) {
      for (const direction of ['ascending', 'descending']) {
        for (const [kind, list] of offsets) {
          for (const offset of list) {
            const query = {
              node: node.ref,
              search: null,
              sort: { column, direction },
              offset,
              limit: PAGE,
            };
            const { worst, reply } = await timed({ kind: 'rows', query });
            if (reply.page.total !== node.count)
              throw new Error(`${where}: total ${reply.page.total}`);
            record(`rows(${kind})`, `${where} by ${column} ${direction} from ${offset}`, worst);
          }
        }
      }
    }
    log(`paged ${where}`);
  }
}

async function benchSubtunes() {
  const most = db
    .prepare('SELECT sid_hash FROM tunes ORDER BY songs DESC, sid_hash LIMIT 100')
    .all();
  const spread = db.prepare('SELECT sid_hash FROM tunes WHERE rowid % 150 = 0').all();
  for (const row of [...most, ...spread]) {
    const { worst, reply } = await timed({ kind: 'subtunes', sidHash: row.sid_hash });
    record('subtunes', `subtunes(${row.sid_hash}) of ${reply.subtunes.length}`, worst);
  }
}

let ok = false;
try {
  const { readMs, tunes } = await waitForRead();
  log(`read ${tunes} places in ${(readMs / 1000).toFixed(1)} s`);
  const rootNodes = await benchTree();
  await benchRows(await pageNodes(rootNodes));
  await benchSubtunes();

  const queries = Object.fromEntries(
    [...kinds].map(([kind, entry]) => [
      kind,
      {
        calls: entry.calls,
        worstMs: Math.round(entry.worstMs * 10) / 10,
        budgetMs: BUDGET_MS,
        ok: entry.worstMs < BUDGET_MS,
        worstQuery: entry.worstQuery,
      },
    ]),
  );
  ok = Object.values(queries).every((entry) => entry.ok);
  console.log(
    JSON.stringify(
      {
        folder,
        places: tunes,
        readSeconds: Math.round(readMs / 100) / 10,
        budgetMs: BUDGET_MS,
        ok,
        queries,
      },
      null,
      2,
    ),
  );
} finally {
  collection.close();
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
}
process.exit(ok ? 0 : 1);

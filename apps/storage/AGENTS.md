# storage (Live SID)

The Node process that keeps settings, devices, layout and window state, and the music collection
(sources, and the places, tunes and subtunes read from them), in one `node:sqlite` database, and
answers the app core's messages over any `Link` it is handed. It owns the file and its schema; it
owns no opinion about what a valid settings record is.

## How it works

- `src/store.ts` — `openDatabase` (the connection, the ordered migrations, the corrupt-file
  recovery), `createStore` (the settings store on a connection) and `openStore` (both).
- `src/handler.ts` — `serveStorage(store, link)`: `load` and `save`, one call per link.
- `src/seed.ts` — `openProcessStore` opens the store for the process, applies the development seed
  and hands back the shared `database` beside it.
- `src/process.ts` — the Electron utility-process entry (`./process` export). Reads `LIVE_SID_DB`,
  `LIVE_SID_MODE` and `LIVE_SID_SEED`, builds the collection and resumes its sources, serves
  `serveStorage` and `serveCollection` on each `connect` message with a port (stopping the latter when
  that port closes), and closes the
  collection then the store on `shutdown`.
- `src/sources/` — `Source`, the interface a place for SID files implements and the only thing the
  collection knows of where files live; `createFolderSource`, the `node:fs` implementation;
  `resolveWithinRoot`, the path confinement.
- `src/collection/` — `createCollection` (sources, one job chain per source, status, change events),
  `catch-up.ts` (walk a source and reconcile it with the tables), `reader.ts` (the batched read job),
  `tables.ts` (every statement on the collection's tables) and `serveCollection` (`add-folder`,
  `remove-source`, and the `sources` and `collection-changed` broadcasts).
- `src/hvsc/` — HVSC's documents: `detect.ts` (HVSC roots beneath and above a source, by their
  documents and sections, never a folder's name), `release.ts` (`HVSC.txt`), `stil.ts` and
  `songlengths.ts` (the parsers, lazy generators), `documents.ts` (stores the documents once, in
  yielding slices, and joins tunes to them from an `onTunesChanged` hook and by re-joining in batches
  when documents or roots land after the tunes). `collection.ts` calls it after each walk.
- `src/index/` — the collection index: `groupings.ts` (the pure membership rules and sort keys: tune
  facts in, node paths out, plus the bucket ids and labels), `index-store.ts` (`reindex(hashes)`:
  nodes, membership and counts, run from an `onTunesChanged` hook after the STIL join) and
  `scan-records.ts` (`putScanRecord`, `getScanRecord` and the BPM/key derivation).
- `src/__fixtures__/sids.ts` — the four HVSC files storage's specs use, `withTitle` and `withHeader`.

## Conventions

- Specs use real files in a temp directory, or `:memory:`. Do not mock `node:sqlite`.
- Records are stored as the JSON core sent. Storage never validates, defaults or migrates record
  contents: `loaded` carries the raw parse and core's `normalizeSnapshot` decides what it means.
- Schema changes are a new entry at the end of `MIGRATIONS`, never an edit to an existing one. The
  collection's tables declare no foreign keys; the code deletes in the order it needs.
- Every change to `places`, `tunes` or `subtunes` goes through a `Tables` method, each of which is
  one transaction that calls the `onTunesChanged` hooks. Do not write those tables from anywhere
  else: whatever hooks in (the browse counts, the STIL join) would drift.
- **The index's invariant: a node's count changes only with its membership, in one transaction.**
  `index_nodes.count` is the number of `index_members` rows under the node, kept by `reindex` inside the
  transaction of the change that moved the tune (or of `putScanRecord`). Nothing else writes
  `index_nodes`, `index_members` or the `sk_*` sort-key columns; a node whose count reaches 0 is deleted.
  Under Sources a member is a place, not a tune, so a duplicate counts once per place.
- A source's own data shapes stop at its edge. Paths that cross `Source` are relative to its root and
  `/`-separated; nothing outside `folder-source.ts` and `within-root.ts` touches a root's real path,
  except `hvsc/detect.ts`, which must look at a folder's ancestors for HVSC's documents and does so
  read-only (`lstat`, and the documents' own reads).
- Specs for the collection write real SID bytes into temp folders. Commit no HVSC tune beyond those
  in `__fixtures__/sids.ts`; derive more files with `withTitle`. Shorten the debounce and polling
  through `createCollection`'s options rather than faking timers.
- Relative imports carry `.js` extensions; specs sit beside the module as `*.spec.ts`.

## Hazards

- **Shutdown order is main's job** (`apps/desktop`'s quit sequence). Storage handles each save as it arrives and keeps no queue, and
  messages on different links have no order between them. Main must send `shutdown` only after its
  own window save and the renderer's flush were both answered `saved`; sending it earlier loses
  saves silently.
- **The seed runs only for a database that did not exist, and only in `development`.** Checking
  after `openStore` would always see a file and never seed.
- **A file that is not a database is renamed, not deleted.** `<file>.corrupt-<epochMs>` keeps what
  was there. Only SQLite's corrupt and not-a-database errors trigger it, so a permission error
  still fails loudly rather than moving a good file.
- **`node:sqlite` may print an ExperimentalWarning** on some Node builds. It is harmless.
- **The settings store closes the shared connection.** Close the collection first; its jobs check
  that they were closed before they touch the database, and that check only holds if `close()` ran.
- **Everything shares one thread with the links.** A synchronous run longer than about 10 ms delays
  every query behind it. Keep a transaction to tens of rows and `setImmediate` between batches; do
  not widen a batch to go faster. On a database file a row costs about 0.2 ms (12.9 ms per 64 reads
  and 41.6 ms per 200 deletes measured, 9 times the in-memory cost), so the reader, the removal and
  the watcher's changes write `ROW_CHUNK` rows per transaction and yield through `createYielder`
  (`collection/slices.ts`) once about 8 ms have run, rather than counting rows. Size a new loop
  against a file, not `:memory:`.
- **A root that is gone is not a root that is empty.** A walk that ends with the root unreachable
  sweeps nothing (`catchUp` returns `unavailable`), and the source goes `offline` with its places and
  tunes kept. Reading the half walk as "everything was deleted" would wipe the collection.
- **Windows does not tell a watcher its root moved.** A renamed root keeps its watcher on the moved
  folder, which goes on reporting events whose files then stat as missing. The folder source
  compares the root's identity on an interval and before it reports any batch; keep both.
- **A watcher event for a deleted root arrives as an absolute path, repeatedly.** The source treats
  that as a cue to check the root, not as a file path.
- **The walk never follows a symlink, and `read` refuses one that leaves the root.** Confinement is
  `realpath` on both the root and the target, not a string prefix test.
- **A tune is its file's MD5.** The reader hashes the bytes it parses and must agree with
  `libs/tunes`'s `md5Hex`; a different hash re-keys every tune and orphans what hangs off them.
- **A place that could not be read has no hash.** It is `failed`, counts as read, is not a tune in
  `SourceInfo.tunes`, and goes back to `pending` at the next catch-up.
- **Removing a source answers once it is hidden, and deletes in the background.** `removeSource`
  marks the row `removing`, drops the runtime and replies; places go first and the row last, in time
  slices, with `collection-changed` as they go (a core request times out after 5 s and an HVSC-sized
  delete takes about 12 s). A start that finds a `removing` row finishes the delete in `resume()`
  instead of reading the source again.
- **A file past 4 MB is not read.** The reader marks its place `failed` (retried at each catch-up, which
  costs no read) rather than loading it whole; it is not a tune.
- **The hook runs inside the transaction.** A throw rolls the change back and fails the job that made
  it. Do not `BEGIN` or `COMMIT` in one. It receives hashes only, and not at all for a change no hash
  is part of (a place listed but not yet read).

- **HVSC's documents are read once and kept.** A newer release replaces an older one's rows (stamped by
  `gen`, swept in chunks after the upsert); an equal or older one is ignored. A document that cannot be
  parsed is recorded `unreadable` in `hvsc_documents` and retried only when its size or time moves.
  Parsing and writing run in slices of about 8 ms; keep them so, `STIL.txt` is several MB.
- **The join fills `subtunes.stil_*`, `subtune_covers` and `tune_hvsc`,** in the hook, from Songlengths
  by hash and STIL by HVSC path. `stil_title` and `stil_artist` are the subtune's first cover; the
  covers table holds a medley whole. A length the join took from Songlengths is not put back to the
  header's when a later release drops the hash; a re-read of the file does.

## When a change here ripples

- **Changed what `load` returns or `save` accepts, or a table or column?** `apps/core` reads the
  raw snapshot through `normalizeSnapshot` and writes `StoredPatch`; a shape storage no longer
  round-trips loads as defaults in core with no compile error. Add a migration, keep old rows
  readable, and run core's tests and storage's. Detail: [`apps/core/AGENTS.md`](../core/AGENTS.md).
- **Changed what a collection message carries, or the meaning of a `SourceInfo` count?** The app
  core and the UI read `SourceInfo` as the Sources node's figures: `tunes` is places read, and
  core's messages are the contract. A kind this process does not handle compiles and then times out
  after 5 s in core. Detail: [`apps/core/AGENTS.md`](../core/AGENTS.md).
- **Changed the columns of `places`, `tunes`, `subtunes` or `folders`, or when `onTunesChanged`
  fires?** Whatever joins on those tables or hooks in (the tree, rows and subtunes queries, the STIL
  join) reads the old shape with no compile error and answers stale or wrong counts. Add a
  migration, and update every reader and hook in the same change.
- **Changed `Source`?** `folder-source.ts` is its only implementation today and a later source will
  follow it; `collection.ts` calls every member. Change them together and run the collection specs.
- **Changed the process's environment inputs or its `connect`/`shutdown` messages?** `apps/desktop`
  forks this process and speaks those messages, and holds the shutdown order described above; a
  mismatch leaves the app with no storage. Update `apps/desktop/src/processes.ts` and `main.ts` in
  the same change. Detail: [`apps/desktop/AGENTS.md`](../desktop/AGENTS.md).
- **Changed a membership rule, a bucket id or label in `index/groupings.ts`, or a column `reindex` reads?**
  Stored membership and `sk_*` keys are only recomputed for a tune when a hook touches it, so existing
  rows keep the old rules until a re-read or `touchTunes`. The ids and labels are what the tree returns
  and the UI echoes back. Add a migration that clears the index, and re-touch every tune.
- **Added or changed an import of a library (`@sidablist/core`, `@sidablist/analysis`)?** `apps/desktop`'s bundle step
  bundles this process with it; a library the bundle cannot resolve fails `pnpm bundle`, not the
  build. Run `pnpm build` first and then `pnpm --filter @live-sid/desktop bundle`.

## Commands

```
pnpm --filter @live-sid/storage build
pnpm --filter @live-sid/storage test
pnpm --filter @live-sid/storage typecheck
```

## Further reading

- [`AGENTS.md`](../../AGENTS.md) — the root map.
- [`apps/core/AGENTS.md`](../core/AGENTS.md) — the message contract and records this process serves.

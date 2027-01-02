# storage (Live SID)

The Node process that keeps settings, devices, layout and window state, and the music collection
(sources, and the places, tunes and subtunes read from them), in one `node:sqlite` database, and
answers the app core's messages over any `Link` it is handed. It owns the file and its schema; it
owns no opinion about what a valid settings record is.

## How it works

- `src/store.ts` — `openDatabase` (the connection, the ordered migrations, the corrupt-file
  recovery), `createStore` (the settings store on a connection) and `openStore` (both).
- `src/handler.ts` — `serveStorage(store, link, turns)`: `load` and `save`, one call per link. The
  saves not yet written are kept per store, for every link's `load`.
- `src/seed.ts` — `openProcessStore` opens the store for the process, applies the development seed
  and hands back the shared `database` beside it.
- `src/query.worker.ts` — the query worker's entry, a file of its own beside `process.js` (the bundle emits it as
  `query.worker`): a read-only connection answering `tree`, `rows` and `subtunes`, the first two each
  from one state of the collection; see Hazards.
- `src/removal.worker.ts` — the removal worker's entry, another such file (`removal.worker`): a writing
  connection of its own that removes one source in one transaction and ends.
- `src/process.ts` — the Electron utility-process entry (`./process` export). Lowers its own priority
  to below normal first, so a long read yields to playback's frame releases. Reads `LIVE_SID_DB`,
  `LIVE_SID_MODE` and `LIVE_SID_SEED`, builds the collection and resumes its sources, serves
  `serveStorage` and `serveCollection` on each `connect` message with `peer: 'ui'` and a port
  (stopping the latter when that port closes), serves the tune store on `peer: 'playback'` (a new
  playback link replaces and closes the one before it). It makes the one `WriteTurns` and the removal
  worker's client, and on `shutdown` ends a running removal, writes what was held for it, then closes
  the collection and the store.
- `src/tune-store/` — `serveTuneStore`, the playback link's `get-bytes`, `get-index` and `put-index`
  over `Collection.readTune`, `getScanRecord` and `putScanRecord`; a throw is answered `failed`.
  `createPlaybackPeer` serves it on each new playback port. `readTune` re-hashes what it reads, and a
  place that no longer matches goes back to pending for a catch-up.
- `src/sources/` — `Source`, the interface a place for SID files implements and the only thing the
  collection knows of where files live; `createFolderSource`, the `node:fs` implementation;
  `resolveWithinRoot`, the path confinement.
- `src/collection/` — `createCollection` (sources, one job chain per source, status, change events),
  `catch-up.ts` (walk a source and reconcile it with the tables), `reader.ts` (the batched read job),
  `tables.ts` (every statement on the collection's tables) and `serveCollection` (`add-folder`,
  `remove-source`, `tune-bytes`, which reads the file on this thread, and the `sources` and
  `collection-changed` broadcasts). `remove-at-once.ts` is the
  one-transaction removal and the rule for using it, `removal-worker.ts` the client of the thread that
  runs it, and `slices.ts` the time slicing and `WriteTurns`, who may write when.
- `src/hvsc/` — HVSC's documents: `detect.ts` (HVSC roots beneath and above a source, by their
  documents and sections, never a folder's name), `release.ts` (`HVSC.txt`), `stil.ts` and
  `songlengths.ts` (the parsers, lazy generators), `documents.ts` (stores the documents once, in
  yielding slices, and joins tunes to them from an `onTunesChanged` hook and by re-joining in batches
  when documents or roots land after the tunes). `collection.ts` calls it after each walk.
- `src/index/` — the collection index: `groupings.ts` (the pure membership rules and sort keys: tune
  facts in, node paths out, plus the bucket ids and labels), `index-store.ts` (`reindex(hashes)`:
  nodes, membership and counts, run from an `onTunesChanged` hook after the STIL join),
  `scan-records.ts` (`putScanRecord`, `getScanRecord` and the BPM/key derivation) and `queries.ts`
  (`createQueries`: `tree`, `rows` and `subtunes`, which `Collection` exposes and `serveCollection`
  answers over the link; with a search, `tree` and `rows` answer from its matches).
- `src/search/` — `search-index.ts` (`createSearchIndex`): the full-text index of the tunes. `search`
  (FTS5, holding words and no text) has each tune's composers, titles and file names, covers, and
  release and STIL text, folded by core's `searchReadings`; `search_tunes` has its hash and title
  key. STIL's whole-file entry is read from `hvsc_stil` and `hvsc_stil_covers` by the tune's
  `tune_hvsc.path`, as the join gives it only to a subtune lacking its own. `drop` runs from an
  `onTunesChanged` hook after `reindex`; `fill` writes the missing rows. `collection.ts` makes a
  fill due when `drop` notes tunes, at `resume()` and after an at-once removal.
  `searcher.ts` (`createSearcher`, used by `createQueries`): the matching tunes of a text in best-match
  order, a node's matches paged by best match or a column, and the tree's counts. It keeps the last
  result until the text or the collection changes; in the query worker, until the text changes or a
  change is announced (see Hazards).
- `scripts/bench-collection.mjs` — times those queries over a real folder; see Commands.
- `scripts/bench-library.mjs` — times storage's slow paths over a copy of a real library; see Commands.
- `src/__fixtures__/sids.ts` — the HVSC files storage's specs use, `withTitle` and `withHeader`.

## Conventions

- Specs use real files in a temp directory, or `:memory:`. Do not mock `node:sqlite`.
- Records are stored as the JSON core sent. Storage never validates, defaults or migrates record
  contents: `loaded` carries the raw parse and core's `normalizeSnapshot` decides what it means.
- Schema changes are a new entry at the end of `MIGRATIONS`, never an edit to an existing one. The
  collection's tables declare no foreign keys; the code deletes in the order it needs.
- Every change to `places`, `tunes` or `subtunes` goes through a `Tables` method, each of which is
  one transaction that calls the `onTunesChanged` hooks. Do not write those tables from anywhere
  else: whatever hooks in (the browse counts, the STIL join) would drift. The one exception is
  `remove-at-once.ts`.
- **A new table derived from tunes must be added to `remove-at-once.ts`, or its rows outlive their
  tunes.** It does not go tune by tune: it carries out the rows that stay from each table in
  `TUNE_TABLES` (keyed by `sid_hash`), empties the tables, puts the rows back, sets the node counts from
  the members, and runs `documents.join`, `index.reindex` and the search index's `drop` itself on the
  tunes other sources share, `drop` only on those whose search row would differ: it compares the
  index's `content` before anything changes and after.
  A new `onTunesChanged` hook goes there too. `scan_records` stays. `search` and `search_tunes` are not
  in `TUNE_TABLES`: the rows of the tunes that go are deleted by id.
- **The search index's invariant: a tune's row is there exactly when it is current.** `drop` deletes it
  in the transaction that changed the tune, and `fill` writes the missing rows, so a folder being read,
  a library from before search and a fill cut short are one case: a tune with no row. The one other
  writer is a removal a few rows at a time, which writes the rows of the tunes that stay back in its own
  transaction (`writeNow`), so that they never leave search. A change to what a
  row is made of goes through `drop` too, and what a row holds is read in `search-index.ts`'s `read`,
  so that `content` sees it.
- **Every write on the main thread takes its turn (`WriteTurns`),** because while a removal's thread
  writes, nothing else may. A job awaits `turn()` before each transaction and looks at `stopped()`
  again after it (a turn is held while the removal runs, not while it waits for a listing to end; a
  new `during` does wait for a waiting one); work that cannot wait part way (`catchUp`'s listing)
  runs inside `during()`, and never awaits a turn there; a write from outside the jobs goes through
  `write()`. Every write transaction starts with `BEGIN IMMEDIATE`.
- **The index's invariant: a node's count changes only with its membership, in one transaction.**
  `index_nodes.count` is the number of `index_members` rows under the node, kept by `reindex` inside the
  transaction of the change that moved the tune (or of `putScanRecord`). Nothing else writes
  `index_nodes`, `index_members` or the `sk_*` sort-key columns; a node whose count reaches 0 is deleted.
  Under Sources a member is a place, not a tune, so a duplicate counts once per place. Every grouping
  but Sources also has a root node (parent `-1`, value `''`) that each of its tunes is a member of once:
  its count is the grouping's tunes, and `rows` pages it like any node. Top-level nodes have parent `0`.
  All has no `index_nodes` row: it counts from `tunes` (`SELECT COUNT(*)`, or with a search its matches),
  and a page of it is a scan of the sort index with nothing filtered out.
- **`rows` is ordered by the database, in one fixed order:** a missing key last (NULL, a blank text key, and
  a chip or clock of `unknown`), then the key, then title, then `sid_hash` (then place under Sources),
  with title and hash ascending in both directions. The title key is the header's title, else (when it
  is blank or `<?>`, or the tune is unreadable) the file name of its first read place. There is one key
  per tune, so a duplicate sorts by that name even where its row shows another copy's. The composer key
  is blank for a `<?>` composer; the artist key is the first known artist of the file, the start
  subtune's first, then by subtune and position. A migration that writes a text key uses `sort_text`,
  not SQLite's `lower`, which changes ASCII only. Each `tunes_by_<column>` and `_desc` index is that
  order in full, built on the key expressions in `queries.ts`. A page of a big node is read off one, a
  small node is joined to its members and sorted whole. The scan tells a node's tunes by a bit of
  `tunes.sk_members` (a grouping's root, and each bucket of BPM, key, length and chip: `MEMBER_NODES`), by
  `tunes.sk_folder_id` being under the folder (Sources, while no two places share a hash), or else by
  looking each tune up in `index_members`. Both columns are the last of every sort index, so the test never
  leaves the index entry; `reindex` keeps them with the membership, and only writes them when they change.
- **A search's column sort is that same order over its matches.** Best match is the searcher's own: how
  many plain words (only when no tune has them all), then the place (the exact title, oldest first, then
  composer, title, covers, other), then title as the table sorts it, hash and place.
- **`<?>` is HVSC's "not known", in a header and in STIL, and only the exact text counts** (`known` in
  `groupings.ts`): `D. Ritter <?>` stays as written. It is in no composer or cover node. A row reads a
  blank or `<?>` composer as `Unknown`, shows the file name for a `<?>` title, and lists every artist
  of the file in the artist key's order, each once, any `<?>` as one `Unknown` at the end; a subtune
  row does the same with its own artists, and reads a `<?>` song title or subtune name as `Unknown` in its place.
- A source's own data shapes stop at its edge. Paths that cross `Source` are relative to its root and
  `/`-separated; nothing outside `folder-source.ts` and `within-root.ts` touches a root's real path,
  except `hvsc/detect.ts`, which must look at a folder's ancestors for HVSC's documents and does so
  read-only (`lstat`, and the documents' own reads).
- Specs for the collection write real SID bytes into temp folders. Commit no HVSC tune beyond those
  in `__fixtures__/sids.ts`; derive more files with `withTitle`. Shorten the debounce and polling
  through `createCollection`'s options rather than faking timers.
- Relative imports carry `.js` extensions; specs sit beside the module as `*.spec.ts`.

## Hazards

- **Shutdown order is main's job** (`apps/desktop`'s quit sequence). Messages on different links have no
  order between them, so main must send `shutdown` only after its own window save and the renderer's
  flush were both answered `saved`, or it has given up waiting; a save sent after `shutdown` is lost
  silently. A save that arrived is written: at once, or, while a removal has the database, held in
  order and written when it ends, or by `shutdown` once the removal's thread is ended.
- **While a removal has the database, what writes is answered late or early.** A `save` is answered
  `saved` only once written; a `load` is still answered at once, with the held saves applied, since
  main gives up on it after 2 s. `put-index` is answered `stored` as soon as storage has the
  record, since playback waits for that answer before it starts a tune never scanned and gives up
  after 10 s; a failure after that is only logged, and `get-index` does not see the record until it
  is written.
  Adding and removing a folder still answer at once. A write that waits inside SQLite holds up
  everything storage answers: the writer's 15 s busy timeout is a backstop, not the design.
- **The seed runs only for a database that did not exist, and only in `development`.** Checking
  after `openStore` would always see a file and never seed.
- **A file that is not a database is renamed, not deleted.** `<file>.corrupt-<epochMs>` keeps what
  was there. Only SQLite's corrupt and not-a-database errors trigger it, so a permission error
  still fails loudly rather than moving a good file.
- **`node:sqlite` may print an ExperimentalWarning** on some Node builds. It is harmless.
- **The settings store closes the shared connection.** Close the collection first; its jobs check
  that they were closed before they touch the database, and that check only holds if `close()` ran.
- **The writer shares one thread with the links.** A synchronous run longer than about 10 ms delays
  every link message behind it, and while a collection is read the thread is never idle. Keep a transaction
  to a few rows and `setImmediate` between batches; do not widen a batch to go faster. On HVSC's
  database file a tune row costs about 2.5 ms (26 sort indexes) and a commit about 10 ms of sync, so
  the reader, the removal a few rows at a time and the watcher's changes write `ROW_CHUNK` rows per
  transaction and yield through `createYielder` (`collection/slices.ts`) once about 8 ms have run,
  rather than counting rows. Size a new loop against a file, not `:memory:`. What cannot be sliced,
  removing a source in one transaction, runs on a thread of its own. A checkpoint (the log moved into the file, with
  its syncs) stops this thread for 40 to 50 ms about once a second during a read; the Browser's
  queries are not behind it, because they run in the query worker (next item). A checkpoint in a
  worker was tried and fails: the log never restarts under continuous writes and grew to 8 GB in
  three minutes.
- **Nothing may `VACUUM` the database.** A tune's `tunes.rowid` is its `search_tunes.id` and its
  `search` rowid. `tunes` has no integer key, so a `VACUUM` could renumber it and leave every search
  row on another tune.
- **FTS5's own merging is off,** because it made some commits 70 ms. `fill` merges in small steps between
  its batches; without them a search by the start of a word is some fifty times slower. A writer of
  `search` rows other than `fill` must be followed by one: `writeNow`'s rows are merged by the fill
  its `drop` makes due.
- **A fill's transaction is sized by time, at most 64 tunes,** to about 20 ms with its commit, where
  FTS5 does its work. It is not part of the reader's transactions: that cost the reader about 3 ms each.
- **A count of places is a read of `place_counts`, not a scan.** Triggers on `places` keep it by
  source and read state; `counts` scanned the whole table before, 20 to 30 ms on HVSC, four times a
  second while reading.
- **A deep page of a node with no bit and no folder costs a probe per tune the scan passes.** That is a composer, group,
  year or cover node past `scanFrom` members, and any Sources node once two places share a hash. The middle of
  one passes up to half the collection, and more when its members sit at one end of the order: 25 to 45 ms on
  HVSC's 62k tunes, against 5 to 10 for the same page by bit or folder. The probe is fast only while it stays in
  memory: `openDatabase` sets `cache_size` and `mmap_size` for it, and without them it takes five times as long.
  The statements name their index (`INDEXED BY`, and `CROSS JOIN` for the order of tables) rather than leave it to
  the planner, so no `ANALYZE` is run and a key expression that no longer matches its index fails loudly.
- **The Browser's queries run in a worker, on a read-only connection of their own.** `process.ts` starts
  `query.worker.js` (`collection/query-worker.ts` is its client) over the same file, after `openDatabase` has
  migrated it, and `serveCollection` takes it as its `queries`; WAL lets it read beside the one writer, so
  a query waits for neither a read of the collection nor a checkpoint. It sees what the writer has committed
  when the query starts, which is every change `collection-changed` has announced. `Collection.tree`, `rows`
  and `subtunes` stay synchronous on the writer's connection for `:memory:` databases, the specs and
  `serveCollection`'s default; a database file in the process goes through the worker. The worker takes the
  writer's `cache_size` and `mmap_size` from `useLargeCache` (`store.ts`).
- **One request, one state.** A query is several statements, a search many, and the writer commits every few
  milliseconds during a read or a fill: counts would disagree with rows, and a reused `rowid` could name another
  tune between two steps. The worker answers each `tree` and `rows` request inside one `BEGIN` … `COMMIT`, ended
  in a `finally`. In-thread needs none: it is synchronous on the writer's connection. Step a statement's rows with
  `for…of`, which closes it when a step throws; an iterator stepped by hand and left open goes on reading the old
  state after `COMMIT`, with no error.
- **In the query worker a search's result is kept until a change is announced,** not until the next commit: a read
  commits many times a second, and each question would work a broad search out again, hundreds of ms of it.
  `createQueryWorker`'s `announce()` raises a counter in shared memory, and `process.ts` calls it from
  `onCollectionChanged`, subscribed before any link is served, so it is raised before a page hears of the change.
  Matches and totals are then as old as the last announcement (one every 2 s at most), and a count worked out later
  is kept too. **Every write that changes which tunes match must end in `dataChanged()` (`collection.ts`),** or the
  old result lasts until the text changes. `tunes.rowid`, `places.id` and `index_nodes.id` are all given out again,
  so what a kept result reads later is checked: a `rowid` counts only while it has the hash it had, a row under
  Sources only while its place holds the tune, and a node's listing is kept by its ref as well as its id. Rows are
  joined by hash, so a removed tune is never listed. A node's count is kept by id alone: a node that took a gone
  one's id can show its count in the tree until the announcement.
- **SQLite cannot be interrupted, so a search is cut into steps.** The searcher asks `abandoned` between
  statements, between a statement's rows and every `ITEMS_PER_ASK` items of a long loop of its own, and throws
  `SearchAbandoned`, keeping nothing half-made; `queries.ts` does the same as `tree` lists a node's children and
  between the rows of a search's page. No step is bounded: on all of HVSC (61,722 tunes) the longest measured was
  18 ms (opening Composers with `c`), and 37 ms on a busy machine. Ask as often in new work (`bench-library.mjs`
  reports the longest step). The client numbers the searches in a `SharedArrayBuffer`, raised before it posts a
  request with a different text, and the worker fails a `tree` or `rows` request with an old number. `subtunes` is
  never abandoned, nor is anything in-thread.
- **A tune with two places is a row for each under Sources, and the sort index has one entry for it.** A page is read
  by tune and its place looked up after, which is right only if no tune has two places in the node. `sk_folder_id`
  is the folder of the first place, so it answers for a node only while no two places share a hash anywhere
  (`placesAreTunes`); after that a page is read by probing the node, and a page near an end (or of a node with a
  duplicate in it) joins the places in and sorts what it passes. HVSC has no duplicates; a collection with some is
  slower under Sources, not wrong.
- **A root that is gone is not a root that is empty.** A walk that ends with the root unreachable
  sweeps nothing (`catchUp` returns `unavailable`), and the source goes `offline` with its places and
  tunes kept. Reading the half walk as "everything was deleted" would wipe the collection.
- **A listing told to stop is only part of the tree.** `catchUp` sweeps nothing after one, and keeps
  the first `true` it got from `stopped`: an offline source can come back while its walk still runs.
- **Windows does not tell a watcher its root moved.** A renamed root keeps its watcher on the moved
  folder, which goes on reporting events whose files then stat as missing. The folder source
  compares the root's identity on an interval and before it reports any batch; keep both.
- **A watcher event for a deleted root arrives as an absolute path, repeatedly.** The source treats
  that as a cue to check the root, not as a file path.
- **The walk never follows a symlink, and `read` refuses one that leaves the root.** Confinement is
  `realpath` on both the root and the target, not a string prefix test.
- **A tune is its file's MD5.** The reader hashes the bytes it parses and must agree with
  `libs/tunes`'s `md5Hex`; a different hash re-keys every tune and orphans what hangs off them.
- **A place that could not be read is not one of its tune's places.** It is `failed`, counts as read,
  is not a tune in `SourceInfo.tunes`, and goes back to `pending` at the next catch-up. One read
  before keeps its old hash, and so its tune; the hooks run so that its file name is no longer
  searched.
- **Removing a source answers once it is hidden, and deletes in the background.** `removeSource`
  marks the row `removing`, drops the runtime and replies (a core request times out after 5 s). A row
  at a time costs about 4 ms for each place that goes (minutes for an HVSC-sized source); at once
  costs about 0.2 ms for each that stays (seconds). `worthRemovingAtOnce` picks: more than 50 places
  and more than a 25th of what other sources hold go at once, on the removal worker; the rest go a few
  rows at a time with `collection-changed` as they go. The `sources` row and `hvsc_roots` go last
  either way. If the worker fails, the removal is logged and finished by rows: it is always finished.
  One cut short by a shutdown committed nothing, and a start that finds a `removing` row finishes it
  in `resume()` instead of reading the source again. Without a `removeAtOnce` option (specs,
  `:memory:`) the transaction runs on the collection's own connection.
- **Ending a thread takes effect between SQLite statements, and so does freeing the database.** In
  `remove-at-once.ts` each index's SQL and each table's copy is a statement of its own; do not join
  them. One statement can still hold the database 1 to 2 s after the thread is told to end, which is why
  `apps/desktop` gives storage longer to stop than playback.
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
  by hash and STIL by HVSC path. A composer's own song is not a cover: a credit whose artist is the
  subtune's composer (STIL's author, else the header's, without a handle in brackets) keeps the song
  and a blank artist, which the Covers nodes, the artist key and the rows all pass over. A re-join of
  every tune is owed while `hvsc_documents` has its `join` row, so a quit cannot lose one; a change to
  what the join writes adds that row in a migration. `stil_title` and `stil_artist` are the subtune's first cover; the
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
- **Added an index or a trigger on a table in `remove-at-once.ts`'s `TUNE_TABLES`?** It drops and
  recreates their indexes from `sqlite_master` on the removal worker's connection, which registers no
  SQL function: an index using one (`sort_text`) fails there, and the removal falls back to minutes of
  rows. A delete trigger on one of those tables stops SQLite emptying it without visiting its rows.
- **Changed `Source`?** `folder-source.ts` is its only implementation today and a later source will
  follow it; `collection.ts` calls every member. Change them together and run the collection specs.
- **Changed the process's environment inputs or its `connect` (`peer`, port) and `shutdown` messages?** `apps/desktop`
  forks this process and speaks those messages, and holds the shutdown order described above; a
  mismatch leaves the app with no storage. Update `apps/desktop/src/processes.ts` and `main.ts` in
  the same change. Detail: [`apps/desktop/AGENTS.md`](../desktop/AGENTS.md).
- **Changed a key expression in `index/queries.ts`, or a `tunes_by_*` index?** The two are one thing: the
  index is only used when its expressions are the query's. Change them together, in a new migration that
  drops and recreates the indexes, and run the bench. The searcher reads every tune's `sid_hash` and
  `sk_members` off `tunes_by_title` without touching a row.
- **Changed what a search row is made of (`search-index.ts`, or core's `searchReadings` or
  `searchKey`)?** Rows already stored keep their old words until their tune is touched: add a migration
  that empties `search` and `search_tunes`, which the fill at the next start writes again.
- **Changed what `sortKeysOf` stores?** The indexes stand, but rows already stored keep their old key until
  something touches them: add a migration that updates the rows it affects.
- **Changed a bucket id, or added a bucket or a grouping, in `index/groupings.ts`?** `BUCKET_ORDER` is both the
  order of a grouping's children and (with the roots) the list of `MEMBER_NODES`, whose position is a bit of
  `sk_members`. Adding or reordering one moves the bits of the rest: a migration that sets `sk_members` again, and
  no more than 52 of them.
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
node apps/storage/scripts/bench-collection.mjs <C64Music>   # after build; reads the folder (minutes), prints a JSON report, exits 1 over 50 ms
node apps/storage/scripts/bench-library.mjs <live-sid.db> [--only removal|fill|search]   # after build; times a copy of the library, prints JSON
```

## Further reading

- [`AGENTS.md`](../../AGENTS.md) — the root map.
- [`apps/core/AGENTS.md`](../core/AGENTS.md) — the message contract and records this process serves.

# storage (Live SID)

The Node process that keeps settings, devices, layout and window state in a `node:sqlite` database
and answers the app core's `load` and `save` messages over any `Link` it is handed. It owns the
file and its schema; it owns no opinion about what a valid record is.

## How it works

- `src/store.ts` — `openStore`: the database, the ordered migrations and the corrupt-file recovery.
- `src/handler.ts` — `serveStorage(store, link)`: the message protocol, one call per link.
- `src/seed.ts` — opens the store for the process and applies the development seed.
- `src/process.ts` — the Electron utility-process entry (`./process` export). Reads `LIVE_SID_DB`,
  `LIVE_SID_MODE` and `LIVE_SID_SEED`, serves a link on each `connect` message with a port, and
  closes the store on `shutdown`.

## Conventions

- Specs use real files in a temp directory, or `:memory:`. Do not mock `node:sqlite`.
- Records are stored as the JSON core sent. Storage never validates, defaults or migrates record
  contents: `loaded` carries the raw parse and core's `normalizeSnapshot` decides what it means.
- Schema changes are a new entry at the end of `MIGRATIONS`, never an edit to an existing one.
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

## When a change here ripples

- **Changed what `load` returns or `save` accepts, or a table or column?** `apps/core` reads the
  raw snapshot through `normalizeSnapshot` and writes `StoredPatch`; a shape storage no longer
  round-trips loads as defaults in core with no compile error. Add a migration, keep old rows
  readable, and run core's tests and storage's. Detail: [`apps/core/AGENTS.md`](../core/AGENTS.md).
- **Changed the process's environment inputs or its `connect`/`shutdown` messages?** `apps/desktop`
  forks this process and speaks those messages, and holds the shutdown order described above; a
  mismatch leaves the app with no storage. Update `apps/desktop/src/processes.ts` and `main.ts` in
  the same change. Detail: [`apps/desktop/AGENTS.md`](../desktop/AGENTS.md).

## Commands

```
pnpm --filter @live-sid/storage build
pnpm --filter @live-sid/storage test
pnpm --filter @live-sid/storage typecheck
```

## Further reading

- [`AGENTS.md`](../../AGENTS.md) — the root map.
- [`apps/core/AGENTS.md`](../core/AGENTS.md) — the message contract and records this process serves.

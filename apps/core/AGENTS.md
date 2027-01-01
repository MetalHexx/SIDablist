# core (Live SID)

The framework-free core of Live SID: the model, the key map, the layout and device rules, the
device-type interface and the message contract the UI shares with the playback and storage
processes. It knows no DOM, no Electron and no make of hardware.

## How it works

The public surface is `src/index.ts`. `./testing` is a separate subpath (see `package.json`'s
`exports`), so production code never pulls in a test double.

- `model/` — the stored records and their defaults, and `normalizeSnapshot`, the one reader of
  whatever storage held.
- `collection/` — the collection's records (sources, tree nodes, file rows, selection, Library
  settings), the grouping and column lists, `nodeKey`/`sameNode`, which are how a node is compared,
  and `search`, which folds text and reads the search box into terms. Storage and the page share it,
  so what is indexed and what is queried fold alike. `ALL_NODE` is the whole collection: a node but
  not a grouping, so `GroupingId`, `GROUPINGS` and the Library settings do not hold it.
- `layout/`, `keys/`, `devices/` — pure rules over those records. No timers, no I/O.
- `messages/` — the message unions both processes speak, `Link`, the adapters from a real port and
  `readPlaybackInbound`, the door playback checks a message with.
- `player/` — `PlayerState`, and the rules over it: `playerStateOf` (the Developer player, read from
  its deck in the engine's state), `playerDevice` (which device plays), `playability`
  (the reasons a device cannot play a tune), `playRefusal` (an unreadable file, else `playability`) and
  `NO_PLAYER_DEVICE`.
- `core/` — `createAppCore`, the model and its choices behind `getSnapshot`/`subscribe`.
- `engine/` — the performance engine's contract: its plain-data commands and reports, the rules over
  them, `readEngineCommand` (the door's check of a command), `createEngineClient`, the app core's end
  of the link, and `connectEngineClient`, which puts one on a `Link`.

## Conventions

- Every message and every stored record is plain data: no class instances, `Map`, `Set`, functions,
  or `undefined` carrying meaning. They cross structured clone between the renderer and two Node
  processes. `testing/`'s `createLinkPair` clones on send, so a slip throws in a spec.
- Core reads no global timer and no browser global. Time comes in as `CoreTimers`; the environment
  comes in as a `Link`. `eslint.config.mjs` restricts `window`, `document`, `navigator` and the
  storage globals here.
- `createLinkPair` is the way specs fake a process. Do not stub a `Link` by hand: a hand-made one
  skips the clone and the microtask hop, which is where the seam bugs are.
- A device type's id and label reach core from playback as `DeviceTypeInfo`. Core names no make.
- Reach a library only through its package exports (`eslint.config.mjs` refuses `src/`, `dist/`
  and paths into `libs/`).
- Relative imports carry `.js` extensions; specs sit beside the module as `*.spec.ts`.

## Hazards

- **The snapshot is replaced, never mutated.** A UI reads it by identity. Mutating a record in place
  re-renders nothing.
- **Activity, timing, progress and the player's position never touch the snapshot.** They arrive too
  often to re-render the app; a change that routes them through `commit` makes the UI redraw on every
  frame.
- **The engine's state changes many times a second while a mix runs.** Only `player` and
  `busyDevices` come from it into the snapshot, compared by value: commit nothing when neither moved.
- **`playRefusal` is the one rule for whether a tune may play.** The row dimming, the player card and
  `AppCore.play()` all read it: an unreadable file is refused with or without a device, and
  everything else by `playability`, which judges chip count and FM only. With no device `playability`
  refuses nothing, and the player alone says `NO_PLAYER_DEVICE`; `play()` also refuses with no
  device, so playback is never asked to.
- **Only the first `attachStorage` loads.** Core's in-memory model is the authority, so a re-forked
  storage process gets no reload. Making a later attach reload loses whatever was still unsaved.
- **Saves are tracked to their answer.** `flush()` waits on them, and the shell calls it before the
  app quits and on `pagehide`. A save that is sent without an id in `outstanding` is a save `flush()`
  will not wait for.
- **Ctrl+Alt is AltGr on many Windows layouts.** `resolveKey` matches the modifier set exactly and
  matches letters on `code`, deliberately. Do not loosen either to make one layout work.
- **Panel limits have one home.** `PANEL_LIMITS` in `model/defaults.ts`. The UI reads them from
  here rather than restating drag limits.

- **Engine reports are in the present tense, and `createEngineClient` keeps identity.** What did not
  change is the same object, so a consumer may compare by reference. Mutating one, or rebuilding it
  on the way through, breaks that.

## When a change here ripples

- **Changed a type in `engine/types.ts`, or `Device`?** The door check drops a field it does not
  name, so the field is lost on the way with no compile error, and `apps/playback`'s engine and the
  session read the same shapes. Update `engine/read-command.ts` or `messages/read-inbound.ts`, then run
  `pnpm --filter @live-sid/core test` and `pnpm --filter @live-sid/playback test`.

- **Changed a storage message (`StorageInbound`, `StorageOutbound`, `StoredPatch`) or a stored
  record (`Settings`, `Device`, `Layout`, `WindowState`, `StoredSnapshot`)?** `apps/storage`'s
  handler reads and writes those shapes, and what it already wrote to disk is read back through
  `normalizeSnapshot`, so a renamed field loads as its default with no compile error. Update the
  handler, keep `normalizeSnapshot` tolerant of the old shape, and run core's tests and storage's.
  `apps/desktop` reads the first snapshot through `normalizeSnapshot` and saves `window` through
  `StoredPatch`, so update its `storage-client.ts` and `window.ts` too. Detail:
  [`apps/storage/AGENTS.md`](../storage/AGENTS.md).

- **Changed a collection message (`add-folder`, `remove-source`, `tree`, `rows`, `subtunes` and their
  results, `sources`, `collection-changed`) or a `collection/` record?** `apps/storage` has to serve
  the requests and send the broadcasts: its handler ignores a kind it does not know, so an
  unhandled one compiles and then simply times out after 5 s in the app core. A request's reply
  carries its `id`; the two broadcasts carry none, and `onStorageMessage` checks the kind before it
  checks `id`. Keep every record structured-cloneable. Detail: [`apps/storage/AGENTS.md`](../storage/AGENTS.md).

- **Changed a playback message (`PlaybackInbound`, `PlaybackOutbound`, `DeviceStateEntry`,
  `TimingSnapshot`) or `DeviceType`?** `apps/playback`'s host speaks those shapes to every linked
  UI and builds its device types from `DeviceType`, so a renamed field compiles in the host and
  then plays wrong or goes unseen by the UI. A new inbound kind or field also has to pass
  `messages/read-inbound.ts`. Update the host and run
  `pnpm --filter @live-sid/playback test`. Detail: [`apps/playback/AGENTS.md`](../playback/AGENTS.md).

- **Changed `ShellBridge`?** `apps/desktop/src/preload.cts` implements it and the UI calls it through
  `window.liveSid`; a renamed member compiles in the preload and breaks the page, or the reverse
  when the UI is written against a stale type. Update the preload and rebuild core before
  `apps/desktop`. Detail: [`apps/desktop/AGENTS.md`](../desktop/AGENTS.md).

- **Changed `AppSnapshot` or `AppCore`?** `apps/ui` renders the snapshot by identity and calls every
  method; a renamed field or method compiles here and breaks the renderer, or the reverse when the UI
  is written against a stale type. Rebuild core, then run `pnpm --filter @live-sid/ui typecheck` and
  `test`. Detail: [`apps/ui/AGENTS.md`](../ui/AGENTS.md).

## Commands

```
pnpm --filter @live-sid/core build
pnpm --filter @live-sid/core test
pnpm --filter @live-sid/core typecheck
```

## Further reading

- [`AGENTS.md`](../../AGENTS.md) — the root map, and the invariant that keeps the app beside the
  libraries.

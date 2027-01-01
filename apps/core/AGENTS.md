# core (Live SID)

The framework-free core of Live SID: the model, the key map, the layout and device rules, the
device-type interface, the set being performed and the message contract the UI shares with the
playback and storage processes. It knows no DOM, no Electron and no make of hardware.

## How it works

The public surface is `src/index.ts`, with subpaths beside it (see `package.json`'s `exports`).
`./testing` is separate so production code never pulls in a test double. `./set` and `./session`
hold the set and the session: the root re-exports nothing of either, though `AppCore.session` carries
the session's type.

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
- `core/` — `createAppCore`, the model and its choices behind `getSnapshot`/`subscribe`. It makes
  the one session, fetches its tunes from storage and passes on what it asks of the page.
- `set/` — the set as plain data, and the pure rules over it: edits, selection, history, launching
  and what a change means to the sound.
- `session/` — `createSession`, the set being performed, behind its own `getSnapshot`/`subscribe`;
  `faces.ts` and `menus.ts` work out how things stand from its snapshot.
- `controls/` — what every control on screen is called, and reading a name back.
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

- **What plays never reaches the arrangement.** What plays and waits is only ever read from the
  session's `engine`; the one thing the set takes from playback is the BPM. Writing a report into the
  arrangement would make an undo step of it and send it back to the engine.
- **One edit is one `arrange`, taken from the difference between two arrangements** (`soundChange`).
  Telling the engine what a gesture meant, beside that, lets an edit, its undo and its redo part.
- **The engine answers late.** Never decide what an edit means to the sound from what playback last
  said is playing.
- **`placedClips` and `isSelected` are kept by identity,** of the arrangement and of the selection.
  One mutated in place goes on answering what it held before.
- **Columns count in `openTracks`.** A folded track is no column: a range, a drop or a paste counted
  in `allTracks` lands beside where it was aimed.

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

- **Changed the set document (`set/types.ts`)?** It is versioned plain data, made to be saved and
  shared, and the session, controls and faces read it, so a set made before the change is read as the
  new shape with no compile error. Raise `SET_VERSION` when an old one would read differently, and run
  `pnpm --filter @live-sid/core test`.

- **Changed `COLOR_COUNT`, `COLOR_HUES` or `FACTORY_COLORS` (`set/defaults.ts`)?** They are places
  among the design system's swatches, which core does not import: a count the kit does not paint
  leaves a clip with no color. Match `apps/design-system`'s `tokens/swatches.ts` and run
  `pnpm --filter @live-sid/ui test`. Detail:
  [`apps/design-system/AGENTS.md`](../design-system/AGENTS.md).

- **Changed `SessionSnapshot` or `Session`?** The page draws from the one and acts through the other,
  by identity, through `AppCore.session`; a renamed member compiles here and breaks the renderer.
  Rebuild core, then run `pnpm --filter @live-sid/ui typecheck` and `test`. Detail:
  [`apps/ui/AGENTS.md`](../ui/AGENTS.md).

- **Changed a control name (`controls/`)?** A name is what a control is held by, by the page and by a
  MIDI mapping, and `session.use` ignores one it cannot read: a renamed control does nothing, with no
  error. Keep old names readable, and run core's tests and `apps/ui`'s.

- **Changed a collection message (`add-folder`, `remove-source`, `tree`, `rows`, `subtunes`,
  `tune-bytes` and their results, `sources`, `collection-changed`) or a `collection/` record?** `apps/storage` has to serve
  the requests and send the broadcasts: its handler ignores a kind it does not know, so an
  unhandled one compiles and then simply times out after 5 s in the app core. A request's reply
  carries its `id`, and reaches its request only if `onStorageMessage` lists its kind; the two
  broadcasts carry none, and it checks their kind before it checks `id`. `tune-bytes-result` with
  `null` bytes is an answer, not a failure: no place holds the file. Keep every record structured-cloneable. Detail: [`apps/storage/AGENTS.md`](../storage/AGENTS.md).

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

- **Changed what the app core sends playback?** `apps/playback`'s `host.engine.spec.ts` drives the
  host through a real app core, and what it hears includes the set's decks. Rebuild core and run
  `pnpm --filter @live-sid/playback test`.

## Commands

```
pnpm --filter @live-sid/core build
pnpm --filter @live-sid/core test
pnpm --filter @live-sid/core typecheck
```

## Further reading

- [`AGENTS.md`](../../AGENTS.md) — the root map, and the invariant that keeps the app beside the
  libraries.

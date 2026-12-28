# node-midi

The native MIDI transport under Node: lists the machine's outputs without opening them, opens one
only when asked, and releases each scheduled packet at its moment from a release thread of its own,
because plain Windows MIDI sends at once and has no scheduler. It is `libs/asid`'s `MidiOutputPort`
for a host that is not a browser; it knows no sink and no application.

## How it works

The public surface is `src/index.ts`.

- `midi-system.ts` — `createMidiSystem` (native) and `createFakeMidiSystem` (no hardware): listing,
  watching and opening, over one `OutputSource` each. A listing that throws reads as no outputs.
- `node-midi-port.ts` — the `MidiOutputPort` on the caller's thread. `send` copies into shared memory
  and wakes the release thread; nothing else happens on the caller's thread.
- `release/` — `lanes.ts` (the shared-memory layout and the producer and consumer ring operations),
  `release-loop.ts` (the loop's logic and its adaptive spin window, over an injected clock, wait and
  send), `release.worker.ts` (the thread entry: backend, clock and loop) and `protocol.ts`
  (`workerData` and the thread's messages).
- `backends/` — `native.ts` (the only file that loads `@julusian/midi`), `fake.ts` (discards bytes)
  and `backend.ts` (the output a thread owns).
- `scripts/probe.mjs` — the manual precision probe, run from `dist`.

## Conventions

- **The binding is loaded lazily and only in `backends/native.ts`.** Never import `@julusian/midi`
  statically: it would load native code wherever this package is imported, including on a machine
  with no MIDI and under the fake backend. `eslint.config.mjs` does not enforce it.
- **A host adapter.** It reads `performance` and builds a `Worker` by design, so it is held to the
  four browser-global bans only, not the `performance`, `console` and `new Worker(...)` ban the other
  libraries carry. `loadNativeBinding`, `listOutputs` and `watchOutputs` never throw to the caller.
- **Specs that start a real release thread** import from `src/` as usual and pass
  `workerUrl: new URL('../dist/release/release.worker.js', import.meta.url)`, resolved from the
  spec's own folder. Never import `dist/` from a spec: `tsconfig.lib.json` includes the specs, so it
  fails the build on a clean checkout. The `test` script builds first for that reason.
- The loop's semantics are tested on a fake clock (`release/release-loop.spec.ts`). The thread's
  clock conversion and its spin are pinned on real time by `midi-system.integration.spec.ts`.

## Hazards

- **The release thread is a separate compiled file**, `release/release.worker.js`, resolved with
  `new URL('./release/release.worker.js', import.meta.url)` from the module that spawns it. A bundler
  must emit it as its own entry beside that module; inlined into a bundle, the URL points nowhere
  and every open rejects. The desktop bundle does so: `apps/desktop/scripts/bundle.mjs` emits it at
  `release/release.worker.js` beside the bundled playback.
- **`@julusian/midi` is shipped by `apps/desktop`, at this package's range.** The installer carries
  the binding as a desktop production dependency, and that range (`~3.9.0`) must equal the one in
  this `package.json`. The binding stays external to the bundle and loads from `app.asar.unpacked`,
  which is why `backends/native.ts` resolves it with `createRequire(import.meta.url)`: from the
  bundle's folder that reaches the app's `node_modules`.
- **A worker thread inherits its host's `execArgv`.** A host started with `--input-type` (as under
  `node -e` with that flag) has its release thread refused.
- **Bytes are copied at `send`.** The sink reuses the buffer behind them, so nothing here keeps a
  reference; a packet longer than a slot (256 bytes) throws `RangeError`.
- **Wire order is send order.** A scheduled timestamp earlier than its predecessor's waits behind it,
  and an immediate packet goes before any scheduled one still waiting. The sink's start, stop and
  gate-off rely on both with a cancelling port.
- **Clock conversion is invisible to the thread's own readings.** The thread decides and records on
  its converted clock (`release.worker.ts`), so a constant error shifts every release early or late
  while `releasedAtMs - timestampMs` still looks healthy. Only a comparison with the caller's
  `time.now()` shows it, which is what the integration spec does as readings are drained.
- **The spin window's constants were measured, not derived.** The 3 ms start and the 1.5 to 17 ms
  clamp come from how `Atomics.wait` wakes on Windows (about 1.5 ms at p50 and 3 ms at p99 on a fine
  timer, up to a tick of 15.6 ms on the default one). Re-measure with `scripts/probe.mjs` on the
  machine, not with a spec: CI timing says nothing about it.
- **Windows output exclusivity.** An output another program holds makes `openPortByName` throw: that
  is `MidiOutputInUseError`. A name that has left the list is `MidiOutputMissingError`, including one
  that vanishes between listing and opening (`@julusian/midi`'s `openPortByName` returns silently
  then, so `backends/native.ts` checks `isPortOpen`). CoreMIDI and ALSA never refuse.
- **The send and release paths allocate nothing.** No `postMessage`, no new typed array, no closure per
  call, and the release thread reuses one `Buffer` with a view per length.
  `node-midi-port.allocation.spec.ts` measures `send`, `cancelPending` and `drainReleases`.

## When a change here ripples

- **Changed what a release means (a scheduled packet's moment, the immediate lane's priority,
  `cancelPending`'s reach) or `drainReleases`?** Playback's timing meter and device manager
  (`apps/playback`) read those releases and the sink's schedule-ahead rests on them, so a shifted
  meaning plays wrong with no compile error. Run this package's specs and the probe, then
  `pnpm --filter @live-sid/playback test`. Detail: [`apps/playback/AGENTS.md`](../../apps/playback/AGENTS.md).
- **Changed the backends (`WorkerBackend` in `release/protocol.ts`, `loadNativeBinding`) or how a failed output is
  handled (`onFailure`, `listingFailed`)?** The packaged desktop build (`apps/desktop`) ships the
  native module and picks the backend, and a host treats a failed output as missing: a changed
  backend or failure path leaves an installed app with no output or a crash on a machine without
  MIDI. Its packaged smoke (`pnpm --filter @live-sid/desktop package`, then the unpacked app's
  `--smoke`) proves the binding loads and a release thread starts: run it.
- **Changed the `@julusian/midi` range in `package.json`?** `apps/desktop` declares the same range as
  its one production dependency, so the installer ships the binding this package was written
  against. Update both.
- **Moved or renamed `release/release.worker.ts` or `release/release-loop.ts`?** The default
  `workerUrl` in `midi-system.ts`, the two specs that start a thread, `scripts/probe.mjs` and
  `apps/desktop/scripts/bundle.mjs` all name the compiled paths, and none is a compile error.
  Rebuild, run this package's specs and the probe, then the desktop package and its smoke.
- **Changed `MidiOutputPort` (`libs/asid`) or `TimeSource` / `EngineLog` (`libs/core`)?** This port
  implements the first and takes the others in its options; the edges are declared on their side.
  Detail: [`libs/asid/AGENTS.md`](../asid/AGENTS.md), [`libs/core/AGENTS.md`](../core/AGENTS.md).

## Commands

```
pnpm --filter @sidablist/node-midi build
pnpm --filter @sidablist/node-midi test
pnpm --filter @sidablist/node-midi typecheck
node libs/node-midi/scripts/probe.mjs [--output <name>] [--seconds 10]
```

## Further reading

- [`AGENTS.md`](../../AGENTS.md) — the root map and the invariants no single library owns, among them
  the browser-global rule this package is a deliberate exception to.
- [`libs/asid/AGENTS.md`](../asid/AGENTS.md) — the sink that schedules against the port this
  implements.
- [`libs/core/AGENTS.md`](../core/AGENTS.md) — `TimeSource` and `EngineLog`.

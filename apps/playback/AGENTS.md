# playback (Live SID)

The Node process that owns Live SID's MIDI devices and everything that sounds on them. It reports
each switched-on device as `available`, `missing` or `in-use`, serves the performance engine's
commands and reports over the page's link, plays the built-in test tune on a device the engine lends,
and measures the timing of every device. The engine reads tunes and scan records over the link to
storage and opens, replays and scans on worker threads. The test tune is a tiny PSID of our own, with
no third-party music or code, that a small 6502 driver plays as a register script, one step at a time
and looping: voice 1, voice 2, voice 3, then the filter. It sounds right on a 6581 and on an 8580.

> The hardware proof that decides the late-frame line and the timing figures is
> [`docs/live-sid-proof.md`](../../docs/live-sid-proof.md). Follow it when a change moves timing or
> the release path, not for a routine edit.

## How it works

- `src/process.ts` — the utility-process entry, exported as `./process`. Reads `process.parentPort`:
  `connect` (a port, and `peer`: `ui` is served as a host link; `storage` is kept in `storage-link.ts`,
  the latest only, the previous one closed, and handed to the host as its tune-store link), `smoke`
  (replies `{ binding, worker, analysis, outputs }`) and `shutdown` (disposes the host, exits 0). Logs go
  to stdout prefixed `[playback] `. It raises its own priority to high first (never realtime), so the
  frames' release wins the processor over storage and the renderer while a collection is read. On Linux
  and macOS raising it normally fails without privileges (it logs a warning and runs on), so the
  zero-late-frames measurements hold only where the priority is raised.
- `src/host.ts` — `createPlaybackHost`: serves any number of links, reads every message through
  `readPlaybackInbound`, sends every outbound message to all links, and greets a new one with
  `device-types`, `outputs`, `test-state` and the engine's state, tunes and progress. It holds the one
  engine and the test runner, and lends the runner its device.
- `src/engine/` — `createPerformanceEngine`: what plays. It drives the DJ library's mix from the
  engine commands and says who has which device (`outputs.ts`).
- `src/reports.ts` — `createReports`: the one report tick, for activity, late frames, timing and the
  engine's state, tunes and progress. It runs only while something plays, waits or has changed.
- `src/devices/device-manager.ts` — the device states. Holds the switched-on devices by output name,
  opens a present output (one `createAsidSink` over each open port), retries an in-use one every 2 s,
  closes a port at once when the device is switched off, dropped, unplugged or failed.
- `src/device-types/` — `DEVICE_TYPES`; `teensyrom/` is the only place that names a make.
- `src/test/test-runner.ts` — one DJ deck, `test`, on a lent device's sink: start, stop and the step.
- `src/tunes/tune-store-client.ts` — `TuneStore` over the link to storage: requests with a 10 s
  timeout, rejected when the link is replaced; `putBytes` is refused.
- `src/analysis.worker.ts` and `src/analysis/protocol.ts` — the `worker_threads` worker and its
  messages. The worker file is at the `src/` root, beside `process.ts`, so `dist/` and the bundle
  resolve it alike. It passes each message to `handleWork`.
- `src/work/` — the jobs the worker does (`handleWork`: ping, index, open, replay) and
  `createWorkPool`, which runs them off the thread that plays: one thread that opens tunes and a
  limited few that scan and replay. What something waits for (`now`) goes before what is only to have
  ready (`ahead`).
- `src/engine/tune-shelf.ts` — `createTuneShelf`: the tunes asked for, on their way to ready (bytes,
  scan record, opened), with their facts. A fetched tune goes first; bytes the interface gave win over
  storage's and need no storage. Specs run it over `src/testing/inline-work.ts`, the pool with no
  thread.
- `src/__fixtures__/sids.ts` — real HVSC tunes (one SID, many SIDs, FM) for the specs.
- `src/timing/` — `timing-meter.ts` (one port's jitter, worst gap, late frames and drift),
  `device-meters.ts` (a meter for every device, and where each launch landed) and `ahead.ts`.
- `src/runtime/` — `createNodeTime`, `createNodeWake` (a self-correcting `setTimeout` loop), `stall`
  (a busy spin) and the interval-timer type.
- `src/testing/doubles.ts` — spec-only: fake time, a manual wake and timers, an in-memory
  `MidiSystem` whose ports only record and honour `cancelPending` (a packet not yet released is
  withdrawn, as the real port does). node-midi's own fake backend runs a real release thread on
  real time and belongs to the two realtime specs.
- `src/test-tune/` — `driver.ts` (the driver's bytes at `$1000`, with a commented listing),
  `script.ts` (the register script and its encoder to two-byte entries: `(register, value)`,
  `($FE, n)` wait, `($FF, 0)` restart) and `test-tune.ts` (`buildTestTune`, the step frames and
  `testStepAt`).

## Conventions

- The engine knows decks, devices, tunes and clips, never a grid, a track, a row or a set. Lint
  bans `@live-sid/core/set` and `@live-sid/core/session` here; what the engine needs to know goes
  into its contract in `apps/core`.
- The tune is PAL, 50 Hz, one song, play once per frame; playback corrects pitch for an NTSC
  device's clock through the deck's `targetClockHz`.
- What sounds right on both chips: plain waveforms (no combined waveforms), full sustain, moderate
  resonance, no volume-register sample tricks.
- Every device, typed or not, plays through the same ASID-over-MIDI path.
- Specs run the tune through core's real `createC64Machine` and the host through the real decks,
  the real ASID sink and real worker threads; do not fake either. Only the MIDI system, the time,
  the wake and the timers are doubles, except in `host.realtime.spec.ts` and
  `engine/engine.realtime.spec.ts`, which use none: the real release threads over node-midi's fake
  outputs, the real clock, wakes and timers. Only they see the port's clock conversion and the
  decks' start-up through the host, the second with eight decks at once, so they run on real time
  with bounds that leave room for a busy machine.
- The analysis worker is a compiled file: specs that start it point at the built
  `dist/analysis.worker.js`, and the `test` script builds first, as node-midi's does. Vitest cannot
  start a `.ts` file as a `worker_threads` worker.
- Relative imports carry `.js` extensions; specs sit beside the module as `*.spec.ts`.

## Hazards

- **One timeline.** The sink's `TimeSource`, the decks' `time`, the port's `options.time` and the
  meters are all the one `createNodeTime()` instance. Lateness compares a sink timestamp with a
  release time the port converted onto that timeline; a second clock makes every frame look late or
  early with no error.
- **The deck renders ahead into the sink, and the port holds packets until they are due.** Never
  hold frames in playback.
- **Decided against heard.** The mix decides ahead of the sound. A command acts on what the mix
  `stands` at; what is reported is its last picture. Reading one for the other takes a start that is
  still coming for one that has happened, or the reverse.
- **A port's releases have one reader.** `drainReleases` takes them away, so only `device-meters.ts`
  calls it: a second caller loses figures with no error.
- **A device has one user at a time**: the deck that owns it, or the one borrower the engine has (the
  player or the device test). Anything else that plays on a device borrows it with `engine.lend`, and
  is silent by the time its `giveUp` returns.
- **Every message from a link passes `readPlaybackInbound`.** The host acts on nothing it refuses,
  and a message it refuses is dropped whole: one bad device in `devices` loses them all.
- **The worker's file is its own entry.** `process.ts` resolves it with
  `new URL('./analysis.worker.js', import.meta.url)`, and `apps/desktop/scripts/bundle.mjs` emits it
  as `analysis.worker`. Inlined into a bundle the URL points nowhere, and only the packaged smoke's
  `analysis` flag notices.
- **The number of scan threads is a measured limit** (`heavyThreads`). Every thread has the process's
  raised priority, so more of them makes the decks' frames late. Raise it only after measuring late
  frames with eight decks playing.
- **A pool's request ids are its own.** Two decks number their replays alike, so a deck's id never
  reaches a worker.
- **The engine has a wake of its own** (`engineWake`). `Wake.start` replaces the previous
  subscriber and a disposed `Dj` stops its wake, so two desks on one wake steal each other's ticks.
- **Streaming is SID 1 only.** The engine reports extra chips and does not emulate them, so a multi-SID
  tune on a device with enough chips plays its first chip. `playability` stays the device rule
  (`apps/core`): chip count and FM only.
- **A scan record reaches storage through `put-index`**, which updates groupings and broadcasts; an
  engine that stored nothing would scan again after every restart.
- **Lookahead, schedule-ahead and the late line are tuned together** (`LOOKAHEAD_MS`,
  `SCHEDULE_AHEAD_MS`, `LATE_AFTER_MS`). `LATE_AFTER_MS` is a measurement line, not an
  ear-validated constant: the proof's listening decides it.
- **The meter's figures differ from core's, on purpose.** Jitter and worst gap are core's
  `ClockStats` arithmetic over the gaps between releases. Late frames and drift are measured at the
  port's release: a late frame is a release later than `LATE_AFTER_MS` past its own timestamp, and
  drift is the latest release's lateness above the lowest seen. Core counts late callbacks (gaps
  past a threshold) and drift as measured minus nominal elapsed time. What reaches the chip is the
  release.
- **A deck's start is not measured.** A deck makes its first frame due the moment its clock starts
  and renders it on its next wake, so the first release comes after the frames due before it. The
  meter skips those (a frame due before the stream's first release could not have been on time),
  counting them only in `released`. A silence (`STREAM_BREAK_MS`) starts a new stream. Drift never
  anchors on a first reading: any single startup outlier would otherwise sit in it for the whole run.
- **Inject late frame holds the thread** past `LOOKAHEAD_MS + SCHEDULE_AHEAD_MS`, so frames are
  rendered after their moment and released late. With nothing playing it does nothing.
- **Device types are the only home of a make.** Nothing else in the app names TeensyROM.
- **The driver bytes are hand-assembled and are the source of truth.** The listing explains them.
  Change both together and re-run `test-tune.spec.ts`. The script's address is baked into the
  bytes; adding driver bytes moves it (`SCRIPT_ADDRESS`).
- **A script wait is 1 to 255 frames.** The encoder throws outside that range.
- **A native binding that fails to load is not fatal.** `process.ts` logs it and runs with an empty
  output list, so the smoke and the links still work on a machine with no usable MIDI.

## When a change here ripples

- **Changed the step frames or the order of steps?** `TEST_TUNE_STEP_FRAMES` must stay one range
  per name of `TEST_STEPS` (`apps/core`), in order; the UI's step indicator reads the step through
  `testStepAt`. A drift moves the indicator off the sound with no compile error.
- **Changed what the host sends or reads (`PlaybackInbound`, `PlaybackOutbound`), the engine's
  contract types or `TimingSnapshot`?** The shapes live in `apps/core`, where the door
  (`readPlaybackInbound`, `readEngineCommand`) drops what it does not name, so a new field is lost
  with no compile error. Detail: [`apps/core/AGENTS.md`](../core/AGENTS.md).
- **Changed the tune-store messages (`TuneStoreRequest`, `TuneStoreReply`)?** `apps/storage` serves them
  (`serveTuneStore`), and a request it does not know is answered `failed`, which here is a tune that
  fails with storage's reason. Update both ends. Detail: [`apps/storage/AGENTS.md`](../storage/AGENTS.md).
- **Renamed or moved `analysis.worker.ts`, or changed its message protocol (`analysis/protocol.ts`)?**
  `process.ts`'s URL and `apps/desktop/scripts/bundle.mjs`'s `analysis.worker` entry name the file,
  and the specs read `dist/analysis.worker.js`; the bundle's entry name must stay beside `playback.js`.
  Only the packaged smoke notices a bundle that lost it, so package and run it with `--smoke`. Detail:
  [`apps/desktop/AGENTS.md`](../desktop/AGENTS.md).
- **Changed the `./process` entry, its messages (`connect` with `peer`, `smoke`, `shutdown`) or the env names
  `LIVE_SID_MODE` and `LIVE_SID_FAKE_MIDI`?** `apps/desktop` forks this process and reads the smoke
  reply as `midiLoaded = binding && worker` and `analysis`; a changed reply or name is missed with no
  compile error. Update `apps/desktop/src/processes.ts`, `smoke.ts` and `mode.ts` in the same change.
  Detail: [`apps/desktop/AGENTS.md`](../desktop/AGENTS.md).
- **Changed `LATE_AFTER_MS` (`src/timing/timing-meter.ts`)?** The runbook defines a late frame by
  this line, so a moved line makes a passing proof mean something else, with no compile error. Change
  the constant and the runbook's definition together, run `pnpm --filter @live-sid/playback test` (the
  realtime spec reads the constant), and re-run the timing proof on the TeensyROM. Detail:
  [`docs/live-sid-proof.md`](../../docs/live-sid-proof.md).

## Commands

```
pnpm --filter @live-sid/playback build
pnpm --filter @live-sid/playback test
pnpm --filter @live-sid/playback typecheck
```

## Further reading

- [`AGENTS.md`](../../AGENTS.md) — the root map.
- [`libs/core/AGENTS.md`](../../libs/core/AGENTS.md) — the machine the specs run the tune on.
- [`libs/dj/AGENTS.md`](../../libs/dj/AGENTS.md) — the mix the engine drives and the deck the test runner does.
- [`libs/analysis/AGENTS.md`](../../libs/analysis/AGENTS.md) — the scan and the index the worker runs.
- [`libs/tunes/AGENTS.md`](../../libs/tunes/AGENTS.md) — the resolver and the `TuneStore` the client
  implements.
- [`libs/asid/AGENTS.md`](../../libs/asid/AGENTS.md) — the sink over each device's port.
- [`libs/node-midi/AGENTS.md`](../../libs/node-midi/AGENTS.md) — the ports, the release thread and
  the releases the meters read.
- [`apps/core/AGENTS.md`](../core/AGENTS.md) — `TEST_STEPS`, the engine's contract and the messages.
- [`docs/live-sid-proof.md`](../../docs/live-sid-proof.md) — the timing proof and the packaged check
  that decide the late-frame line.

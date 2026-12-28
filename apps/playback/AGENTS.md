# playback (Live SID)

The Node process that owns Live SID's MIDI devices and plays Test. It reports each switched-on
device as `available`, `missing` or `in-use`, plays the built-in test tune through a DJ deck over
the ASID sink and a native MIDI port, corrected to the device's clock, and reports the step,
activity, timing and late frames. The test tune is a tiny PSID of our own, with no third-party music
or code, that a small 6502 driver plays as a register script, one step at a time and looping: voice
1, voice 2, voice 3, then the filter. It sounds right on a 6581 and on an 8580.

> The hardware proof that decides the late-frame line and the timing figures is
> [`docs/live-sid-proof.md`](../../docs/live-sid-proof.md). Follow it when a change moves timing or
> the release path, not for a routine edit.

## How it works

- `src/process.ts` — the utility-process entry, exported as `./process`. Reads `process.parentPort`:
  `connect` (a port, and `peer`: `ui` is served as a host link; `storage` is kept in `storage-link.ts`,
  the latest only, the previous one closed), `smoke` (replies `{ binding, worker, outputs }`) and `shutdown`
  (disposes the host, exits 0). Logs go to stdout prefixed `[playback] `.
- `src/host.ts` — `createPlaybackHost`: serves any number of links, sends every outbound message to
  all of them, and gives a new link `device-types`, `outputs` and `test-state`.
- `src/devices/device-manager.ts` — the device states. Holds the switched-on devices by output name,
  opens a present output (one `createAsidSink` over each open port), retries an in-use one every 2 s,
  closes a port at once when the device is switched off, dropped, unplugged or failed.
- `src/device-types/` — `DEVICE_TYPES`; `teensyrom/` is the only place that names a make.
- `src/test/test-runner.ts` — one DJ deck, `test`, on the device's sink; start, stop, the step, the
  report tick (activity, late frames, timing) and inject late frame.
- `src/timing/timing-meter.ts` — jitter, worst gap, late frames and drift from the port's releases.
- `src/runtime/` — `createNodeTime`, `createNodeWake` (a self-correcting `setTimeout` loop), `stall`
  (a busy spin) and the interval-timer type.
- `src/testing/doubles.ts` — spec-only: fake time, a manual wake and timers, an in-memory
  `MidiSystem` whose ports only record and honour `cancelPending` (a packet not yet released is
  withdrawn, as the real port does). node-midi's own fake backend runs a real release thread on
  real time and belongs to `src/host.realtime.spec.ts`.
- `src/test-tune/` — `driver.ts` (the driver's bytes at `$1000`, with a commented listing),
  `script.ts` (the register script and its encoder to two-byte entries: `(register, value)`,
  `($FE, n)` wait, `($FF, 0)` restart) and `test-tune.ts` (`buildTestTune`, the step frames and
  `testStepAt`).

## Conventions

- The tune is PAL, 50 Hz, one song, play once per frame; playback corrects pitch for an NTSC
  device's clock through the deck's `targetClockHz`.
- What sounds right on both chips: plain waveforms (no combined waveforms), full sustain, moderate
  resonance, no volume-register sample tricks.
- Every device, typed or not, plays through the same ASID-over-MIDI path.
- Specs run the tune through core's real `createC64Machine` and the host through the real `createDj`
  and the real ASID sink; do not fake either. Only the MIDI system, the time, the wake and the
  timers are doubles, except in `host.realtime.spec.ts`, which uses none: the real release thread
  over node-midi's fake output, the real clock, wake and timers. It is the only spec that sees the
  port's clock conversion and the deck's start-up through the host, so it runs on real time with
  bounds that leave room for a busy machine.
- Relative imports carry `.js` extensions; specs sit beside the module as `*.spec.ts`.

## Hazards

- **One timeline.** The sink's `TimeSource`, the deck's `time`, the port's `options.time` and the
  meter are all the one `createNodeTime()` instance. Lateness compares a sink timestamp with a
  release time the port converted onto that timeline; a second clock makes every frame look late or
  early with no error.
- **The deck renders ahead into the sink, and the port holds packets until they are due.** Never
  hold frames in playback.
- **`createInlineHeavyWork` runs replays on this thread.** That is fine for the test tune; a real
  tune's scan will need workers.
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
  counting them only in `released`. Drift never anchors on a first reading: any single startup
  outlier would otherwise sit in it for the whole run.
- **Inject late frame holds the deck's thread** for `LOOKAHEAD_MS + SCHEDULE_AHEAD_MS + 2` frames of
  the device clock, so at least one frame is rendered after its moment and released late.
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
- **Changed what the host sends or reads (`PlaybackInbound`, `PlaybackOutbound`)?** The shapes live
  in `apps/core`; the UI reads them there. Detail: [`apps/core/AGENTS.md`](../core/AGENTS.md).
- **Changed the `./process` entry, its messages (`connect` with `peer`, `smoke`, `shutdown`) or the env names
  `LIVE_SID_MODE` and `LIVE_SID_FAKE_MIDI`?** `apps/desktop` forks this process and reads the smoke
  reply as `midiLoaded = binding && worker`; a changed reply or name is missed with no compile
  error. Update `apps/desktop/src/processes.ts`, `smoke.ts` and `mode.ts` in the same change.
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
- [`libs/dj/AGENTS.md`](../../libs/dj/AGENTS.md) — the deck the test runner drives.
- [`libs/asid/AGENTS.md`](../../libs/asid/AGENTS.md) — the sink over each device's port.
- [`libs/node-midi/AGENTS.md`](../../libs/node-midi/AGENTS.md) — the ports, the release thread and
  the releases the meter reads.
- [`apps/core/AGENTS.md`](../core/AGENTS.md) — `TEST_STEPS` and the message contract.
- [`docs/live-sid-proof.md`](../../docs/live-sid-proof.md) — the timing proof and the packaged check
  that decide the late-frame line.

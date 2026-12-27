# playback (Live SID)

The Node process that plays tunes for Live SID. This first cut holds the built-in test tune: a
tiny PSID of our own, with no third-party music or code, that a small 6502 driver plays as a
register script, one step at a time and looping: voice 1, voice 2, voice 3, then the filter. It
sounds right on a 6581 and on an 8580.

## How it works

- `src/test-tune/driver.ts` — the driver's bytes at `$1000` (jump table, init, play) with a
  commented listing.
- `src/test-tune/script.ts` — the declarative register script and its encoder to the driver's
  two-byte entries (`(register, value)`, `($FE, n)` wait, `($FF, 0)` restart).
- `src/test-tune/test-tune.ts` — `buildTestTune` (PSID v2 bytes for a chip model), the step frames
  and `testStepAt`.

## Conventions

- The tune is PAL, 50 Hz, one song, play once per frame; playback corrects pitch for an NTSC
  device's clock.
- What sounds right on both chips: plain waveforms (no combined waveforms), full sustain, moderate
  resonance, no volume-register sample tricks.
- Specs run the tune through core's real `createC64Machine`; do not fake the machine.
- Relative imports carry `.js` extensions; specs sit beside the module as `*.spec.ts`.

## Hazards

- **The driver bytes are hand-assembled and are the source of truth.** The listing explains them.
  Change both together and re-run `test-tune.spec.ts`. The script's address is baked into the
  bytes; adding driver bytes moves it (`SCRIPT_ADDRESS`).
- **A script wait is 1 to 255 frames.** The encoder throws outside that range.

## When a change here ripples

- **Changed the step frames or the order of steps?** `TEST_TUNE_STEP_FRAMES` must stay one range
  per name of `TEST_STEPS` (`apps/core`), in order; the UI's step indicator reads the step through
  `testStepAt`. A drift moves the indicator off the sound with no compile error.

## Commands

```
pnpm --filter @live-sid/playback build
pnpm --filter @live-sid/playback test
pnpm --filter @live-sid/playback typecheck
```

## Further reading

- [`AGENTS.md`](../../AGENTS.md) — the root map.
- [`libs/core/AGENTS.md`](../../libs/core/AGENTS.md) — the machine the specs run the tune on.
- [`apps/core/AGENTS.md`](../core/AGENTS.md) — `TEST_STEPS` and the message contract.

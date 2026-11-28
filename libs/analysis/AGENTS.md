# analysis

Turns a scanned tune's raw register stream into the persisted `TuneIndexRecord` a host caches: the
loop, key, structure, novelty, pulse and beat-grid detectors, plus the scan ladder — `indexTune` — that decides
how deep to scan and when to stop. Also the frame arithmetic over a beat grid that places a loop on it,
the edits that resize and move a saved loop, and BPM.
Framework-free and worker-portable, so a host can index a tune
with no Angular, and no browser main thread blocked, in sight.

## How it works

The public surface is `src/index.ts`; nothing under `__fixtures__` is exported from it.

- `scan-tune.ts` — `TuneScan`/`scanTune`, the frame-by-frame emulation loop every detector reads
  its input from. Wraps `@sidablist/core`'s `C64Machine`, and is the one file here that runs the
  6502 core rather than reading its output. Also records each play call's chip control bytes and
  in-frame retriggers beside the shadow values, which is what `register-record.ts` reads.
- `scanner.ts` — the `AnalysisScanner` port and its message types (`ScanRequest`/`ScanMessage`/
  `ScanResult`), the seam a host's worker or main-thread scanner implements. Carries no
  `InjectionToken` — that belongs to the host's DI framework, not this package. `ScanRequest.keep`
  (default true) says whether the scanner holds the scan for the session to deepen; `false` has it
  dropped once answered, for a one-shot caller.
- `register-record.ts` — `toRegisterRecord`, a `ScanOutput` as core's `RegisterRecord`, and
  `recordRegisters(scanner, bytes, subtune, frames)`, the standalone record scan a host runs on
  every load. Its own session and `keep: false`, so it never deepens an index ladder's held scan.
- `scan-ids.ts` — the process-wide session and request id counters `indexTune` and `recordRegisters`
  share, so one scanner is never handed the same session twice.
- `scan-worker-handler.ts` / `scan.worker.ts` — the pure request handler and the thin
  `self.onmessage` shim wrapping it, split so the handler is testable under Node. Published as the
  `./scan.worker` subpath (see `package.json`'s `exports`).
- `index-tune.ts` — `indexTune`, the scan ladder lifted out of the POC's Angular service into one
  pure function from tune bytes and an identity to a `TuneIndexRecord`.
- `frame-features.ts`, `notes.ts`, `key.ts`, `novelty.ts`, `structure.ts`, `pulse.ts`,
  `loop-detect.ts` — the detectors themselves, each pure over a `ScanOutput` or the `FeatureMatrix`
  derived from one.
- `beat-grid.ts` — `noteStarts` reads where voices start notes off a `RegisterRecord`;
  `detectBeatGrid` finds the beat length, beat one and the span a whole-frame grid holds over from
  them (the record's `beatGrid`); `fitBeatGrid` snaps a few approximate beat frames onto an exact
  grid. Its frames are register-record entry indices, the basis `detectedMoments` and a host's loop
  markers share. `indexTune` reads the record through `toRegisterRecord`, so a hand-built
  `ScanOutput` it is given must carry `controlBytes` and `retriggers`. The pulse fields are gone
  from the record; `computePulse`, `impliedTempo` and `marker-moments.ts` stay exported for hosts
  that still call them.
- `grid-lines.ts` — the arithmetic over a `BeatGrid`, in frames and with no notion of what a person
  wants: `lengthLadder` (the lengths a loop can take at a beat length: powers of two from 1/16 to 128
  beats, each at least 2 frames, a fractional frame count kept as it is and one within 1e-9 of a whole
  number snapped to it), `gridLine` (line `index` of lines `periodFrames` apart), `loopStartAtOrBefore`
  (where a loop of a length starts at or behind a frame), `lapPhaseAt` (the unrounded position of the
  line a start frame rounds from), `shrinkLanding` (where a shrink takes effect), `foldIntoLoop` (a
  frame folded into a loop by whole laps) and `lapPhaseOfFold` (the phase of the lap it folds into).
  Every line is `Math.round`ed to a whole frame, so a host's grid with float noise in `beatFrames`
  still lands on frames. A ladder length that is not a whole number of frames is lapped by core in
  alternating whole-frame lengths, and `shrinkLanding`, `foldIntoLoop` and the two phase helpers take
  an optional lap phase and count laps through core's `lapLength`, `lapSpan` and `lapsWithin`,
  imported from `@sidablist/core`; without one they count whole laps of `endFrame - startFrame`.
- `beats.ts` and `loop-edits.ts` — `grid-lines.ts`'s neighbours: frame arithmetic with no notion of what
  a person wants, reusing the ladder and core's lap rule. `beats.ts` holds the beat lookups over a
  `HeldGrid` (a scan's grid, which holds over its span, or a bare tapped one, which holds from frame 0):
  `inGridSpan`, `nearestBeat`, `onBeat`, `nextBeat`, `snapToBeat`, and `beatsPerMinute`. `loop-edits.ts`
  holds the edits a host saves its loops with, each a `LoopEdit` that is the new bounds or a
  `LoopEditRefusal` code and never a word: `resizeLoop` (halve or double along the ladder),
  `setLoopLength`, `stepLoopLength` (a beat more or less), `moveLoop` (by beats, or to the next beat),
  `shiftLoop` (a frame), and `loopLapPhase` (a loop's lap phase on the grid). Frames in and out are
  resolved frames: a host that saves an edge in its own form converts before and after. An end need
  not be a whole frame, and `isUsableLoopLength` from core decides which are too short to lap.
  `shiftLoop` puts no limit on how far a saved edge may sit off the beat it was set on, such as one
  second: a host that wants that limit keeps the count and refuses the press itself.
- `tune-index.model.ts` — `TuneIndexRecord` and `TUNE_INDEX_FORMAT_VERSION`, the persisted shape
  and its compatibility gate.
- `tune-index-readouts.ts`, `tune-length.ts`, `marker-moments.ts`, `format.ts` — display-facing
  helpers a host's UI reads a record through.
- `__fixtures__/` — a bundled real tune (Still Time) the moved specs and `index-tune.spec.ts`'s
  end-to-end test run the pipeline against. Internal only; never exported from the package root.

## Conventions

- Relative imports carry explicit `.js` extensions — the root invariant, worth restating here since
  every file this package's specs moved in from the POC needed exactly this edit and nothing else
  structural.
- Nothing here computes a `sidHash`. `indexTune` takes the identity in and never derives it: the
  hash is content MD5 over the whole `.sid` file, computed by whichever host package owns hashing —
  this package cannot depend on that host without inverting the dependency arrow described below.

## Hazards

- **Rung math is sized off the probe's _rounded_ rate, on purpose.** `index-tune.ts` converts
  `MIN_TAIL_SECONDS`/`IDLE_PERIOD_SECONDS` and every rung depth through the zero-frame probe's
  rounded `PlayRate` literal, not its exact one — the loop guard's job is telling a real repeat from
  a played-out buffer, and a threshold a few frames either way changes nothing about that. Sizing
  rungs off the exact rate instead is not a precision improvement; it is a deviation from the
  baseline the ladder's depths were measured against. A timer slower than a frame rounds to 1, so
  such a tune's rungs and guards are counted at one call a frame — more seconds of music than named,
  never fewer calls.
- **`exactCallsPerFrame` can be below 1, and what reads it is meant to stand that.** `indexTune`
  times the beat grid off `1e6 / nominalIntervalUs × exactCallsPerFrame`, which falls with the rate
  and leaves `detectBeatGrid` searching beats in the tune's own, longer frames, and stores the exact
  rate in the record as it is. `computePulse` scales its two-second histogram cap by it, so the cap
  shrinks with the tune, and `impliedTempo` stretches an interval in frames into longer seconds. A
  new reader that floors the rate at 1 reads a slow tune's music too fast.
- **The zero-frame probe is load-bearing, not an optimisation to skip.** It is what tells the ladder
  a multispeed tune's real `callsPerFrame` before committing to a rung depth — guessing single-speed
  instead sizes every rung wrong for any tune that is not.
- **The scan's frame must stay at home.** `TuneScan` never mutes, multiplies, offsets or holds, so
  every byte it records is raw. A shaped scan would write shaped bytes into the record, and the
  player shapes them again on the way out.
- **A record's voice control columns are the chip's, not the shadow's.** The shadow keeps the first
  byte of a doubled write; `controlBytes` holds the last, and `toRegisterRecord` swaps it in. Entry
  `i` is the chip after play call `i + 1`; off by one plays the tune a frame late.
- **`beatsPerMinute` takes the play-call interval at tempo 1, and the tempo apart from it.** From a
  deck's picture that interval is `rate.nominalIntervalUs / rate.exactCallsPerFrame`; a deck's
  `update.intervalUs` is already paced at the tempo, so handing it over applies the tempo twice. A grid
  from a scan holds over a span and answers nothing outside it (`inGridSpan`); whether to show a BPM
  there is the host's call, not this package's.
- **The dependency arrow is `analysis → core` only.** `core` must never import from this package.
  `indexTune` receiving the `sidHash` as a parameter, rather than reaching for a hashing routine
  itself, is what keeps that arrow one-directional — see Conventions above.

## When a change here ripples

- **Changed `TuneIndexRecord`'s fields (the beat grid among them), or bumped
  `TUNE_INDEX_FORMAT_VERSION`?** `libs/tunes`'s resolver reads a tune's cached scan by comparing
  this version on every hit, and the consuming application stores the record itself — a bump
  invalidates every stored scan. Confirm the new shape and version are what the resolver and the
  application's storage migration actually expect before shipping the bump. The version also moves
  when `libs/core`'s engine changes what a tune plays (interrupt exits, play rate, the VIC and CIA
  stubs): a stored scan is then of a stream the engine no longer makes, and keeping it is silent.
  `index-tune.spec.ts` pins the number. Detail: [`libs/tunes/AGENTS.md`](../tunes/AGENTS.md).
- **Changed `TuneScan.recordControls` (`scan-tune.ts`) or `toRegisterRecord` (`register-record.ts`)?**
  Both build the record from how core's `RegisterFrame` snapshots a doubled voice control write —
  the first write, plus one retrigger entry carrying the last byte — and `libs/core`'s `feed`
  (`player/varispeed.ts`) reads it back by the meaning `RegisterRecord` documents. A shifted
  column, entry index or retrigger order compiles and passes the type-checker while recording a
  stream that hangs or drops notes at the handback. `noteStarts` (`beat-grid.ts`) reads the same
  record by the same meaning, so a shifted column or retrigger order also moves every beat grid.
  Keep the three in step and run `register-record.spec.ts`, `beat-grid.spec.ts` and core's
  `create-sid-player.spec.ts`. Detail:
  [`libs/core/AGENTS.md`](../core/AGENTS.md).

- **Changed how `gridLine` rounds (`grid-lines.ts`)?** `libs/core`'s crossing lines
  (`timeline/crossing-captures.ts`, `CrossingLines`) test `Math.round(originFrame + k × periodFrames)`
  by the same convention: the player saves the machine at the frames this module names. A line one
  frame off on either side saves an image a loop can then never start from, with no error. Change
  both and run this module's `grid-lines.spec.ts` and core's `crossing-captures.spec.ts` and the
  `crossing captures` specs in `player/create-sid-player.spec.ts`. Detail:
  [`libs/core/AGENTS.md`](../core/AGENTS.md).

- **Changed how a lap's end rounds, or the ladder's rungs (`lengthLadder`, `lapPhaseAt`, `shrinkLanding`,
  `foldIntoLoop`, `lapPhaseOfFold`)?** `libs/core`'s `lapLength`, `lapSpan` and `lapsWithin`
  (`timeline/active-loop.ts`) decide where each lap of a fractional length ends, with the same
  `Math.round` as `gridLine`, and the tracker and the shadow count laps by them; a helper here that
  counts laps another way compiles and passes the type-checker while a host's folded count or landing
  sits a frame off the lap the player is actually in, and a rung that drops below core's
  `MIN_FRACTIONAL_LOOP_FRAMES` while not whole is a loop the player refuses. A rung or lap change also
  moves the answers of `loop-edits.ts` (`resizeLoop`, `setLoopLength`, `stepLoopLength`, `loopLapPhase`),
  which read the ladder and `lapPhaseAt`. `loop-edits.ts` also calls core's `isUsableLoopLength`
  (which edits are `too-short`) and `reduceLapPhase` (what `loopLapPhase` answers), both in
  `timeline/active-loop.ts`, so a change to either moves those answers too. Change both and run this
  module's `grid-lines.spec.ts` and `loop-edits.spec.ts`, and core's `timeline/active-loop.spec.ts`
  and `timeline/shadow-position.spec.ts`. Detail: [`libs/core/AGENTS.md`](../core/AGENTS.md).

- **Changed `noteStarts` or `fitBeatGrid` (`beat-grid.ts`)?** `libs/dj`'s taps fit the deck's grid with
  them, so a tapped grid moves with no compile error. Run `pnpm --filter @sidablist/dj test`. Detail:
  [`libs/dj/AGENTS.md`](../dj/AGENTS.md).

- **Changed `recordRegisters` or the grid-line helpers (`loopStartAtOrBefore`, `gridLine`, `lapPhaseAt`,
  `shrinkLanding`, `foldIntoLoop`, `lapPhaseOfFold`)?** `libs/dj`'s live looper and hand build on them,
  so a loop or a throw lands a frame off with no compile error. Run `pnpm --filter @sidablist/dj test`.
  Detail: [`libs/dj/AGENTS.md`](../dj/AGENTS.md).

## Commands

```
pnpm --filter @sidablist/analysis build
pnpm --filter @sidablist/analysis test
pnpm --filter @sidablist/analysis typecheck
```

## Further reading

- [`AGENTS.md`](../../AGENTS.md) — the root map and the invariants no single library owns.
- [`libs/core/AGENTS.md`](../core/AGENTS.md) — the timeline engine this package reads `ScanOutput`
  from; see its own ripple edge for what changing `C64Machine`'s frame/rate surface costs here.

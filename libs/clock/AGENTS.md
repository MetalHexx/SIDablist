# clock

The musical clock: a tempo, a beat and a bar, and when the next line falls. It is a package of its
own so that anything that keeps musical time can lead it or follow it without knowing the other: it
names no sound, deck, MIDI device or application.

## How it works

The public surface is `src/index.ts`. `beat-clock.ts` is the whole library: a map of stretches, each
starting at a moment and a beat and running at one tempo. `testing/` holds spec-only helpers.

## Conventions

- No runtime dependency, and no time source: every call is handed its moment.
- One source leads at a time, through `TempoLead`, and only it changes the map. A source with needs
  of its own (jitter, dropouts, ticks) meets them on its side of that interface.
  `outside-source.spec.ts` is a source of that kind; if it needs the clock changed, the interface is
  wrong, so fix the interface.
- The answering calls and a tempo change allocate nothing (`beat-clock.allocation.spec.ts`). State
  that changes lives in preallocated typed arrays: a fractional number in a captured variable is
  boxed on every write.

## Hazards

- **A beat numbered below a placed one answers from the older stretch.** Placing "beat 0 in 200 ms"
  leaves the beats before it on the old numbering, so place the beat at or before the earliest moment
  that will be asked about.
- **A change drops every change made for its moment or later,** pending ones included. That is what
  keeps everything worked out before a change's moment as it was, so followers that render ahead all
  turn at one instant.
- **The map is short.** When full, the oldest stretch goes, and moments before what is left are
  answered by running the oldest kept one backwards.

## When a change here ripples

- **Made the build or the specs need a file outside `libs/clock`, or a package beyond its dev
  dependencies?** CI's `core-isolated` job builds and tests a copy holding only this directory and
  `tsconfig.base.json`, so it goes red where the workspace stays green. Keep the need inside the
  directory, or raise the boundary as a decision. Detail:
  [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml).
- **Changed the beat map (`beatAt`, `timeOf`, `nextLine`, what a tempo change or a placed beat keeps)
  or `TempoLead`?** `libs/dj` takes a following deck's due times and the moment a start comes in from
  this map, and the clock's own specs stay green while those land a frame off its lines. Build this
  package, then run `pnpm --filter @sidablist/dj test`. Detail: [`libs/dj/AGENTS.md`](../dj/AGENTS.md).

## Commands

```
pnpm --filter @sidablist/clock build
pnpm --filter @sidablist/clock test
pnpm --filter @sidablist/clock typecheck
```

## Further reading

- [`docs/architecture.md`](../../docs/architecture.md) — why the dependency arrows point one way.
- [`AGENTS.md`](../../AGENTS.md) — the root map and the invariants no single library owns.

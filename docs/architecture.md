# Architecture

Explanation, not rules. The rules live in [`AGENTS.md`](../AGENTS.md); this page is the _why_
behind them. Read it before restructuring a library, adding one, or drawing a new boundary — not
for a routine edit.

## The premise

A SID tune is not audio. It is a small 6502 program that writes to twenty-five registers, fifty
times a second, forever.

```
.sid file  ─▶  6502 program  ─▶  register writes  ─▶  SID chip  ─▶  sound
                    │                    │               │
              we run this        we capture these    hardware does this
```

Most SID software stands at the right-hand end of that chain and asks the chip to play. This one
stands at the left and drives it. Every capability that follows — instant seek, real loops, tempo
as a continuous control, a tune that knows its own length — is a consequence of standing on that
side of the register writes rather than a feature bolted on afterwards.

Nothing here synthesizes sound. That is the chip's job, and it is why the whole system can be a
few thousand lines rather than an emulator.

## The packages, and why the arrows point one way

Each package, and what of ours it depends on:

```
core        nothing
clock       nothing
asid        core
analysis    core
tunes       core, analysis
dj          core, analysis, clock
node-midi   core, asid
```

`core` depends on nothing and does not know the others exist. An application sits above them all and
keeps what is its own: player state, saved cues and loops, MIDI access, controller mapping and the
interface.

The musical clock, `libs/clock`, is a leaf like `core`. A tempo, a beat and a bar are facts about the
music rather than about any tune or deck, so whatever sets them leads the clock from outside, and the
clock never learns what it was.

That direction is the whole design, and it is why these are separate npm packages rather than
folders in one. Inside a single package, "core must not import a sink" is a convention someone has
to remember and a reviewer has to catch. Across packages it is a **circular dependency the package
manager rejects** — core's `package.json` does not list the sinks, so the import simply does not
resolve. The boundary stops being a promise and becomes a build failure.

The same reasoning explains why this repository is not part of the application that first used it.
In a workspace where a framework is installed at the root, an accidental framework import resolves
fine. Here there is nothing to resolve it to, and CI proves the point by building and testing
`core` and `clock` with nothing else installed.

## The five layers of a performance

Playing many tunes together in Live SID is five layers. Each acts on the one below it and reads what
comes back, and each is kept ignorant of something on purpose.

| Layer              | Where                             | Is                                                      | Must never know                                                      |
| ------------------ | --------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------- |
| Session View       | `apps/ui/src/session`             | The grid as drawn, and what a press or a key asks for   | How playback is spoken to, or what an edit means to the sound        |
| The set            | `apps/core/src/set` and `session` | Decks, tracks and clips, and what an edit does to them  | What is playing, beyond what playback reports                        |
| The engine         | `apps/playback/src/engine`        | Decks, devices, tunes and clips that sound              | A grid, a track, a row, a name, a color, a selection or an undo      |
| Sync and launching | `libs/dj/src/mix`                 | Who leads, who follows, and what comes in on which line | Any application: its clips, its devices or where its tunes are kept  |
| The clock          | `libs/clock`                      | A tempo, a beat and a bar                               | A sound, a deck or a tune, who its leader is, or what time it is now |

**Session View** draws the session's snapshot and acts through the session. A control is asked for by
its name, which is made of ids that never change, so a controller mapping can hold the same names.

**The set** is a document and pure rules over it, and the session performs it. Every change of the
arrangement takes one path, which tells the engine the difference between the arrangement before and
the one after. What plays is read from the engine and never written into the arrangement; the one
thing the set takes back is the BPM. Playback answers late, so what an edit means to the sound is
never decided from what it last said.

**The engine** takes plain commands, whose contract is in `apps/core/src/engine`: the decks there are and which clips moved or left, what to have
ready, what to start on the next line of so many beats, and what to stop. What it reports is what is
heard, which is behind what it has decided.

**Sync and launching** is the DJ library's mix desk. Decks that play together share one clock, and
one source at a time leads it: a deck, or the mixer when no deck does. A start waits for its line and
brings every tune's first beat onto it.

**The clock** keeps the beat as a map from beats to moments on the host's timeline. A deck that
follows takes each frame's due time from that map rather than adding one interval to the last, so it
cannot drift from the beat however long it plays, and a frame rendered again lands where the map
says. A new tempo is set no sooner than the frames already rendered ahead, so every deck turns at one
instant and none renders again.

### Why the engine never hears of a grid

A grid is one way of choosing what to play. Every gesture on it comes out either as a command of the
moment, such as starting these clips on these decks, or as a new arrangement, reduced to the decks
there are now and the clips that moved or are gone. That reduction is taken from the two whole
arrangements and never from what the gesture meant, so an edit, its undo and its redo cannot part.

So the grid can gain tracks, folding, rows, colors and history with playback unchanged; a restarted
playback is told again what the app declared, and nothing resumes by itself; and something with no
grid at all, the Developer panel's player, plays through the same contract as one more deck. Lint
keeps the set and the session out of `apps/playback`.

## What belongs in core

One question decides it: **does this need to know where the playhead is, or what the user wants?**

Timeline goes in core. User intent stays in the application.

Core is the timeline authority over a tune. It runs the tune, owns time and position, holds the
resulting register state, and hands frames to a sink. It never makes sound and never learns where
bytes physically go.

The corollary that catches most cases: **core owns the operations, the application owns the
collections.**

- Core holds the _active_ loop, because it has to enforce it on every frame.
- Core holds a snapshot for each frame the host declares as a jump target, because returning to a
  frame instantly is a timeline operation. Which of those frames are loops, which are cues, and
  what they are called stays with the application.
- Core holds the one _queued_ hand-off, and makes it at the running loop's wrap itself. Only core
  sees the wrap on the frame it happens; a host guessing it from a polled playhead acts after the
  old loop's start has already sounded. Which jump to queue, and when, stays with the application.
- A jump can carry settings the engine applies as it lands: voice pitch, field offsets and holds,
  and voice mutes. Only core sees the landing frame, and the settings must go in before the image
  is restored, so a voice they unmute sounds from the image rather than from silence. Which
  settings a saved loop uses, and where they are kept, stays with the application.
- Marker names, and the model of sets and tune memory, live in `libs/tunes`. The application holds
  where they are stored, the list of saved cues and loops, their pad assignments, and whether they
  survive a reload.
- A cue is a loop without an end marker. Both are _a frame number someone remembered_ plus _an
  operation core performs_. The remembering is application; the performing is core.

Worked examples of the same test:

| Thing                                                                                 | Where       | Why                                             |
| ------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------- |
| Seek, tempo, active loop, voice control                                               | core        | Timeline operations                             |
| Web MIDI access                                                                       | application | Bytes to a device; knows nothing about position |
| Persistence                                                                           | application | A preference, not a timeline fact               |
| A control's position                                                                  | application | Intent                                          |
| Applying gain and filter scaling, and offsetting or holding chip fields, on registers | core        | Register state on the frame path                |

The `LoopPositionsStore` port that holds a tune's saved loop markers lives in `libs/tunes`; the
storage behind it is still the application's. A host that keeps sets implements that port over the
row a deck holds. Core never imports `tunes`: the application rebuilds
core's loop snapshots from the stored positions.

## The output stage

Every register the tune writes passes through one table, `registers/sid-fields.ts`, on its way to
the sink. A row names a chip field — a 16-bit frequency, an 11-bit cutoff, a lone gate bit — once,
and the same row serves reading it, writing it and shaping it, so no field has a code path of its
own. An application drives a field through three controls, applied in a fixed order:

1. **Multiply.** A coefficient scales the tune's value: the output gain, a register group's scale,
   and the frequency field's clock-times-pitch coefficient.
2. **Offset.** A signed amount is added to the multiplied value and clamped to the field's range.
3. **Hold.** The held bits replace whatever the first two produced, blended from the tune's own
   value when the hold is partial.

Multipliers and offsets act on the tune's raw value, never on the shadow of what the tune wrote:
the shadow stays the tune's own, which is what lets a saved position be re-entered at a different
setting without applying it twice. All three are standing conditions the player carries into every
tune loaded after, until the application hands them back.

## Restore points

A tune is a program, and a program's next frames are decided by its state: so the player can keep that
state and come back to it. `saveState` copies into storage `createSavedState` sized ahead of time, so
a host can keep a restore point every frame for about the cost of one 68 KB machine image;
`restoreState` puts every part back from it. A restored player plays exactly the frames, with the same
frame numbers and due times, as one that never left: a restore owes the stream no gate-off and queues
no resync, because the far end is handed the same deltas it would have been.

What is in a state is whatever decides those frames: the machine, the register frame's output stage,
the position, the tempo, the mutes, the output settings, the field holds and offsets, the running loop
with its queued jump and pending change, the track structure, the crossing pool, the shadow and the
varispeed hand. What is out is what only reports (stats, the delivery history, notifications), what
the host owns (its clock, sink, rate source and the transport, which a restore keeps, so a host
rewinding while playing keeps playing), and what the tune alone determines and stays valid (the
prepared jump images and the declared set).

Two images are mutable and could be recycled between a save and its restore, the loop-entry buffer and
the crossing slots. Each fill is numbered, and a state copies an image only when its own copy is a
different fill, so saving every frame costs a copy per fill rather than per frame, and a restore
finds the image it was saved with. The anchor ring is reset to its frame-0 seed rather than kept: an
anchor recorded after the save may have been taken with a voice muted, and a seek from it would carry
the muted voice's zeroed control register into a player that is not muted.

A state is bound to the load it was saved from. Another file, subtune or load, other crossing
lines, a state another player made, and a state taken in varispeed while the player is not playing
(nothing can start the clock a varispeed runs on) are refused with a warning and change nothing; a
restore never applies half a state.

## The two seams

A register write leaves the tune's own code and ends up on a chip. Two independent seams sit in
that path, and conflating them is the mistake the design exists to avoid.

```
frame ──▶│ SINK SEAM │──▶ wire format ──▶│ TRANSPORT SEAM │──▶ bytes ──▶ device
         protocol semantics               bytes reaching a device
```

- The **sink seam** is about _what a register write means on the wire_. ASID encodes it as a SysEx
  packet; a DMA sink writes it into a ring buffer in the machine's memory.
- The **transport seam** is about _bytes reaching a device_. Web MIDI, a native MIDI binding,
  serial, a network hop.

They are independent: a DMA sink can ride serial or a network without changing the protocol above
it, and ASID's wire format is the same whether the bytes leave through a browser or Node.

### The frame that crosses the sink seam

What actually crosses the sink seam is not a slot mask, a packet or anything wire-shaped — it is
`SidFrame`, an ordered list of the register writes one play call made, in the order it made them:

```
interface SidFrame {
  readonly count: number;
  readonly registers: Uint8Array; // [0, count) — register 0..24
  readonly values: Uint8Array;    // [0, count) — the byte to write
  readonly offsetsUs: Int32Array; // [0, count) — always 0 today
}
```

Struct-of-arrays rather than an array of `{ register, value }` records, because **the hot path does
not allocate**: frame delivery runs fifty times a second, and a fresh record per write, on
every write, on that path, is exactly the allocation pressure a garbage collector would have to
absorb where a pause is audible rather than merely visible. The three arrays are reused between
frames — a sink that needs to keep one past the call that handed it over must copy it.

Deliberately not an ASID slot mask, or any other sink's own layout. Where a given register lands —
ASID's 28-slot present/value table, a DMA sink's offset into a ring buffer — is protocol semantics,
and protocol semantics belongs on the sink's side of the seam. Core hands over what the tune actually
did; packing that onto a specific wire is the sink's job; for ASID that is `libs/asid`'s
`wire/slot-map.ts`, not anything upstream of it.

### The sink contract is shaped for the richer transport

Only ASID exists today, and the contract is still bidirectional, carries per-write ordering, and
has a time offset per write that ASID cannot honour.

That is deliberate. Widening a one-way contract later means rewriting both ends; an unused field
costs almost nothing. A sink that cannot answer something reports that it cannot, rather than the
contract pretending the question was never asked.

### Timing authority is not the same on every sink

| Sink | Who keeps time                                  | What the host clock must provide |
| ---- | ----------------------------------------------- | -------------------------------- |
| ASID | The host, reconstructed by the OS MIDI stack    | Low instantaneous variance       |
| DMA  | The C64-side player, on the machine's own timer | A correct average rate only      |

This is why the clock port must not assume the strictest case. Designing for ASID's requirement
would impose a browser-grade audio clock on a sink that does not need one, for no benefit.

It is also why _scheduling_ lives in the sink rather than in core. Timestamping is how Web MIDI
keeps time; serial has no timestamp mechanism at all. The clearest illustration: on a tempo change
ASID cancels its outstanding packets and re-sends them at the new spacing, while a DMA sink writes
one new timer value and flushes nothing, because nothing needs re-declaring.

Core's half is only ever _this frame is due at T_.

### Time, log and worker come from the host

Core, the clock, the ASID sink and the DJ library's main path read no time source, write to no
console and construct no worker. The host injects all three: a `TimeSource` (milliseconds on the same timeline the frame clock's `dueAtMs` uses), an
optional `EngineLog` for the input the engine rejects and the failures it hits (absent means
silent), and the worker factory `createWorkerReplayRunner` requires. A lint rule on the `src/` of
those four packages bans `performance`, `console` and `new Worker(...)` outside specs, the testing
fixtures and the browser adapters.

### The clock port is split the same way

`FrameClock`, the port core depends on, states only _this frame is due at T_ and leaves precision to
whoever implements it — deliberately, since ASID wants host-clock precision and a DMA far end needs
only a correct average rate.

Two pieces sit behind that one interface, and core ships only the first:

- `FrameAccumulator` is the arithmetic: given an elapsed span, how many frame ticks does it owe, and
  what due time does each one report. It has no timing source of its own — nothing to measure it
  against but a number — which is why it lives in core and is exercised without a real clock in the
  way.
- A concrete `FrameClock` — an audio-graph clock riding `AudioContext.currentTime`, a
  `requestAnimationFrame` loop, a plain interval — belongs to whoever hosts the player (`libs/dj`
  has one of its own, which only its deck ticks). Core ships none: the
  precision a clock needs to hit is a property of whatever environment hosts it, not of the timeline
  driving it, and core has zero runtime dependencies to build one against in the first place.

A host wires the two together itself: its own `FrameClock` implementation holds a `FrameAccumulator`
internally and calls its `advance()` off whichever timing source that host actually has.

See [`writing-a-sink.md`](./writing-a-sink.md) for the `SidSink` contract itself, member by member,
and how to run the shared conformance suite against a new sink.

## How a consumer reads core

Core exposes the external store contract — `subscribe(cb)` plus `getSnapshot()` — and no reactive
library. React consumes it through `useSyncExternalStore`, Svelte's store contract already matches,
and Angular wraps it in a signal updated from an effect.

Everything is a plain read. The only distinction is **whether a change notifies you**:

| Read                                 | Notifies | Carries                                                                                                                                                            |
| ------------------------------------ | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `getSnapshot()`                      | yes      | Transport state, tune with its ready jump frames, queued jump, hand-off count and record length, tempo and whether varispeed is on, the active loop, voices, error |
| `getPosition()`                      | no       | The playhead frame                                                                                                                                                 |
| `getStats()`                         | no       | Drift, jitter, lag, cycle headroom, in-flight depth                                                                                                                |
| `readRegisters`                      | no       | Every register, as written and as sent                                                                                                                             |
| `keepDeliveries` / `drainDeliveries` | no       | Every frame delivered since the last drain, up to a bounded history: the chip's 25 registers after each, its time, and the control bytes it received               |

The rule behind the split: **things a person did notify you; things time did, you go and look at.**

`readRegisters(written, sent)` is a pull read like `getPosition()`: it never notifies, and it fills
two buffers the caller owns instead of returning a fresh object, so a consumer reading it every
animation frame allocates nothing. With no tune loaded both buffers read zero.

`readRegisters` is the chip at one instant, so a host that samples slower than the engine builds
frames misses whatever came and went between two reads: a gate open for one frame, a control
register written twice to retrigger a note. `keepDeliveries` is the same pull with a bounded history
behind it, opt-in because it costs memory and an append on every frame, which `drainDeliveries`
moves into buffers the host owns, on the host's own schedule.

Varispeed follows the same rule from the other side. The host's rate is something time moves, so the
player pulls it through a source it is handed, once a tick, and publishes nothing of it; entering and
leaving varispeed are a person's actions and notify.

This is not stylistic. The engine advances fifty times a second. Pushing the playhead
through a subscription would wake every consumer's change detection fifty times a second to tell it
something it already knew to ask for. Continuous values are pulled by the consumer on its own
schedule, typically in an animation frame, and the hot path never crosses the subscription boundary
at all.

## PAL and NTSC

Playing a tune on a machine it was not written for goes wrong in two independent ways. They have
different causes and different fixes, which is the whole reason they are separable.

| Effect | Cause                                           | Size    |
| ------ | ----------------------------------------------- | ------- |
| Tempo  | Frame rate — 50.1245 Hz PAL vs 59.8261 Hz NTSC  | +19.36% |
| Pitch  | φ2 clock — 985248.6 Hz PAL vs 1022727.1 Hz NTSC | +3.804% |

The oscillator frequency is:

```
Fout = Fn × φ2 / 2^24
```

The play rate is not in that equation. The oscillator is a free-running phase accumulator inside
the chip, adding `Fn` on every clock cycle whether or not anything is writing to it. So calling the
tune's play routine more often makes its sequencer advance faster — the notes arrive sooner, at the
same pitch.

**Tempo and pitch are therefore independent here**, which is unusual and worth internalising. On a
real machine they always moved together, because the frame rate and φ2 both derive from the same
crystal. Streaming register writes breaks that link: the host owns the play rate, the attached
machine owns φ2. The practical upshot is that tempo changes cost no pitch change — the thing
time-stretching exists to fake in audio software.

Tempo is already ours. Pitch has to be corrected by rewriting the frequency register values before
they leave the engine, scaled by the source/target clock ratio.

Two multipliers compose and stay separate internally:

```
Fn_out = Fn × clockRatio × voicePitch[voice]
```

`clockRatio` is derived, constant for the session, and invisible to the performer. `voicePitch` is
live and user-driven, one value per voice — the application decides whether to gang them. Keeping
them separate means moving a pitch control never disturbs the correction, and an interface can
report how much correction is in effect independently of where a pitch control sits.

Scale the frequency registers and nothing else:

- **Not filter cutoff.** The filter is genuinely analog, set by external capacitors, with no clock
  term. Emulators model it as a clock-driven discrete-time system, which can give the opposite
  impression.
- **Not pulse width.** Duty cycle is a fraction of the accumulator period, so it is
  clock-independent by construction.
- **Not envelopes.** The rate register is a lookup index, not a linear value, and a 3.8% envelope
  error is far below notice.

Noise and percussion need no special case: uniform scaling shifts noise colour by the same amount
as everything else, which is inaudible, and inferring intent from the waveform register would be
worse than not trying. Hard sync and ring modulation are safe for the same reason — scaling every
voice by one constant preserves the ratios they depend on.

### The trap

Scaling a 16-bit frequency value can change its **high byte even when the tune only wrote the low
one**. A correct implementation keeps a per-voice shadow copy, recomputes the whole scaled value on
every low-_or_-high write, and emits an extra high-byte write when it moved. Round once, at the
end, per voice — and round rather than truncate, which halves the worst-case error.

See [`pal-ntsc.md`](./pal-ntsc.md) for the full composition and a worked case of the trap above.

## Further reading

- [`AGENTS.md`](../AGENTS.md) — the invariants this page explains, stated as rules.
- [`writing-a-sink.md`](./writing-a-sink.md) — the `SidSink` contract member by member, for adding a
  second sink.
- [`pal-ntsc.md`](./pal-ntsc.md) — the pitch-correction derivation, in full, with a worked case.

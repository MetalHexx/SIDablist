# dj

The DJ logic: a deck over one playhead (when and where it goes, in industry DJ terms: decks, loops,
cues, slip, the live looper, the hand and rewind) and the mix desk that plays several together. It is
its own module because it sits above `libs/core`, `libs/analysis` and `libs/clock` and below its
callers, and must know no application: a host sends it plain messages and supplies everything
environmental.

## How it works

- `src/messages/` — the message contract: `commands.ts` (what a host sends), `reports.ts` (what a deck
  tells the host), `validate.ts` (`validateInbound`, the guard for untrusted input) and `setting-table.ts` (`SETTING`, the
  fixed numbered settings, and `describeSetting`: each one's kind, chip field, voice and range; a number
  is never reused, and the validator and the deck both read the table).
- `src/plugs.ts` — the plugs a host supplies (`DjPlugs`, `Wake`, `HeavyWork`, `DeckOutput`, and
  `MixDjPlugs` for the mix desk) and the `Dj` and `MixDj` surfaces.
- `src/dj.ts` — `createDj`: decks kept by id, validation and the refusal log.
- `src/deck-wake.ts` — `DeckWake`, the one wake that follows whichever decks are rendering, which
  both desks run.
- `src/deck/` — one deck. `deck.ts` is the deck: the command log, the flush and rewind, loading, taps,
  events and the picture. Around it: `driven-clock.ts` (the engine's `FrameClock`, ticked only by the deck),
  `pace.ts` (`DeckPace`: following a beat clock, whose beats then give the due times, and coming back
  onto the beat or leaving it),
  `sink-tap.ts` (the engine's `SidSink`, mapping the output's counts onto stream frames),
  `restore-ring.ts` (the restore points), `reshape.ts` (the frames kept beside them, and shaping the
  held ones again when a setting that only shapes the output changes), `deck-state.ts` (`DeckState`, the package's own saved state),
  `command-log.ts` and `event-queue.ts` (preallocated, outside the saved state), `tempo.ts` (the
  tempo layers) and `settings.ts` (the settings lists, applying one setting to the engine and what a
  jump carries; the table itself lives in `messages/setting-table.ts`), `loops.ts` (`DeckLoops`:
  jumps, the hot cue press, letting go, edits to the running loop, and the settings in play, with a
  loop's own swapped in on its landing frame and out on its let-go),
  `hand.ts` (`DeckHand`: the touch, the moves and the lift as varispeed, and the throw that slows to
  the deck's own speed), `slip.ts` (`DeckSlip`: the departures, the second count and the landing
  on it; `loops.ts` and `hand.ts` tell it where a departure begins and ends) and `live-loop.ts`
  (`DeckLiveLoop`: the grid's crossing lines, the live loop's start, resizing and end back into the
  loop underneath; `loops.ts` adopts it as the running loop and ends it when a loop lands over it).
- `src/open-tune.ts` — `openTune`, pure: a tune parsed and initialised away from the thread that
  plays, with images across its first beat. A deck takes one with `putOpened` (no init, no register
  record), moves it with `placeAt` and starts it at a named moment with `startAt`; those are the
  package's own, not messages.
- `src/mix/` — the mix desk. `mix-dj.ts` (`createMixDj`: the decks as decided, the commands,
  outputs given and a failed deck), `starts.ts` (`StartDesk`: the starts that wait, for their tunes
  and then for the moment each deck has to come in, and the first sound of a mix), `heard.ts`
  (`HeardDeck`: one deck as heard, which its picture, `heardAt` and `started` read), `mix-deck.ts` (`MixDeck`: the two `Deck`s behind one deck id, one
  playing and one ready, and the only thing that moves a sink between them: the take-over, hold, and
  lifting a tune off one output and setting it down on another), `tempo-desk.ts` (`TempoDesk`: the
  mix's beat clock and tempo, who leads it, and the follow, ratio and hold each deck's tune is told),
  `lead-rules.ts` (who leads, as pure functions), `commands.ts` (`MixCommand`), `reports.ts`
  (`MixPicture`, `MixStarted`), `validate.ts` (`validateMix`) and `gate-off.ts`.
- `src/heavy-work/inline.ts` — `createInlineHeavyWork`, replay and scan on the calling thread, for Node,
  tests and the bench.
- `src/index.ts` — the main path's public surface. Browser-only files live under `src/browser/` and
  reach the host through their own subpath, never through this one.
- `src/browser/` — the only code that touches a browser, exported through `@sidablist/dj/browser` (and `./browser/wake.worker`) and never from the root: `time.ts` (`createBrowserTime`), `wake.ts` and `wake.worker.ts` (`createBrowserWake`, a worker-timer or silent-audio wake with `readings` for late wakes), `heavy-work.ts` (`createBrowserHeavyWork`: core’s worker replay runners and a worker-backed scanner over workers the app builds) and `carry.ts` (`serveDj` on the package’s side, `connectDj` on the host’s, over any `PortLike`: a `MessagePort`, a `Worker` or a worker’s global).
- `src/testing/` — helpers for specs, never exported; typechecked with the DOM, excluded from the
  main-path check. `harness.ts` (fake time, a manual wake, a `Rig` over `createDj`), `holding-sink.ts`
  (a sink that holds frames until its time passes them), `wire-port.ts` (a MIDI port that records
  what reaches the wire, for specs on the real ASID sink), `compare.ts` (a straight deck against a
  rewound one; the straight deck is sent every command up front and only advanced, so it cannot
  express a `play` after a `pause` or `stop` (`deck/deck.spec.ts` exercises that, though not frame
  for frame), and a seek to a frame with no prepared image compares equal only while no other rewind
  lands before the image is ready, because a ready landing is fixed when a deck first sees the image
  ready, so the two decks fix it on different frames), `mix-rig.ts` (the mix desk on real ASID sinks
  over `wire-port.ts`, whose `run` yields between wakes: a deck a wake starts is still settling until
  the turn ends) and `measure-allocation.ts` (a copy of core's, which core does not export).
  `src/__fixtures__/` holds the tunes cleared for redistribution (`still-time`, `insid3-out`); no
  other HVSC tune goes in this package.
- `src/proof/` — specs only, across the whole package: `equivalence.spec.ts` (a deck against a bare
  engine, with and without a settings list off home, and two decks told the same commands),
  `determinism.spec.ts` (a run replayed from its `landed` events, taps and their `grid-fitted` events
  included), `asid-sink.spec.ts` (the real ASID sink over a fake port),
  `take-over.realtime.spec.ts` (the mix desk's take-over on `libs/node-midi`'s real release thread
  and real time: the next tune's first frame on time and nothing on the wire between the gate-off and
  it), `eight-decks.realtime.spec.ts` (eight decks the same way through take-overs, a moved tune,
  starts of all eight and a dragged tempo: every release read, and every start accounted for) and
  `rules-easy-to-lose.spec.ts` (the behaviours a rewrite drops quietly).
- `scripts/bench-open.mjs` — the manual bench of what giving a deck a tune costs the thread that
  plays, run from `dist`.

## Conventions

- The mix desk's words, in names, reasons and docs: **deck**; **tune**; **next**, the tune readied
  behind the one in the deck; **lead**, what sets the mix's tempo, and **follow**, what keeps to it;
  **tempo**; **beat**; **line**, the beat or bar line a start waits for. Never **sync**: on this chip
  it means hard sync.
- Messages are plain data: no classes, functions, `Map`, `Set`, `Date` or `undefined`-only meaning, so
  they survive structured clone and `postMessage`. Frames in a command are tune frames unless the field
  says stream frame.
- Browser globals are allowed only under `src/browser/` (lint ignores it). Nothing outside it imports from it, and the root index never re-exports it. The adapter never requests MIDI access: the permission and the output picker are the application’s.
- A module worker gets no import map: a worker script that imports a bare `@sidablist/*` specifier needs the app’s bundler, so the app builds core’s `replay.worker` and analysis’s `scan.worker` and passes factories. `wake.worker.ts` imports nothing so it loads as it is, and declares a local shape for `self` because `DedicatedWorkerGlobalScope` is not in the DOM lib.
- The carry’s wire is plain data (`inbound`, `report`, `fetch-tune`, `tune-bytes`, `tune-failed`); a message added to it joins both `serveDj` and `connectDj`. `connectDj` sends a copy of the bytes `fetchTune` returns, so a host may keep and reuse them.
- The main path takes the clock, the log, workers and the wake-up through plugs. It reads no clock,
  sets no timer, writes no console, builds no worker and reaches no platform (`process`, `fetch`,
  `Buffer` and `node:*` imports are linted out too).
- Nothing here names an application, a screen or a product; vocabulary is the DJ's.
- The package never subscribes to the engine: it drives `libs/core` and reads its answers.

## Hazards

- The main path's typecheck (`tsconfig.main.json`) has no DOM lib on purpose. A `setTimeout`,
  `performance` or `window` that fails it is a real violation: route it through a plug instead of
  widening the config.
- `validateInbound` refuses unknown fields. A field added to a command that is not added to its rule
  is refused at the door, not ignored.
- **Frames are held by the sink, never by the package.** A deck renders ahead into its output, each
  frame carrying its due time, and the sink holds it until due. A deck with no output renders into a
  sink that holds nothing, which is never rewound.
- **A command lands through one rewind path, and so does anything the engine saves that arrives
  late.** The register record is the one that bites: the engine's saved state holds it, so every
  restore point saved before it has none, and calling `setRegisterRecord` directly between ticks lets
  the next rewind restore one without it and withdraw it for good. The same goes for any call into the
  engine between ticks that does not go through the log: the held restore points lack it.
- **The command log and the fixed ready landings live outside the saved state**, so a rewind
  re-applies commands rather than losing them. A slot is saved after its frame's between-tick logic
  and records the last log entry applied at its next frame (`appliedThrough`: a mark within one
  frame, since commands land out of arrival order). A re-applied entry reuses its first answers,
  because the engine saves no images and asking again could answer differently.
- **`DeckState` is the saved state, and a field left out restores almost exactly.** A field the deck
  keeps that decides the next frames joins `DeckState` (and both copy methods), or its doc comment
  says why it is out. It passes most specs and breaks one playing state much later; only
  `deck/rewind.spec.ts` catches it, by playing a rewound deck against a straight one. The loops'
  fields (the queued and the waiting target, the settings they carry, the change pending, whether
  the loop's own settings play) are held there by reference: a command is immutable, and a save
  allocates nothing.
- **A save is never made inside a tick, and the package never subscribes to the engine.** Listeners
  run inside the tick, and a call back into the engine from there, or a save, breaks its contract.
  All package logic runs between ticks.
- **Events go out once their frame has passed, never at render.** A rewind discards the queued events
  on the frames it re-renders, and the re-render makes them again if they still happen. `loaded` and
  `load-failed` report a load that finished off the frame path and are never discarded. Updates are
  not events: a re-render sends them again.
- **The tap swallows `retime`.** The frames carry exact due times from the driven clock, and a tempo
  change takes effect from its landing frame by re-rendering; the engine's retime would re-time the
  frames already held wrongly.
- **A halt due ahead waits until the frames before it have passed.** The engine's halt (`pause`,
  `stop`, a load's `stop()`) resets the sink, which drops everything held, so the deck renders no
  further than the frame before it and applies the halt when the sink has passed that frame.
- **A new output with the same sink is not a switch.** `setOutput` compares the sink by identity: the
  same sink with another lookahead or far-end clock changes only those (`retuneOutput`), taking the
  held frames back as a rewind does and rendering them again under the new clock into a ring of the
  new size, and never resets, ends or begins the sink, so a cartridge is sent no stop and start for
  it. A real sink change is the switch below. A new lookahead still makes the ring again.
- **Switching a sink while playing does not resync the far end.** A restore queues no resync and core
  has no public one, so a sink switched in while playing gets only the registers that change after
  the switch; its far end starts with an incomplete chip until the tune writes each register.
  Re-sending a playing deck's registers is left to the cutover.
- **A take-over sends no `end` and no `begin`, so the chip model is not told again.** ASID's stop and
  start both reset the SID on the C64 and go out ahead of frames already scheduled: sent at a
  take-over they would break the outgoing tune's last moments and cut a hole. The incoming deck
  joins the sink (`SinkTap.join`), so a tune written for the other model plays on the one the run
  began with. A known limit: TeensyROM's firmware ignores the chip-type message.
- **A take-over's gate-off needs `LET_GO_MS` before the new tune, whatever the sink schedules.** A
  gate-off that cannot take a slot goes out at once, so `MixDeck` puts the new tune's first frame no
  sooner than that after it. Under a `scheduleAheadMs` of `LET_GO_MS`, a take-over asked for at once
  therefore lands late by the difference; without the delay the voices are not struck again, and the
  specs' 15 ms schedule-ahead does not show it.
- **A joined tap counts from the deliveries the sink already had.** `passedCount` and `replaceFrom`
  are relative to that number, so a rewind on the incoming deck leaves the outgoing tune's tail and
  the gate-off in the sink. A `pause` on it still resets the whole sink, tail included. The number is
  learnt at the deck's `begin`: a change logged between `join` and `begin` reads every delivery as
  still to pass and lands that far off, so set up an incoming deck (`MixDeck.dress`) before joining.
- **A held tune is paused, never stopped.** The engine's `stop()` runs the tune's init and returns to
  the top. The mix desk's `stop` is the same `pause` as its `pause`, and only the pictures differ
  (`Deck.hold`).
- **Readying asks for no register record.** A mix deck's tune comes in by `putOpened`, so whatever
  rests on the record (the hand, the rewind of a record, tapping) does nothing on it.
- **Lift every tune before setting any down.** `MixDeck.setDown` lifts whatever it displaces, so
  two decks that trade outputs or tunes one at a time lose one of them. Outputs asked in one turn
  are given together (`giveOutputs`) and a `hand-over` lifts all first. One that cannot lift them
  all (a sink that throws) is called off: nothing is emptied or ejected, and what did come off is set
  back down where it was.
- **Decided is not heard.** A command acts on what the desk has decided (`Slot`), which leads the
  sound by up to the lookahead and the sink's `scheduleAheadMs`; pictures and `heardAt` read
  `HeardDeck`, which keeps due times and adds the schedule-ahead when read. A start is heard at its
  first frame, whatever halts a deck at once. The picture's `leader` is the heard one too
  (`TempoDesk.heardLeader`). A command that changes what sounds tells both, and a
  refusal is judged on the decided side alone. A host is given the decided side by `stands`: a new
  field of the picture needs its decided answer there too, or a host acts on the tune just replaced.
- **A wake starts, then renders, then shows.** `StartDesk.run` hands each due start to its take-over
  before the decks render; the picture and `started` come last, from what has been heard. A start is
  fixed only within its lookahead and one frame of the outgoing tune, so until then a moved tempo
  moves it: its moments are made again only when `TempoDesk.revision` moves, so anything new that
  changes when a tune has to come in counts itself there or calls `StartDesk.invalidate`.
- **The first sound of a mix places its beat at now, with a number below 0.** `BeatClock.timeOf`
  answers a beat below a placed one from the old count, so placing beat 0 at the moment it falls
  gives every lead-in before it a moment from that count. The beat named for now is a hair under the
  longest lead-in, because a pace's own arithmetic can come out an ulp under it, and `align` then
  moves the first frame far into the past. Lines chosen before a placement are chosen again. "Now"
  is the one reading the start desk judges and plans that start with: placed at a later reading,
  that moment is answered from the old count, the start looks late and waits for its next line. A
  fake time that stands still between reads does not show it.
- **Silence is judged by the wake or the microtask, never inside the command that made it.** A host
  that stops every deck sends one `stop` a deck in one turn, and a start waiting on the last of them
  must be cancelled by its own `stop`, not set off by the others'. A command sends off at once only
  the start it makes itself; `StartDesk.leave` starts nothing.
- **The lead is not settled while its deck is still to come in** (`StartDesk.holdsLead`): the deck
  appointed by a first sound, or, with the mixer leading, the one a start brings a tempo with, once
  others of it have come in. Settling would pass the lead to a deck already playing, which would
  bring its own tempo over, or none. A leader that has started and then stopped passes on at once.
- **A start that brings a tempo is planned round it** (`StartDesk.chooseBringer`, `leadMs`). A leader
  that does not follow brings its tempo as its own deck comes in, which may be after others of the
  start have, so they are counted at that tempo and timed on the clock as it will be. The beat then
  moves by the whole difference (`TempoDesk.takeUp`, from `TuneTempo.line`), and a following deck
  sends itself only to the nearest beat, so one still short of its first beat is told its line again
  (`TempoDesk.keepToLine`), as it is when the bringer leaves the start. Until the beat has moved
  those decks are off the current count on purpose: a tempo moved meanwhile aims them short by the
  move still to come (`StartDesk.keepUnderWay`), never at the line itself.
- **The mix's pictures work the tempo values out again only as far as `TempoDesk.stirred` says:**
  all of them when the desk counted a change, a tune was heard to change (`HeardDeck.turns`) or the
  heard tempo moved, and only whether a deck is on the beat when frames alone were rendered, which
  is nearly every wake. A fraction handed back by a function the engine has not inlined is boxed, so
  working the rest out each time allocates for every frame. A new path that changes what a picture
  says of tempo counts itself, or is reported late, and one that sets the clock's tempo goes through
  `land`, or `hear` never reads it.
- **A following deck's due times come from the clock's map**, each from the beat its frame falls on,
  never from the last one plus an interval. A change of the map moves the frames still to render, and
  a moment worked out from a frame's length drifts off the beat.
- **Follow, ratio and hold are put on again after a move.** A tune lifted and set down can go back
  past the frame its pace was last changed on, so the desk tells it all again (`TempoDesk.moved`).
  A new way of moving a tune that misses this plays it at whatever it was told before.
- **A tempo lands at the horizon,** a lookahead ahead of now, on every deck at once, so none renders
  again. One landing sooner would turn back the due times of frames already rendered.
- **A frame that has just passed can still be taken back.** The ASID sink's `replaceFrom` judges
  what has passed by the clock, and the port releases a frame a moment after its time: a rewind or
  a take-over inside that moment withdraws the frame and never sends it again, and a start stamped
  there is still reported, with no release at its stamp. It takes a late release thread: seen with
  a port modelled 2 ms late, never on the real threads of the eight-deck spec.
- **A deck just started is settling, and the same turn can reach it again.** The engine's `play()`
  settles some microtasks later: `Deck.startAt` waits for it, `MixDeck` replaces a settling spare
  (it can take no tune), and a tune lifted then has no restore point to seed (`seedCurrent`). A new
  call into a deck is tried twice in one turn.
- **A closure anywhere in a function allocates on every call, an early return included.** V8 makes
  the captured scope on entry. A mix desk wake with nothing changed allocates nothing, which is why
  `applyOutputs` is apart from `giveOutputs`; `mix/mix-dj.allocation.spec.ts` measures it.
- **A load always schedules its own flush.** Other commands wait for the next wake when a rewind has
  already run since the sink last passed a frame (`Deck.schedule`), but a load deferred that way
  applies inside a wake, where `stop()` halts the clock and the engine's `play()` follows a wake
  later: the new tune's first frame is due late, and a host that advances without awaiting between
  wakes never gets it. The flush costs one more rewind, only for a load.
- **With repeat off, the end of the tune drops the held tail.** The engine's end resets the sink, so
  the last lookahead of frames is not heard. Decks repeat by default.
- **A ready landing is fixed outside the saved state.** The engine does not save which images are
  prepared, so a re-render would find a waiting target ready earlier than it first was. A waiting
  seek's or jump's landing frame is fixed once, when it is first seen ready, and a re-render lands
  it there.
- **A hot cue is resolved at its landing frame.** A `hot-cue` is a start, a queue, a cancel or a
  let-go by what the deck holds on the frame it lands on, never by what it held when it was sent, so
  a replay at that frame (`fixed` is always `{ at: 'frame' }` for it) resolves the same way. A
  `jump` sent for `pass-end` is the exception: it lands on its `from` frame and the engine's queue
  owns the end of the pass. A first answer is only ever the engine's (is an image held, did it take
  a change): whether a loop runs is derived again every time an entry is applied, because a command
  that lands earlier can change it.
- **The engine's queue is learnt from `tune.handOffs`.** A queued jump disappears from the engine on a
  cancel, a replace, a `setActiveLoop`, a stop and a load as well as when it lands, so only a rise in
  `handOffs`, read after each tick, is a landing: it moves the queued target to running, swaps the
  settings and reports `jump-landed`. The settings a landing carries are built when the command lands,
  never at the landing tick, which allocates nothing.
- **`setActiveLoop` drops the queued jump and a pending change, so every caller names them again.**
  A jump now that replaces the loop drops the queue on purpose; a stab (`seek` alone) and a change of
  wrap (`setActiveLoop` with the same bounds, then `queueJump` and `changeLoopAt` again) keep them.
  A new caller that sets the loop and forgets to re-queue loses a queued jump with no error.
- **A frame past the tune is refused at the deck, not the validator.** A seek, a `jump` or `hot-cue`
  target's start and a `loop-bounds` start above the bound are refused with a reason
  (`Deck.refusal`); a `targets` list drops such frames with a warning (`Deck.receive`). The bound is
  the greatest of the engine's jump ceiling (a fixed 300 s of play calls, `JUMP_CEILING_SECONDS` in
  `libs/core/src/player/tune-session.ts`), the position basis (the indexed length, else that
  ceiling) and the tune's own length. The engine clamps nothing there and replays from the start of
  the tune at a cost linear in the frame, which with the inline heavy work blocks the caller and
  with workers holds the deck (`settling`) until the replay ends. `validateInbound` is stateless and
  knows no tune, so the bound cannot live there. On an unindexed tune a cue, seek or loop start past
  about 300 s is refused with a reason that reaches a host only through a `log` plug: index the tune
  first.
- **The command log holds 256 entries, and a flood past it refuses whatever cannot fold.** An entry
  goes once the sink has passed its frame, so a sustained control stream never reaches the cap; a
  burst of more than 256 in one turn, or automation laid out ahead, does. At the cap a `speed`,
  `nudge`, `speed-jump`, `loop-wraps` or `setting` folds only into the newest entry, when it is of
  the same kind (and, for `setting`, the same setting number), not yet flushed, on the same frame,
  and neither it nor the entry is a `pass-end`: the latest value replaces it and survives.
  Sweepable commands interleaved past the cap (`speed` and `nudge` alternating, say) are refused
  like any other command, with a warning to the log plug, which a host with no `log` plug never
  sees. The command a fold replaces gets no `landed` report of its own.
- **Seeks never replay off-thread while playing.** A seek to a frame the engine holds no image for is
  declared and waited for, because a replay's landing time would depend on the worker and break
  determinism.
- **`play()` settles asynchronously, so await it.** It sets the transport only after its clock start
  resolves; a `pause()` any earlier does nothing. Every engine call that returns a promise is awaited,
  and the deck renders nothing and holds later commands until it settles.
- **A sink that holds nothing never rewinds a frame.** The real ASID sink with no `holdMs` is one:
  its `passedCount()` is its deliveries and `replaceFrom` returns it, so a command lands on the next
  frame to render and nothing is redone. A sink that reports fewer frames passed than it was handed makes the deck re-render
  frames the far end already has: duplicated on the wire, with no error. `proof/asid-sink.spec.ts`
  catches it.
- **A replay is exact from `fixed`, and from nothing else.** A `landed` event's `fixed` is
  `{ at: 'pass-end', from }` for a jump taken at the end of a pass; replayed as a frame it queues
  nothing and plays another run. Due times are exact only across stretches with no resume (`play`
  after a pause) and no catch-up skip, since both take theirs from `time.now()`; registers, values and
  frame numbers always agree. A replay sends every command ahead of its frame, so a halt landing
  ahead must drop no held frame before it.
- **Ring memory grows with lookahead and tempo, and every slot carries the crossing pool.** A slot
  holds a whole engine state, one per frame the deck can hold at the fastest tempo, plus one, and
  that state holds every image of the engine's crossing pool: 5 of about 68 KB each (two sets of
  lines, `CROSSING_RESERVE`, keeping 2 crossings each, and a free one), whether or not the deck has a
  grid. A 120 ms deck holds about 14 slots, so a few MB over the 136 KB a slot's machine and loop-entry
  images take. A ring is made off the frame path and rebuilt (a new lookahead, the tune's own rate
  changing), not grown. Two exceptions: a deck that has used `putOpened` keeps its ring from tune to
  tune and replaces it only to grow, and a deck made with `loops: false` declares no pool.
- **An opened tune's end is the deck's, not the engine's.** The engine is told of a track loop only:
  its own end resets the sink and drops the frames still held. The deck stops rendering at the end
  frame, so nothing ticks there and whatever a tick would notice is looked at in `drain`
  (`fixLandingAtEnd`). `putOpened` never calls `stop()`, which runs the outgoing tune's init;
  `loadTune` halts the sink itself, so it drops held frames as a load does.
- **A new grid keeps the ring; the crossing pool keeps its shape.** The grid and the kept live-loop
  size decide which lines the engine saves images at (`setCrossingCaptures`), and a state saved for
  the pool is only good for the shape it was made at, which used to be the lines, so every new grid
  made every slot again (29–60 ms on a heavy tune at 120 ms, on the frame path). The deck now always
  reserves the most it will ask for (`CROSSING_RESERVE` in `live-loop.ts`), so declaring any grid or
  size is lines inside a shape that never changes: no buffer or slot is allocated, and a restore point
  saved before the change stays valid. It restores the lines it was saved under along with the grid
  in `DeckState`, and the tap or `grid` command that changed them lands again from the log, which is
  how a rewind past a change plays on the same grid and frames. This is why `DeckLiveLoop` keeps no
  note of what it declared: a restore can put the pool's lines back, so the engine's own pool says
  what is declared, and declaring the same lines is a no-op there. A declaration outside the reserve
  would change the shape, and `saveState` then ignores saves with a warning rather than failing.
- **A `grid` command is a fit with no taps.** `{ kind: 'grid', grid }` goes through `Deck.setGrid`
  as a fit does, reports a `grid-fitted` with `taps: 0` (how a host tells a shared grid from a tapped
  one), and `null` clears the grid and reports nothing. It is a press and it leaves the output stage
  alone (`canReshape` takes it as a tap).
- **The grid and the tap run are saved state.** `DeckState.grid` (by reference: a load's grid and a fit
  are immutable) and the run of taps (the positions its taps marked, and how many) are in every restore
  point and both copy methods. The grid is read from there by the live looper, the gate and the picture;
  a copy kept anywhere else restores almost exactly. `tap-end` and a load empty the run.
- **A tap's mark is a first answer; its fit is not.** The mark is kept on the log entry and reused when
  a rewind applies the tap again: the history behind it (each delivered frame's due time and position,
  by `frame % 512`, outside `DeckState`) is overwritten by re-renders. The fit is made again on every
  application, because it is a function of the whole run in force and a replay's run can differ: a
  tap landing ahead of one already applied adds a mark before it, and a cached fit would set the grid
  from the shorter run. A fit that changes the grid sets it and declares the lines after the tap's own
  state changes (no ring is made again); every fit, changed or not, queues its `grid-fitted` beside
  the `landed`, which a rewind discards and makes again once.
- **A tap's mark searches only the frames before its own landing frame.** Never the held frames a
  flush is about to re-render: searching from the newest render would mark a frame the replay, which
  sees only the frames before the landing frame, never sees, and a replay at the fixed frame would
  mark another position.
- **A tap's mark replays exactly only where due times do.** The mark is the position of the latest
  frame due at or before the tap's host time, so a replay agrees across stretches with no resume
  (`play` after a pause) and no catch-up skip, the same limit as every other due time.
- **A fitted grid costs a declaration of lines inside the reserved pool shape, plus the tap's own
  rewind.** The fit allocates no image and makes no restore point again; what a grid-changing tap
  costs on the frame path is the flush that lands it (a tap is a press, so the held frames are
  rendered again) and the declaration. The portfolio's bench times it, outside this repo
  (`check.mjs`'s fitted-grid section in the shared `SIDABLIST-ROOT/bench`, wall time from the send
  to the flush): the worst grid-changing tap on the heaviest test tunes was 1.7 to 2.4 ms at a 15 ms
  lookahead (Rocks in Space Deluxe, against a 7.5 ms line) and 9 to 10 ms at 120 ms (Poranek
  Piernika, against 60 ms). A change that makes the declaration allocate or leave the reserved
  shape shows up there before the specs notice. The late frames a run of taps adds on the bench's
  heavy pair at 15 ms follow that rewind and not the fit: a `nudge` of 0 at the same moments, which
  rewinds and fits nothing, adds the same.
- **Note starts are derived from the record, and the gate reads the engine's record.** They are made
  once when the register record's own log entry applies and kept by record identity outside
  `DeckState`, because they are a pure function of a record the engine's saved state holds. A tap
  before the engine holds a record, or on a deck that is not playing, does nothing and says so once.
- **A live loop's start is found one frame past the playhead.** A wrap falls due a frame before the
  end, so a line at the playhead's own frame could never be met by a loop ending there; the search
  is for the last line at or behind `floor(position) + 1`. A start behind the playhead with no image
  held and no register record moves to the next line.
- **The loop underneath is put back before slip lands, or its count starts again.** A landing
  gives the loop running at it the lap its count is in, and a loop set after it starts from its own
  lap 0. Under a live loop the loop underneath, its queued target and its pending change stay in
  `DeckState` and reach the engine only on return; an edit to it waits. Folding into it with no
  register record to land on plays on with no loop, never replays off-thread, and sets the loop
  again as the folded frame's seek lands, so the deck's own `seek` command (whose hooks would clear
  the loop underneath) is never used for it.
- **The hand's rate source runs inside the engine's tick.** `VarispeedRateSource` is called by the
  tick before it moves the record, so it may read the hand's numbers in `DeckState` and the engine's
  snapshot and nothing else: no allocation, no engine command. The throw reaching the deck's speed
  is acted on by `DeckHand.afterTick`, between ticks and before the restore point is saved (a rate
  source or an arrival the slot does not hold replays a frame late). The rate source changes
  `DeckState` fields itself, which is why a rewind replays it exactly: every field it touches is in
  the slot.
- **Slip begins before the engine call that moves the playhead, and the hand's before
  `enterVarispeed`.** The shadow starts from the player's own position, phase and lap, and
  varispeed clears the phase (a gate-off still owed after a jump). Begun after, a touch made on the
  frame of a jump counts a frame off. A loop's departure begins before `setActiveLoop` replaces the
  loop it returns into, and its landing is marked after.
- **Slip nests one level.** A live loop or the hand begun inside a running departure keeps it and
  its count as the outer line, which resumes (the count folded through the ticks the inner ran,
  lapping the outer's own lap, else the track's) when the inner ends; a third level replaces the
  outer one; a loop begun inside a departure begins nothing. All of it is in `DeckState` as numbers.
- **The hand on a stopped record lands every command at the frontier.** The engine refuses every
  restore into a stopped player, so a command under the hand there lands a lookahead late and
  `timing.frontierLandings` counts it; a paused record in varispeed rewinds as a playing one does.
  A throw arriving on a deck that is not playing runs the engine's paused landing, which starts an
  off-thread jump and returns no promise: the deck follows it with an awaited `seek` to the
  position and settles, so a `play` sent meanwhile waits and resumes exactly there.
- **The per-frame path allocates nothing.** Preallocated typed arrays and records, no closures, no
  `for…of` over a `Map`, no `subarray`. `deck/deck.allocation.spec.ts` measures it (it needs
  `--expose-gc`, which `vitest.config.ts` gives the workers). The due time handed to the engine's
  clock callback is a fractional double V8 boxes, which the specs' budgets allow for. A running loop
  adds the `lapProgress` of each update, boxed the same way, and for a length that is not whole the
  lap phase and length it is worked out from, which the loop specs' shorter pass allows for. A
  landing the engine makes is read after the tick from `tune.handOffs` with number compares and
  builds nothing but the picture and the event it reports.
- **A setting that only shapes the output lands by shaping the held frames again, not by a rewind.**
  An offset, a hold (a release included), a coarse or fine tuning, the key and a lock change what
  the engine's output stage does to a frame, never what the tune wrote, so `Deck.reshape` drops the
  sink's frames from the landing frame (`replaceFrom`) and hands each back from what it was shaped
  from (`HeldFrames`: the register frame's state just before the engine shaped it, taken through
  `keepFrameInputs`, with the frame's number, due time and catch-up mark), under the new stage,
  through `SinkTap.redeliver`. A mute and a voice hold are not output-only (a mute zeroes the shadow
  control register and drops the voice's control writes, so a frame depends on the mute's history)
  and rewind as before. Nothing is rendered, so `timing.rewinds` and `rewoundFrames` do not rise.
- **Reshaping must reproduce the stage's one-shots exactly, and the rest of the deck must agree it
  happened.** The first frame the engine shaped under the change takes it as the engine took it, one
  setting at a time in the order they landed, so a field returning home or a hold released owes its
  one restoring write there and nowhere else; every later frame, the live engine and every restore
  point saved before the reshape take it with `setRestoringWrites(false)`, because that write has
  gone out. Doing any of these with the write armed sends a second restoring write one frame later,
  with no error and a straight run that differs only on a tune that does not write the register
  itself (the bundled tunes write all 25, so only `reshape.spec.ts`'s sparse tune shows it).
- **A restore point saved before a reshape lacks it, and a restore from one puts it back.** The
  slots from the landing frame on hold the old stage and lists, and a real rewind lands on one of
  them (the sink passes frames, and the next command lands later than the reshape did). Marking them
  unusable would land that command a lookahead late, so each slot carries the count of reshapes made
  when it was saved (`RestoreSlot.reshaped`) and `Deck.restoreFrom` applies, quietly, the later
  reshapes (`ReshapeLog`: the settings changed and the frame they landed on) whose landing frame is
  at or before the slot's. A log entry left to replay would not do: the slot is after its frame.
  Slots saved after the reshape (every frame rendered since) hold it already.
- **Only a span the settings in play never left is shaped again; any other rewinds.** `canReshape`
  refuses when a hand-off landed since the first frame (the loop's own list took over, which
  carried a whole list and arms its own one-shots), when an applied log entry on a later held frame
  can change the stage or the lists (anything but a speed, nudge, speed-jump, repeat, targets,
  capture, tap, tap-end, grid or loop-wraps), when an event or a fixed landing is queued after the
  landing frame, when a frame is not kept (a ring just rebuilt, the first frame of a run), when no
  held frame was shaped by the stage (all gate-offs), when a command has been applied on the frame
  about to render (its restoring write is pending on the live engine), when the flush holds anything
  but settings and locks landing on one frame, or when the reshape log is full. The rewind is exact
  by construction, so every refusal costs speed and nothing else; a sweep across a jump that swaps
  lists is one, and `reshape.spec.ts` plays it against a straight deck.
- **Keeping the frames is on the frame path and allocates nothing.** `renderOne` opens a record
  (`HeldFrames.open`), the engine copies its register frame into it before shaping, and the tap
  copies what it delivered (a gate-off frame, which the stage does not shape, is handed back from
  that copy). Records are sized with the restore ring and rebuilt with it. Reshaping itself is
  between ticks, in the flush, and allocates only the boxed doubles of the due times it hands the
  sink (`deck.allocation.spec.ts` allows for them).
- **A setting's number is fixed forever.** A new setting takes the next number; an old one is never
  reused or renumbered, because a recording, a stored list and `validateInbound` all mean the number.
- **Both settings lists are saved state.** `DeckState.mainSettings` and `loopSettings`, each the value
  of every setting by number, are in every restore point and both copy methods; a setting kept
  anywhere else restores almost exactly.
- **A picture's settings lists hold only what is off home.** `DeckPicture.settings.main` and `.loop`
  (null while the main ones play) list, in number order, just the settings whose value differs from
  home, so a consumer finds a setting by its number, never by its position, and reads one that is not
  listed as home.
- **A loop's own list and the main list are each complete: unnamed means home.** A jump into a target
  with settings of its own carries every field the package owns (pitch and mutes for three voices, an
  offset for every offset setting, a hold for every hold), built when the command lands; a jump with
  none, landing while a loop's own play, carries the main list back whole. A jump never goes through
  `releaseSettings`, which the end of a loop does (let-go, stop-loop, a seek, a stop, a load), so the
  main list is applied once.
- **The engine carries holds and offsets across a load, so a load writes the whole list.** At its
  landing frame it puts both lists and the engine home, with a tune or without (a `settings` can land
  on an empty deck), and at install it writes the main list over home, which also overwrites a
  `settings` that landed while the load waited. Writing only what the load names leaves the last
  tune's holds and offsets in force.
- **`flip-lock` reads `written`, not `sent`.** A lock is the opposite of what the tune wrote in the
  last frame rendered before its landing frame, before any shaping; `sent` is the package's own
  shaped output and would lock against itself.
- **A command is a press unless `Deck.refusal` lets it through.** A press is refused on a deck that is
  empty, loading or failed. These kinds of command pass with no phase check: `load`; the releases
  (`voice-hold` with `held: false`, `tap-end`, `nudge` 0, `hand-lift`, `let-go`, `stop-loop`,
  `cancel-queued`); `settings`, which is a host's panic; and the moves and switches that need no tune
  (`repeat`, `targets`, `slip`, `hand-move`). Anything else is a press. A new release that is not
  listed there is refused exactly when a host's key-up needs it, and a hold stays down; a new
  command that needs no tune joins the last group on purpose.
- **A `settings` names its list and is dropped when that list is not in play on its landing frame.**
  `landed` then carries `dropped: true` and no `settingsIn`. It is never applied to the other list,
  however a host a frame behind saw the loop; `setting` and `flip-lock` have no name and go to the list
  in play on their landing frame, reporting it as `settingsIn`.
- **`voice-hold` is the engine's and is never carried.** The engine inverts the voice's latched mute
  while it is held and keeps the hold in its own saved state. It is in no settings list, no jump's
  settings and no picture, and a load releases it.

## When a change here ripples

- **Changed a message's shape (`messages/commands.ts`, `messages/reports.ts`)?** The validation rule for
  that kind, the sample in `testing/samples.ts` and the browser adapter all read the same shape; a
  field one of them misses compiles in the adapter and then fails at the boundary or drops silently
  across `postMessage`. Update `messages/validate.ts`, run `messages/validate.spec.ts` and
  `messages/round-trip.spec.ts`, and update the adapter (`src/browser/carry.ts`). Detail:
  [`src/messages/validate.ts`](./src/messages/validate.ts)
- **Changed the setting table (`messages/setting-table.ts`: numbers, fields or ranges)?** It changes
  what a recording means and what `validateInbound` refuses, and `deck/settings.ts` builds every list,
  engine call and carried jump from it. Run `messages/setting-table.spec.ts`, the validate and
  round-trip specs, and the whole dj suite. Detail:
  [`src/messages/setting-table.ts`](./src/messages/setting-table.ts)
- **Changed how a command lands, or a field the deck keeps that decides frames (`deck/deck.ts`,
  `deck/deck-state.ts`, `deck/command-log.ts`, `deck/loops.ts`, `deck/settings.ts`, `deck/hand.ts`,
  `deck/slip.ts`, `deck/live-loop.ts`, `deck/reshape.ts`, `deck/restore-ring.ts`,
  `deck/sink-tap.ts`)?** The rewind, and the reshape of held frames a setting that only shapes the
  output takes instead, must still give exactly the frames a deck that ran straight gives, due times
  and frame numbers included. Run `deck/rewind.spec.ts` and `deck/reshape.spec.ts` (each plays the
  two decks against each other; the reshape ones on a tune that writes little, which shows a
  restoring write the bundled tunes hide) and `deck/deck.spec.ts`, and `deck/deck.allocation.spec.ts`
  for what the frame path allocates and the budget a reshape keeps to. A new stage-affecting kind of
  command or engine event that can land inside held frames joins the refusals in `Deck.canReshape`.
  Detail: [`src/deck/deck.ts`](./src/deck/deck.ts)

- **Changed what a tap marks or fits (`deck/deck.ts`'s tap path, the run in `deck/deck-state.ts`)?**
  `fitBeatGrid` reads a mark as a position on the register record's entry basis, against `noteStarts`
  of the same record, and a grid change only declares lines inside the crossing pool's reserved
  shape (a declaration outside it would make every saved state unusable); a mark on another basis fits
  a grid from nothing, or a wrong one, with no error. Run `deck/taps.spec.ts`, `deck/rewind.spec.ts`,
  `proof/determinism.spec.ts` and `libs/analysis`'s `beat-grid.spec.ts`. Detail:
  [`libs/analysis/AGENTS.md`](../analysis/AGENTS.md)

- **Changed what a deck delivers: a landing rule, `fixed`, the `landed` event, the sink tap, or how
  the deck reads a sink's `passedCount` and `replaceFrom` (`deck/`, `testing/holding-sink.ts`)?**
  Unit specs can stay green while a deck stops matching a bare engine, a replay of its own run, or
  the real ASID sink, and those fail by frame and register. Run the whole package's tests, `proof/`
  included. Detail: [`src/proof/determinism.spec.ts`](./src/proof/determinism.spec.ts)
- **Changed `libs/asid`'s sink (`passedCount`, `replaceFrom`, `deliver`, `deliverNow`, `reset`,
  `end`, `holdMs` or `capabilities.scheduleAheadMs`)?** A deck's rewind and a take-over's join rest
  on those counts (a `replaceFrom` past the end answers with the deliveries so far), and the mix
  desk silences a device with `reset`, `deliverNow` and `end` and times what is heard by the
  schedule-ahead. The specs take `@sidablist/asid` built: build it, then run
  `pnpm --filter @sidablist/dj test`. Detail: [`src/proof/asid-sink.spec.ts`](./src/proof/asid-sink.spec.ts)
  and [`src/mix/mix-dj.spec.ts`](./src/mix/mix-dj.spec.ts)
- **Changed the beat map of `libs/clock` (`beatAt`, `timeOf`, what a tempo change or a placed beat
  keeps) or what `createAsidSink`'s `holdMs` holds?** A following deck's due times and a start's
  moment are read from the map, and take-overs and rewinds take frames back from the sink; off by a
  frame, only the real-time and mix specs show it. Build both, then run
  `pnpm --filter @sidablist/dj test`. Detail:
  [`libs/clock/AGENTS.md`](../clock/AGENTS.md)
- **Changed a type a host implements or switches over (`Dj`, `DjPlugs`, `DjInbound`, `DjReport`,
  `DeckOutput`, `DeckPicture`, or the mix desk's `MixDj`, `MixDjPlugs`, `MixCommand`, `MixPicture`,
  `Heard`)?** `mixReport` carries more than the picture, so a host tells them apart by `kind`.
  Hosts live outside this repo too, so a member added to one of the plain desk's types
  breaks their build with nothing failing here: what only the mix needs goes in the mix's own types.
  A `MixCommand` change also needs its rule in `validate.ts`, which refuses unknown fields; run
  `mix/validate.spec.ts`. The browser adapter carries the plain desk only. Detail:
  [`src/plugs.ts`](./src/plugs.ts)

- **Changed `DjPlugs`, `Wake`, `DeckOutput`, a command or the report shapes (`DeckUpdate`, `loaded`,
  `load-failed`)?** `apps/playback` builds the desk on those plugs, sends it commands, reads each
  `update`'s `position` and stops on `load-failed`, so a changed shape breaks it with no compile
  error where a field is only read. Run `pnpm --filter @live-sid/playback test`. Detail:
  [`apps/playback/AGENTS.md`](../../apps/playback/AGENTS.md).
- **Changed what a `MixCommand` does, or what `MixPicture`, `MixStarted`, `heardAt` or `stands`
  says?** `apps/playback`'s engine drives the mix desk and builds everything the app shows from those,
  so a field that keeps its type and changes its meaning compiles and reports the wrong deck, place
  or state. Build this package, then run `pnpm --filter @live-sid/playback test`. Detail:
  [`apps/playback/AGENTS.md`](../../apps/playback/AGENTS.md).
- **Changed `openTune` or `OpenedTune` (`open-tune.ts`)?** `apps/playback` opens tunes on a worker
  thread and posts the result to the thread that plays, so a class instance, a function or a shared
  buffer in it compiles and breaks at run time. Keep it plain data, build, and run
  `pnpm --filter @live-sid/playback test`. Detail:
  [`apps/playback/AGENTS.md`](../../apps/playback/AGENTS.md).

## Commands

```
pnpm --filter @sidablist/dj build
pnpm --filter @sidablist/dj test
pnpm --filter @sidablist/dj typecheck
node libs/dj/scripts/bench-open.mjs [<folder of .sid files>] [--limit 500]
```

The tests and the typecheck take `@sidablist/node-midi` built (`pnpm --filter @sidablist/node-midi
build`), for the real-time spec. A spec timed on the real clock is named `*.realtime.spec.ts`:
`vitest.config.ts` runs those after the others, which would otherwise make them late.

`bench-open.mjs` times today's `load` over a playing tune against readying and starting an opened
one, on the deck's thread. Re-run it after changing `load`, `putOpened` or the take-over. Figures in
milliseconds at the 50th / 90th / 99th percentile, on a Ryzen 9 3900X, Windows 11, Node 24:

| Tunes                                  | `load`         | Opened         |
| -------------------------------------- | -------------- | -------------- |
| Bundled, 100 loads                     | 4.5 / 8 / 11   | 0.85 / 2 / 8.5 |
| 500 of HVSC (474 timed, 26 not opened) | 2.3 / 4.8 / 16 | 0.62 / 2 / 11  |

`proof/eight-decks.realtime.spec.ts` prints its figures on each run. On the same machine, over
about 25 s with its priority raised: about 15,100 releases, none more than 5 ms late (the worst 0.5
to 4.8 ms), the longest wake 7 to 11 ms, and all 38 starts heard, each released within 1 ms of its
line.

## Further reading

- [`AGENTS.md`](../../AGENTS.md) — the root map and the invariants no single library owns.
- [`libs/core/AGENTS.md`](../core/AGENTS.md) — the engine this package drives, and the edge for what
  changing it costs here.
- [`libs/analysis/AGENTS.md`](../analysis/AGENTS.md) — the frame arithmetic and recording this package
  builds on.

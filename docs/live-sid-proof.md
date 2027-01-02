# Live SID proof runbook

The manual proof that Live SID plays a tune on the operator's TeensyROM without breaks: the timing
proof, numbers first and then by ear, and the packaged-build check. Nothing here runs in CI. CI timing
says nothing about the machine a performance runs on.

Follow this when a change touches playback's timing, the release thread, the ASID sink's scheduling or
the packaging, and whenever a tune has sounded wrong on hardware. It is not for a routine edit.

## What the numbers mean

These definitions match the code. If the late-frame line moves, the code and this section move
together; see the co-change edge in [`apps/playback/AGENTS.md`](../apps/playback/AGENTS.md).

- **Late frame**: a frame the port released more than `LATE_AFTER_MS` (5 ms) after its own moment.
  The release is measured at the port, which is what reaches the chip. The 5 ms line is a
  measurement, not an ear-validated constant: the listening in this proof is what decides it.
- **Jitter** and **worst gap**: core's clock statistics over the gaps between releases. Worst gap is
  the largest of those gaps.
- **Drift**: how far the latest release's lateness sits above the lowest seen in the run.

The Developer panel shows these four numbers as Late frames, Jitter, Worst gap and Drift.

## Before you start

Build the packages once, from the repository root. The probe in the failure procedure runs from the
built output.

```
pnpm install
pnpm build
```

## Procedure 1: the timing proof

1. Start Live SID with `pnpm dev`, or launch the packaged build (procedure 2).
2. Open Settings, go to Developer, and turn Dev Mode on. The Developer panel appears.
3. Switch on the TeensyROM's output in the device list. It should show Available. In-use means
   another program holds the output; missing means it is not connected.
4. In the device's details, set the clock and the chip to the machine's: PAL or NTSC, and 6581 or 8580.
5. Press Test.
6. Watch the Developer panel for 60 seconds and record the four numbers.
7. Turn Busy UI on in the Developer panel for 60 seconds, and record the four numbers again. Busy UI
   holds the renderer's thread on purpose, so this run is the load the proof must survive.
8. Listen throughout all four steps (voice 1, voice 2, voice 3, then the filter) for breaks, stutter
   or tempo wobble.

### Pass criteria

- Late frames stay at 0 with Busy UI on.
- Jitter and worst gap stay steady between the two runs.
- The tune sounds unbroken across all four steps.

The numbers come first. A run whose numbers fail has failed, whatever it sounds like. The ear is the
final check: a run whose numbers pass still fails if the tune breaks, stutters or wobbles.

### How to read a failure

Late frames, or jitter and worst gap that move, can come from the port or from playback. Separate
them with the probe. It sends 50 Hz packets through a real port alone, with no playback in the path,
and prints how late each release came:

```
pnpm --filter @sidablist/node-midi build
node libs/node-midi/scripts/probe.mjs --output "<name>"
```

Use the output's name exactly as the device list shows it; without a match the probe prints the names
it can see. If the probe is itself late, the port or the machine is the cause. If the probe is clean
and playback is late, the fault is in playback's scheduling.

## Procedure 2: the packaged build

Build the installer with `pnpm build` and `pnpm --filter @live-sid/desktop package`. It is written to
`apps/desktop/release/`. Tagged releases and manual runs of the installers workflow also upload it as
an artifact.

1. Run the Windows setup program. Windows warns that the installer is unsigned. Allow it to run.
2. Run Live SID, set up the TeensyROM and press Test.
3. Confirm the tune plays through all four steps.
4. Close Live SID, then confirm the output is released: another program can open the TeensyROM's MIDI
   output.

Pass: the tune plays and closing the app releases the output.

## Native-frame fallback on Linux

On a Linux window manager where the window buttons misbehave (the Raspberry Pi's included), start Live
SID with `--native-frame`, or set `LIVE_SID_NATIVE_FRAME=1` once in a launcher or profile. The OS then
draws the title bar.

```
LIVE_SID_NATIVE_FRAME=1 pnpm dev
```

## What to record

One record per session:

- Date, and the machine (CPU, operating system).
- The build: the commit for `pnpm dev`, or the installer's file name for the packaged build.
- The TeensyROM's output name, and the clock and chip set on the device.
- Run 1, Busy UI off: late frames, jitter, worst gap and drift.
- Run 2, Busy UI on: the same four numbers.
- The probe's output, if it was run.
- The listening verdict, and where any break, stutter or wobble was heard: which step, and when.
- The packaged check: pass or fail, the installer's name, and what the output did on close.

## Eight decks under a busy screen

Late frames, launches on their line and a screen that keeps drawing with eight decks at once are
measured on fake outputs by a tool of its own: [`live-sid-session-performance.md`](./live-sid-session-performance.md).
Follow it when a change touches playback's timing, Session View's grid or anything redrawn while
decks play.

## The Browser on all of HVSC

How fast the Browser answers on the whole collection, and that reading it does not make a frame late,
is measured by its own procedure: [`live-sid-browser-performance.md`](./live-sid-browser-performance.md).
Follow it when a change touches the collection's queries, the reader, or the Browser's tree and table.

# Eight decks under a busy screen

Whether playback stays on time with eight decks at once and the screen kept as busy as a DJ can make
it: no late frame, every launch on its line and no stutter. Nothing here runs in CI. Follow it when a
change touches playback's timing or threads, Session View's grid, or anything redrawn while decks
play. The Browser has [its own](./live-sid-browser-performance.md).

**On the machine below the third bar is not met.** No frame was late and no launch was off its line,
but the longest gap between drawn frames is over 50 ms: see [Results](#results).

## Procedure

1. `pnpm build`.
2. With HVSC's tunes: `node apps/desktop/tooling/measure-session.mjs --tunes <folder>`, where the
   folder is HVSC's `C64Music` or holds its `MUSICIANS`.
3. With made tunes: the same without `--tunes`.

Each run takes about six and a half minutes and prints one JSON report; `--minutes` shortens the
measured part. It exits 1 when a bar is missed and 2 when it cannot run. It needs a display that is
on. The window is drawn whatever covers it and takes neither the keyboard nor the mouse, so the
machine can be worked on with the pointer kept off it, but what else runs is part of the figures.

### What it does

The tool launches the built app itself, unpackaged, where fake MIDI outputs are honored: a throwaway
profile, eight outputs, eight devices switched on and the window filling the screen's work area. The
release threads and the clock are real. It stops at once if playback could not raise its priority.

It fills eight decks by 40 rows through `__liveSidDev.session`, every row with two heavy tunes, two
whose repeat or end no scan finds and four ordinary ones, adds a second track to the first deck and
widens all tracks to 340 px, so that the grid scrolls both ways. The decks play for 5 s, the timing is
reset, and then in turn until the time is up it:

- spins the wheel down, up, right and left, 24 notches of 100 px each;
- launches a row, and another after the BPM;
- selects the clips of two decks, drags them to another row and undoes it;
- drags the BPM up and down;
- opens the menus of a clip, a track and a deck;
- drags a track to another deck and back;
- and once, two fifths of the way in, places one more tune, which is scanned while all of it goes on.

The pointer and the wheel are Playwright's, through the debugging protocol. The pointer reaches a
place 60 ms before it presses it, and holds 60 ms before it lets go.

### Bars

| Figure                         | Bar                                     |
| ------------------------------ | --------------------------------------- |
| `lateFrames`                   | 0                                       |
| `worstLaunchFrames`            | at most 1, over at least 100 `launches` |
| Longest gap between two frames | 50 ms, compared in whole milliseconds   |

A late frame is one released more than 5 ms after its moment
([`live-sid-proof.md`](./live-sid-proof.md)). A gap is between two animation frames of the page. The
report also records, with no bar: `cores` (each open output has a release thread that waits by
spinning), `worstGapMs`, `jitterMs`, the median drawn gap, processor and memory of playback and the
page, the machine and the tunes. Its `suspects` say what the screen was doing when a figure grew.

## The machine

AMD Ryzen 9 3900X (12 cores, 24 threads), 64 GB, Windows 11 Pro 10.0.26300, Node 24.23, Electron
45.8. A 100 Hz display, the window 2752 x 1104 at 125% scale, so a frame is 10 ms. It is a working
machine: OBS and Ableton Live were running.

## Results

Measured 2027-01-01, two runs of five minutes with HVSC #82 and two with made tunes, one after
another, on the code as it stands with this document. In every run all eight decks played through
every second of it, and each action took effect: in a run, 13 or 14 scrolls, 25 to 27 row launches,
12 to 14 drags of clips, 12 or 13 of a track and of the BPM, and 36 to 39 menus.

### Bars

| Figure                         |      HVSC 1 |      HVSC 2 |      Made 1 |      Made 2 |
| ------------------------------ | ----------: | ----------: | ----------: | ----------: |
| Late frames                    |           0 |           0 |           0 |           0 |
| Worst launch, frames (of n)    |  0.00 (216) |  0.02 (216) |  0.03 (200) |  0.01 (192) |
| Longest gap between frames, ms |      **70** |    **70.1** |    **70.2** |      **90** |
| Gaps over 50 ms, of frames     | 10 / 27,774 | 18 / 27,648 | 40 / 26,086 | 48 / 25,618 |

The first two bars are met in every run and **the third in none.**

### Recorded, with no bar

| Figure                                     |    HVSC 1 |    HVSC 2 |    Made 1 |    Made 2 |
| ------------------------------------------ | --------: | --------: | --------: | --------: |
| `cores`, median / max                      | 0.8 / 2.2 | 0.9 / 2.2 | 0.8 / 2.2 | 0.9 / 2.1 |
| `worstGapMs`                               |      29.7 |      28.8 |      26.5 |      26.5 |
| `jitterMs`                                 |      2.50 |      2.50 |      1.83 |      1.84 |
| Median drawn gap, ms                       |        10 |        10 |        10 |        10 |
| Playback processor, % mean / max           | 3.7 / 4.7 | 3.7 / 4.9 | 4.0 / 7.2 | 4.0 / 7.2 |
| Playback memory, MB max                    |       240 |       235 |       247 |       243 |
| Page processor, % mean / max               | 3.2 / 4.3 | 3.3 / 4.3 | 3.9 / 4.7 | 3.9 / 4.8 |
| Page memory, MB max                        |       435 |       417 |       547 |       526 |
| Scanning the first 12 tunes, s             |        51 |        52 |        13 |        13 |
| Seconds of the five minutes spent scanning |         1 |         2 |        56 |        57 |

Processor figures are shares of the whole machine: 4.2% is one thread. The made tune scanned while
measuring is heavy and never repeats, so those runs had a scan beside playback for nearly a minute;
HVSC's was done in a second or two.

The tunes of the HVSC runs, under `MUSICIANS`: heavy, `Tel_Kees/Funkey` and
`Hubbard_Rob/Last_V8_C128_version`; no repeat or end found, `Hubbard_Rob/Commando` and
`Monty_on_the_Run`; ordinary, `Hubbard_Rob/Delta`, `Sanxion`, `Crazy_Comets` and
`Thing_on_a_Spring`, `Daglish_Ben/Last_Ninja` and `Trap`, `Galway_Martin/Parallax` and
`Gray_Matt/Driller`; scanned while measuring, `Galway_Martin/Wizball`.

## Finding a cause

For a late frame or a launch off its line, in this order:

1. **Something long on playback's thread.** Run with `--inspect` and take a CPU profile over the
   inspector on 9230.
2. **Too much heavy work beside it.** Run with `--no-scan`. If that cures it, the thread limit in
   `apps/playback/src/work/work-pool.ts` is wrong for the machine.
3. **The machine itself.** `node libs/node-midi/scripts/probe.mjs`, alone.

For a stutter on screen, take a performance trace of the page. The report's `longestFrames` says
whether a long frame was spent in script or in style and layout. What the stutters here turned out to
be is below.

## What was found, and what was done

Playback needed nothing. The screen did: at first the longest gap was 110 to 160 ms, and with eight
decks playing and nothing touched the page fell from 100 frames a second to 25 within a minute.

- **The output light piled up animations.** It restarted its flash by changing which animation ran,
  some 60 times a second while decks play. Each one stayed in the page until collected, and every
  style recalculation walked them all: from 2 ms to 20 ms in a minute. It winds one animation back
  now.
- **The grid's focus ring restyled every clip.** `:focus-within` on the scroller reached every place
  drawn whenever focus entered or left the grid, two recalculations of 20 ms in one drop. The ringed
  places say it themselves.
- **A clip's progress bar recomposited the window.** Its fill moved by a transform, and each frame of
  that had Chromium redo the compositing of the whole window, 13 ms. It grows by its width, 1.4 ms.
- **Each row was a stacking context.** The rows' ends stick, and every row painted after a sticking
  element in another stacking context was given a layer of its own: 78 layers and 12 ms a redraw, 42
  and 5 ms without `contain: layout` on the row.
- **A scroll could move every row of the grid.** Rows are reused, and handing freed elements to
  entering rows in another order had Svelte move all 17 instead of 3: a 35 ms layout on the first
  scroll back up. They are handed on in the order they were drawn.
- **The cells are contained** (`contain: size layout paint`), which took a scrolled frame's work from
  35 ms to 25 ms.
- **Two things were made cheaper to draw:** the cut beside a bar's mark is a clip path and no longer
  a mask, and the waiting flash and blink no longer animate `opacity`, which gave each its own layer.

### What is left, and what was tried

The gaps over 50 ms that remain are of 60 to 70 ms, with one of 90: on a display that draws every
10 ms, one or two frames more than the bar. Most come while the wheel is spun, some with a menu, a
drop or a launch.

- **A notch of the wheel** brings two rows in: 18 clips to restyle, lay out, paint and rasterize. The
  page's thread takes about 30 ms of that and the GPU process 15 ms more, and a few frames in a
  thousand miss. It happened at every rate tried, from 18 notches a second up.
- **Smooth scrolling is no better.** A scroll gesture synthesized at 4,000 px/s, which the compositor
  animates frame by frame, drew half as many frames, 23 of 550 of them over 55 ms.
- **A menu or a drop** is 25 to 45 ms of the page's own thread, plus the frame after it.
- Tried, and they stayed: the rows' ends not sticking, other containment, no box shadows, and fewer
  rounded corners, which is a change of design besides.
- One sticking column for every row's end was built and taken out: the accessibility check refuses
  it, as a grid's row header must be inside its row.
- Not tried: drawing a clip with fewer elements, and raising the priority of the page or the GPU
  process.

## What these numbers do not show

- **The outputs are fakes.** How a real MIDI driver and a real C64 behave with many outputs at once
  is not measured here, and neither is a real TeensyROM's receiving. The release threads, the clock
  and the late line are the real ones.
- **One machine, working.** OBS and Ableton Live were running, and drawing on the same GPU.
- **The pointer is synthesized.** The wheel's notches arrive through the debugging protocol, without
  Chromium's smooth scrolling.
- **Paint and presentation are not timed.** A gap is between animation frames as the page's thread
  sees them.
- **Made tunes are not music.** Their heavy ones spin in a loop for about the 1 ms a play call that
  HVSC's heaviest take.

# The Browser on all of HVSC

How fast the Browser answers on the whole High Voltage SID Collection (HVSC #86, 61,722 files), and
whether reading it makes a frame late. Nothing here runs in CI and HVSC is never committed. Follow it
when a change touches the collection's queries or indexes (`apps/storage/src/index/`), the reader, the
Browser's controller (`apps/ui/src/browser/collection-view.svelte.ts`) or the virtualised tree and grid.

The bar is 50 ms for every interaction, and no late frame while the collection is read. The numbers
below are from one session on one machine; the last section lists what they do not show.

## Procedure

1. **Extract the collection** into a scratch folder outside the repository:
   `"C:\Program Files\7-Zip\7z.exe" x HVSC_86-all-of-them.rar -o<scratch>`. The collection is
   `<scratch>/C64Music`.
2. **Start the app** with `node .claude/skills/dev-app/scripts/start.mjs`. A run that must not touch
   anyone's saved settings starts its own with a user-data folder of its own, a seeded device on a
   fake MIDI output, and Developer mode turned on in Settings:

   ```
   LIVE_SID_USER_DATA=<scratch>/userdata
   LIVE_SID_SEED=<scratch>/seed.json     # { "devices": [{ "id": "teensy", "output": "TeensyROM MIDI",
                                         #   "name": "TeensyROM MIDI", "type": null, "clock": "pal",
                                         #   "chips": ["6581"], "on": true }] }
   LIVE_SID_FAKE_MIDI='{"outputs":[{"name":"TeensyROM MIDI"}]}'
   ```

   Keep the window restored and uncovered: a minimized window is drawn about once a second and
   nothing in it can be timed. The script refuses to run below 20 frames a second.

3. **Start the player on a fixture tune.** Put one tune in a folder of its own, add the folder, select
   the tune in the Browser and press Play in the Developer panel. Use a long tune (23 minutes here), and
   one that is **not in HVSC**: copy a file out of the collection and change a byte of its title. A
   fixture that duplicates a tune of the collection changes how the Browser pages the whole collection
   (see the last section).
4. **Add the collection** from the page, without the OS dialog, through the development hook:
   `__liveSidDev.addFolder('<scratch>/C64Music')` (Playwright's `page.evaluate`, over port 9222).
5. **Watch playback through the read.** Sample `node .claude/skills/dev-app/scripts/timing.mjs` every
   couple of seconds until the source reports `watching`, and record the last `lateFrames`, `jitterMs`
   and `worstGapMs`. `lateFrames` counts since the tune started, so start the tune fresh.
6. **Time the Browser mid-read**, a minute or two after step 4:
   `node apps/desktop/tooling/measure-browser.mjs --runs 1`.
7. **Time it after the read:** `node apps/desktop/tooling/measure-browser.mjs --runs 5`.
8. **Time the storage queries**, with no app running: `pnpm build`, then
   `node apps/storage/scripts/bench-collection.mjs <scratch>/C64Music`.
9. **Clean up.** Remove the scratch sources (`__liveSidDev.removeSource(id)`; removing 61,722 places
   keeps storage busy for several minutes), stop the app if you started it, delete the scratch folder.

### What `measure-browser.mjs` measures

It attaches over CDP, adds nothing to the app, and times each interaction inside the page with
`performance.now()` and a `MutationObserver`, from the input event to the moment the table's visible
area is covered by rows that hold their data (no placeholder, no gap), layout included and the paint
not. `--runs N` repeats each; `--only select,sort,jump,scroll` runs some; `--source` names the
collection's source. It prints one JSON report with the worst and median ms per interaction and exits 1
when any is over 50 ms or never rendered.

| Interaction | What is done                                                                                                            |
| ----------- | ----------------------------------------------------------------------------------------------------------------------- |
| select      | every Browse root, the largest child of Composers, Covers > Depeche Mode, Chip > 6581 (each parent opened, then closed) |
| sort        | every visible column of the source's node, ascending and descending                                                     |
| scroll      | wheel flings of 3,000, 12,000, 60,000, -30,000 and 240,000 px; the worst scroll event to its rows rendered              |
| jump        | End, Home, and a `scrollTop` set to the middle of the list (61,722 rows)                                                |

The window drew 10 rows. A list that grows while it is read has no fixed end: End is the end at the key
press.

## The machine

AMD Ryzen 9 3900X (12 cores, 24 threads), 64 GB, Windows 11 Pro 10.0.26300, Node 24.23, Electron 45.8,
the disk 99% full. It is a working machine: OBS, Ableton Live and Traktor were running throughout, and
other programs were busy during the runs. That is the load playback had to survive.

## Results

### Storage queries (`bench-collection.mjs`, 61,722 places, read in 383 s)

Worst ms per kind of query, over a link, so the structured clone is in the time:

| Query         | Calls | Worst ms |
| ------------- | ----: | -------: |
| `tree(null)`  |     1 |      5.9 |
| `tree(root)`  |     6 |     33.2 |
| `tree(node)`  | 4,056 |      2.1 |
| `rows(first)` |   364 |     20.1 |
| `rows(last)`  |   364 |     26.1 |
| `rows(jump)`  |   728 |     28.8 |
| `subtunes`    |   511 |      1.6 |

Every kind is under the 50 ms budget.

### The Browser, after the read (`--runs 5`)

| Interaction                  | Samples | Median ms | Worst ms | Worst case                |
| ---------------------------- | ------: | --------: | -------: | ------------------------- |
| select                       |      61 |      20.8 |     30.5 | C64Music                  |
| sort (11 columns, both ways) |     110 |      18.8 |     26.4 | Original artist ascending |
| scroll (flings)              |       5 |      10.4 |     17.2 | 240,000 px                |
| jump, End                    |       5 |       5.1 |     28.6 |                           |
| jump, Home                   |      10 |       7.0 |     20.7 |                           |
| jump, middle                 |       5 |       8.1 |     31.2 | `scrollTop` 802,268       |

Every interaction is under 50 ms.

### The Browser, mid-read (`--runs 1`, from 19,000 files read)

| Interaction  | Median ms | Worst ms |
| ------------ | --------: | -------: |
| select       |     133.1 |    181.4 |
| sort         |     103.4 |    222.0 |
| scroll       |      32.9 |    143.3 |
| jump, End    |      31.1 |     31.1 |
| jump, Home   |      10.8 |     10.8 |
| jump, middle |      42.4 |     42.4 |

**Mid-read, select and sort miss the bar by a wide margin, and a scroll fling does once in a while.**
Each of them asks storage for a page while storage is writing, and storage runs below normal priority
(below). This run is one run, taken before the page ahead of a scroll was widened from half a page to a
whole one, so its scroll numbers are not the final code's; it was not repeated.

### Late frames while the collection is read

The fixture tune played through each full read, on a fake TeensyROM output. A full read takes 6 to 10
minutes here.

| Storage priority | Read alone / measured | Late frames | Worst gap |
| ---------------- | --------------------- | ----------: | --------: |
| normal           | alone                 |         366 |   28.9 ms |
| normal           | alone, profiler on    |         853 |   99.5 ms |
| below normal     | alone                 |           4 |   15.1 ms |
| below normal     | measured mid-read     |           2 |   15.0 ms |
| below normal     | measured mid-read     |           8 |   18.8 ms |

**The late-frame count did not reach 0.** Lowering storage's priority took hundreds of late frames
to a handful, with no gap between releases over 19 ms; it did not take them to none. A fourth run had
the priority changed while it ran, and is left out.

Playback's own constants (`LOOKAHEAD_MS`, `SCHEDULE_AHEAD_MS`, `LATE_AFTER_MS`) were not touched.

## What was found, and what was done

- **Every change to the app's snapshot re-asked and rebuilt the whole Browse tree and the table's
  pages.** The collection view read its enabled flag, revision and library through callbacks that read
  the snapshot, which core replaces on each change, such as selecting a row. So each selection (and End
  and Home select the row they land on) asked storage for every opened node again and rebuilt every tree
  row, about 80 ms per refresh with Composers open. The view now holds those three as deriveds, which
  wake it only when the answer changes. End and Home went from 160 to 200 ms to under 30 ms.
- **The grid rebuilt a cell when its page landed.** A placeholder and a filled cell were different
  elements, so a page arriving tore down and rebuilt every cell on screen (1,831 DOM changes, 589 now).
  They are one element now.
- **A fling met every page cold.** The view asks for the page beyond the edge the scroll is heading to,
  so it is there when the scroll gets to it. The 240,000 px fling went from 63 ms to 17 ms.
- **Storage ran at normal priority while it read,** and a full read of HVSC made hundreds of frames
  late. It starts below normal priority now (`apps/storage/src/process.ts`).

## What these numbers do not show

- **The late-frame count is not 0** (above), and a few frames is not what the bar asks. What causes the
  rest is not known: a spinning CPU load of eight processes, a storm of 250 concurrent `stat` calls and
  a full-speed SQLite write loop, run beside playback at normal priority, each made none late.
- **Reading is slower for the Browser.** Mid-read select and sort take 100 ms and more. Raising storage's
  priority would likely bring them down and bring the late frames back; no run proved the exchange.
- **A duplicate tune slows deep pages.** With one tune of the collection also in another source (the
  first fixture was a copy of three HVSC files), storage can no longer treat places as tunes, and a page
  deep in the list costs about 75 ms (offset 30,800 of 61,722, title ascending) instead of about 10 ms.
  The bench's collection has no duplicates and does not see it.
- **Paint is not timed.** The time stops when the rows are laid out, and one frame's compositing is
  after it.
- **Mid-read is one run, and the numbers move between runs**: the same interaction measured twice on
  this machine differed by a factor of two now and then, which is why the table reports the median
  beside the worst.

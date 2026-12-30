# The Browser on all of HVSC

How fast the Browser answers on the whole High Voltage SID Collection (HVSC #86, 61,722 files), and
whether reading it makes a frame late. Nothing here runs in CI and HVSC is never committed. Follow it
when a change touches the collection's queries or indexes (`apps/storage/src/index/`), search
(`apps/storage/src/search/`), removal, the reader, the Browser's controller (`apps/ui/src/browser/collection-view.svelte.ts`) or the virtualised tree and grid.

The bar is 50 ms for every interaction once a folder has been read, and no late frame while it is
read. Mid-read times over 50 ms are accepted (R10, 2026-12-29). The numbers below are from one session
on one machine; the last section lists what they do not show.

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
   and `worstGapMs`. `lateFrames` counts since the tune started, so start the tune fresh. Take a
   **control** first: the same tune alone for as long as a read lasts, with no collection added. The
   machine's own late frames are the floor the read is judged against.
6. **Time the Browser mid-read**, a minute or two after step 4:
   `node apps/desktop/tooling/measure-browser.mjs --runs 3`. It takes some three minutes, so it
   spans about 10,000 to 50,000 files read; take the count from the report's `reading`.
7. **Time it after the read:** `node apps/desktop/tooling/measure-browser.mjs --runs 5`.
8. **Time the storage queries**, with no app running: `pnpm build`, then
   `node apps/storage/scripts/bench-collection.mjs <scratch>/C64Music`.
9. **Clean up.** Every run needs a user-data folder of its own, and the read leaves a database of
   about 300 MB in it: delete it. Remove the scratch sources (`__liveSidDev.removeSource(id)`;
   61,722 places go in one to two seconds, alone or beside a small folder), stop the app if you started it,
   delete the scratch folder.

### What `measure-browser.mjs` measures

It attaches over CDP, adds nothing to the app, and times each interaction inside the page with
`performance.now()` and a `MutationObserver`, from the input event to the moment the table's visible
area is covered by rows that hold their data (no placeholder, no gap), layout included and the paint
not. `--runs N` repeats each (a scroll run is the five flings, so five samples a run); `--only
select,sort,jump,scroll,search` runs some; `--source` names the collection's source. It prints one JSON
report with the worst and median ms per interaction and exits 1 when any is over 50 ms or never rendered.
`search` runs only when `--only` names it, needs no source and never sets the exit code (see
[Search and removal](#search-and-removal-on-all-of-hvsc)).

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

### Storage queries (`bench-collection.mjs`, 61,722 places, read in 383 s; not repeated after the count change, which no query uses)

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

In that run every kind is under the 50 ms budget. Run again in the second session of
[Search and removal](#search-and-removal-on-all-of-hvsc), on a busy machine (read in 639 s), three kinds
were over it: `tree(root)` 57.6 ms, `rows(last)` 51.3 ms and `rows(jump)` 50.8 ms. Those queries, timed
in turn with the code from before that session's change, differed by at most 1.3 ms.

### The Browser, after the read (`--runs 5`), with the queries in the worker

The collection at hand has 59,886 files, not #86's 61,722. Measured after the query worker was added.

| Interaction                  | Samples | Median ms | Worst ms | Worst case                 |
| ---------------------------- | ------: | --------: | -------: | -------------------------- |
| select                       |      51 |      14.3 |     22.3 | Composers                  |
| sort (11 columns, both ways) |     110 |      12.3 |     16.7 | Original artist descending |
| scroll (flings)              |      25 |       3.5 |      6.4 | 240,000 px                 |
| jump, End                    |       5 |       3.3 |     20.5 |                            |
| jump, Home                   |      10 |       3.6 |      4.8 |                            |
| jump, middle                 |       5 |      12.8 |     21.8 | `scrollTop` 778,404        |

Everything is under half the bar. Before the worker the same measurement was a median of 30.1 and a worst
of 42.8 for select, 31.9 and 43.2 for sort, and the first jump to the middle of the list missed at 53.3
(58.7 in the run before, 44.5 and 12.2 in two runs of ten jumps): a deep page storage had not served
yet, 20 to 30 ms of its own on the one thread. That jump is 21.8 now. It is one run.

### The Browser, mid-read (`--runs 3`, from about 15,000 files read to about 35,000)

| Interaction  | Samples | Median ms | Worst ms |
| ------------ | ------: | --------: | -------: |
| select       |      31 |      34.2 |     67.5 |
| sort         |      66 |      26.2 |    114.1 |
| scroll       |      15 |       8.1 |     67.2 |
| jump, End    |       3 |      67.8 |     69.7 |
| jump, Home   |       6 |       5.1 |     68.0 |
| jump, middle |       3 |      44.8 |     53.0 |

**Mid-read, the Browser is over 50 ms in its worst cases, and in the median of End.** These times are
accepted: the bar applies once a folder has been read. With the queries on the storage thread, the same
measurement (from 11,000 files read to about 50,000) was a median of 56.3 and a worst of 135.7 for
select, 48.2 and 154.8 for sort, 19.4 and 132.6 for scroll, and a worst of 209.7 for the jump to the
middle; before the pass before that, 133.1 and 181.4 for select. The medians are about halved again and
the worst cases are half of what they were.

What is left is inferred, not measured. The queries no longer wait for the writer: they run on a
read-only connection in their own thread. But the page's port is storage's main thread's, which is the
thread that reads the collection, so each request and each reply still passes through it, and waits for
whatever it is doing: up to a commit chunk (about 20 ms) and, once a second, a checkpoint (40 to 50 ms),
each way. What would remove it is reading the collection off the thread that holds the links, which is a
larger change to storage than the one made here. Raising or lowering storage's priority did not move it
(select median 50.7 below normal, 88.2 at normal, worst 259 and 221, one run each, before the worker).

### Late frames while the collection is read

The fixture tune played through each full read, on a fake TeensyROM output.

| Playback priority | Storage priority | What ran                                    |        Read took | Late frames |       Worst gap |
| ----------------- | ---------------- | ------------------------------------------- | ---------------: | ----------: | --------------: |
| normal            | normal           | control: the tune alone, no read            |         10.5 min |           0 |         21.2 ms |
| normal            | normal           | read                                        |      6 to 10 min |         366 |         28.9 ms |
| normal            | below normal     | read, three runs                            |      6 to 10 min |     4, 2, 8 | 15.1 to 18.8 ms |
| high              | below normal     | read                                        |          6.2 min |           0 |         20.6 ms |
| high              | below normal     | read, Browser measured mid-read             |          5.5 min |           0 |         20.8 ms |
| high              | normal           | read, Browser measured mid-read             | 5.7 min, cut off |           0 |         21.3 ms |
| high              | below normal     | read, final code                            |          5.3 min |           0 |         21.7 ms |
| high              | below normal     | read, final code, Browser measured mid-read |          6.1 min |           0 |         20.5 ms |

**With playback at high priority the late-frame count is 0 for every full read**, as it is for the
control. The first three rows are from the pass before this one, which could only lower what storage
took. Playback's own constants (`LOOKAHEAD_MS`, `SCHEDULE_AHEAD_MS`, `LATE_AFTER_MS`) were not touched.
A worst gap of 20 to 21 ms is the frame interval itself. The fixture is one tune with 19 subtunes played
on a fake output, on a machine with OBS, Ableton Live and Traktor running; a real TeensyROM and the
listening check of [`live-sid-proof.md`](./live-sid-proof.md) were not part of this.

## Search and removal on all of HVSC

Measured 2026-12-30 on the machine above, on copies of an installed library: one folder, 61,722 tunes.
There were two sessions, both with OBS and Ableton Live running. The index, box and late-frame figures
are from the first: the disk full but for 8 GB, a copy taken with `backup()` from a read-only
connection, and the app run on it with a user-data folder of its own. The search, removal and reading
figures are from the second, after the query worker began keeping a search's result until a change is
announced: a copy of the database file with its `-wal` and `-shm`, migrated and its search index
filled, while other builds and test runs were busy on the machine. The timings ran one at a time.

### How each figure is taken

- **Storage:** `pnpm build`, then `node apps/storage/scripts/bench-library.mjs <copy> --only fill`,
  `search` or `removal`. For `fill` the copy is first taken back to a library from before search: drop
  `search` and `search_tunes`, set `user_version` to 10 and `VACUUM`. For `removal` give it a copy
  whose index is full: one from before the last migration starts with an empty one.
- **The box, in the app:** `node apps/desktop/tooling/measure-browser.mjs --only search` types each text
  a key every 150 ms and times, in the page, from the last keystroke to the matching rows drawn and to
  All's count in the tree drawn. The box's 100 ms pause is in the time. Before each run another search is
  made, so that none is answered from the result storage kept. It takes about a minute.
- **Late frames:** the fixture tune of the procedure above (25 minutes here) plays on the fake output,
  is started afresh for each window, and `lateFrames` is read at the window's end, 30 s in. The windows
  are: nothing else; typing searches into the box, with a pause and Escape after each; and
  `removeSource` of the 61,722 tunes, beside the fixture's folder of one.
- **Reading:** about 5,000 files (every twelfth of the collection by path, 5,144, copied out) read into
  an empty database by storage's `createCollection` in Node, no app, with this branch's build and with
  `main`'s (`0dfc2c0`), at least five times each, turn about, each in a process of its own, after one
  read to warm the file cache. Time it from `addFolder` until every file is read. Give copies a new
  modified time: a copy keeps the old one, and Windows' temporary-file cleanup deleted them from the
  temp folder mid-run.

### The index, on a library that has none

| Run | Filled in | Longest wait of the thread | Database grew by |
| --- | --------: | -------------------------: | ---------------: |
| 1   |    20.7 s |                     124 ms |          23.4 MB |
| 2   |    15.2 s |                      44 ms |          23.4 MB |

The wait is the longest a timer on the thread was held up: it is what a message to storage can wait
while the index is filled. In the second session, on a busier machine, a copy whose rows the last
migration had emptied was filled in 38.8 s, with a longest wait of 199 ms.

### Search in storage (`bench-library.mjs --only search`)

The first page of All by best match, and the tree's roots, each five times. A **step** is the longest a
search goes without asking whether a newer one has replaced it, measured on a connection that has kept
nothing.

| Search          | Matches | Page median ms | Page worst ms | Roots median ms | Longest step, worst ms |
| --------------- | ------: | -------------: | ------------: | --------------: | ---------------------: |
| `commando`      |      81 |           17.0 |          33.2 |             5.5 |                    5.7 |
| `hubbard`       |     505 |           29.5 |          39.5 |            12.6 |                    6.8 |
| `last ninja`    |      66 |           17.1 |          19.1 |             3.7 |                    4.2 |
| `"last ninja"`  |      65 |           13.6 |          19.5 |             4.1 |                    4.3 |
| `comm`          |     804 |           29.6 |          34.2 |            19.1 |                    5.3 |
| `com`           |   3,822 |           31.1 |         122.6 |            57.9 |                    9.9 |
| `co`            |   9,013 |           37.2 |          50.1 |           126.0 |                   14.8 |
| `c`             |  23,190 |           52.6 |          61.1 |           302.0 |                   13.7 |
| `s`             |  34,152 |           76.3 |          88.5 |           408.0 |                   14.0 |
| `the`           |  14,394 |           50.5 |          58.9 |           206.9 |                   12.9 |
| `monty depeche` |     290 |           28.3 |          43.1 |             7.6 |                    4.5 |

`monty depeche` has no tune with both words. A `commando` sent 20 ms behind a `c` was answered in
13.8 ms (worst 14.7), and the `c` was given up all five times.

A search asks between its statements and their rows, between each 20 rows of a page, and every 250
items as `tree` lists a node's children and as a Sources node's places are made into rows. Opening
Composers with a search had a median longest step of 10 to 19 ms in two runs without the last two, and
3 to 13 ms in three runs with them.

### With a node chosen, a column sorted or Composers opened

Median ms of one request, five times each: with the search's result already kept, as when a node or a
column is clicked, and in brackets with nothing kept, as when the text is typed with it chosen.

| Asked for                                 | `commando` |   `com` |       `c` |       `s` |
| ----------------------------------------- | ---------: | ------: | --------: | --------: |
| All by composer                           |    11 (15) | 67 (84) |   58 (81) |   58 (91) |
| All by year, descending                   |    11 (18) | 69 (87) |   51 (80) |  58 (104) |
| Chip > 8580 (26,372 tunes)                |     2 (11) | 13 (21) |   15 (42) |   19 (67) |
| Composers > Richard Bayliss (1,296 tunes) |      1 (8) |  7 (15) |   15 (43) |   23 (66) |
| The source folder (every tune)            |     9 (18) | 22 (32) |  79 (102) | 124 (183) |
| The source folder by composer             |     9 (15) | 61 (69) | 124 (153) | 170 (211) |
| Composers opened (`tree`)                 |    22 (32) | 52 (56) | 235 (263) | 334 (391) |

**A broad search sorted by a column, or with a large node chosen, takes over the 50 ms browsing is held
to,** as the first page of `c` and `s` by best match does. Search itself has no figure to pass. A
column is a pass over every tune's sort index, a Sources node looks every match's places up, and opening Composers counts every node the matches are in. The code
from before the result was kept, run in turn with this, gave the same times as both tables within the
runs' spread.

### While the writer commits

The tree's roots and the first page of a search, timed together, with the copy's writer committing
before each of the two requests, as it does all through a read. Median ms of five:

| Search     | No commit | A commit before each | A commit, then announced | Before: every commit recomputed |
| ---------- | --------: | -------------------: | -----------------------: | ------------------------------: |
| `commando` |       8.9 |                 23.7 |                     29.8 |                              43 |
| `com`      |      17.9 |                 34.3 |                      167 |                             304 |
| `c`        |      14.8 |                 31.4 |                      386 |                             619 |
| `s`        |      15.8 |                 29.1 |                      505 |                             759 |

The query worker used to work a search out again for the first request after any commit. It keeps the
result until the change is announced, every 2 s at most, and then works it out once for both.

### The box, in the app (`measure-browser.mjs --only search`, five runs each)

| Typed              | Matches | Rows median ms | Rows worst ms | Longest frame while typing ms |
| ------------------ | ------: | -------------: | ------------: | ----------------------------: |
| `monty on the run` |      31 |            129 |           134 |                          19.9 |
| `last ninja`       |      66 |            121 |           122 |                          10.3 |
| `commando`         |      81 |            133 |           136 |                          11.1 |
| `hubbard`          |     504 |            144 |           146 |                          11.0 |
| `com`              |   3,792 |            177 |           193 |                          10.6 |
| `c`                |  23,180 |            336 |           349 |                          10.2 |

The tree's count was drawn with the rows, within 0.1 ms: the two are swapped in together. The window
drew a frame every 10 ms (the median), so typing dropped at most one frame. The same text asked again,
with no other search between, is answered from the kept result: `c` was then 143 ms.

### Late frames while searching and removing

| What ran beside the tune              | Windows | Late frames |       Worst gap |
| ------------------------------------- | ------: | ----------: | --------------: |
| nothing                               |       3 |     0, 0, 0 | 20.3 to 20.6 ms |
| typing (115 keys, 15 searches a time) |       2 |        0, 0 | 20.1 to 20.2 ms |
| the 61,722 tunes removed              |       1 |           0 |         20.3 ms |

A first window with nothing else, in which the newly added tune started late, is left out.

### Removal

Beside a folder of one file, the 61,722 places went in **1.7 s** (`bench-library.mjs --only removal`),
in one transaction on the removal worker; the longest wait of storage's main thread was 119 ms. In the
app, All went from 61,723 to 1 within 3 s of the call. Removing beside another folder used to take
minutes.

In the second session they went in **1.8 s**, with a longest wait of 126 ms. Removal now compares each
shared tune's search content before and after, which this library does not exercise: it has one source,
so no tune is shared.

### What the index costs a read

| Build       | Seven reads of 5,144 files, s            | Median s | Database |
| ----------- | ---------------------------------------- | -------: | -------: |
| `main`      | 28.1, 25.8, 26.9, 26.8, 27.9, 27.2, 32.2 |     27.2 |  21.1 MB |
| this branch | 30.2, 30.2, 25.8, 33.1, 28.3, 28.9, 30.8 |     30.2 |  22.6 MB |

On the medians a read is 3 s, about a tenth, longer with the index. Pair by pair the difference was
2.1, 4.4, -1.1, 6.3, 0.4, 1.7 and -1.4 s, a median of 1.7 s, so the runs still spread further than the
difference. The search index was complete 0.3 to 0.6 s after the read. Five pairs in the first session
had medians of 15.5 and 20.0 s, about a third longer, when both builds read faster: the index has a
cost, and its size is not settled.

### What these figures do not show

- **A broad search's counts take hundreds of ms.** Its steps are short, but the tree's roots of one
  letter are 300 to 410 ms of work, about half of it for `c` in counting every node the matches are in,
  which the source folders' counts come from. The rows wait for them.
- **A step has no bound.** The longest in the run above was 18 ms (opening Composers with `c`). Other
  runs of the same code gave 21 and 26 ms, and 37 ms in one that started right after a removal had
  rewritten the database. None was traced.
- **A loaded machine is far slower.** A first run of the search bench, made just after a build, was 2 to
  5 times slower throughout, with steps up to 72 ms before the page's rows were cut into steps; the run
  made after a removal was 2 to 4 times slower for its first searches.
- **One library, one source, no duplicate tunes.**
- **The reading figures are storage alone,** without HVSC's documents, the app or the page's queries.
- **The typing is a script's,** at one speed, and paint is not timed. The late-frame windows are 30 s
  each, on a fake output.
- **The Browser's own interactions, run once on this branch** (`--runs 1 --source "SID Music"`, this
  library, a smaller window) were medians of 33 ms for select and sort, against 14 and 12 ms in the
  table above, a worst of 37 ms, and 50.0 ms for the one jump to the middle. All are within the bar;
  the two sets are not comparable, and the difference was not looked into.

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
- **A full read made playback's frames late, and no amount of lowering storage's priority took the last
  few away.** The control showed the machine itself makes none, so the rest was the read. Playback now
  raises its own priority to high (`apps/playback/src/process.ts`), and storage still starts below
  normal (`apps/storage/src/process.ts`). Four full reads since: 0 late frames.
- **The count of a source's places scanned the whole table, 20 to 30 ms on HVSC, four times a second
  while reading.** It is a read of a small table kept by triggers now (`place_counts`).
- **The reader's chunks were 8 rows and some 25 ms each** (a tune row updates 26 sort indexes, and a
  commit syncs), and `collection-changed` reached the page twice a second, each making the page ask
  storage for every opened node and its table again. A chunk is 4 rows now, and the change is announced
  every 2 s. How long the storage thread went without looking at the link, measured inside it (the
  longest of each second of a read, over 100 s): 70 to 100 ms before the pass, then with the count
  fixed a median of 81 and a worst of 117 with 8-row chunks, and 58 and 81 with 4. Four rows read
  23% slower (19,000 files in 100 s against 24,800), and a removal that goes a few rows at a time takes
  about twice as long. A large one no longer goes that way (below).
- **The Browser's queries run in a worker.** `tree`, `rows` and `subtunes` are answered by
  `apps/storage/src/query.worker.ts`, on a read-only connection of its own beside the writer's (WAL),
  started by storage's `process.ts`. After a read the cold deep jump is gone and every interaction is
  under half the bar; mid-read the medians halved again (see the tables).
- **What is left is a checkpoint, and the hop.** SQLite moves its log into the file about once a second
  during a read and syncs twice to do it: 40 to 50 ms of the thread on this disk. Two ways to take it off
  the thread were tried and dropped. A worker on a second connection checkpointing passively let the log grow to
  8 GB in three minutes, because under continuous writes the log never gets to restart. Syncing only at
  a checkpoint (`synchronous = NORMAL`) made each commit cheap, so the reader ran faster and each
  checkpoint was a 110 ms stop, several a second. Neither is in the code. Serving the queries from a
  connection of their own on another thread, which reads beside the writer in a write-ahead log, took the
  query itself out from behind it (above); the request and the reply still cross the writer's thread.

## What these numbers do not show

- **Mid-read some interactions take over 50 ms** (above), for the six minutes a read of HVSC takes and
  only then. After the read every browsing interaction is under 50 ms. This is accepted (R10). A broad
  search is not under it: see [Search and removal](#search-and-removal-on-all-of-hvsc).
- **Late frames are only held off where the priority can be raised.** Linux and macOS normally refuse
  that without privileges, and the runs here were on Windows.
- **A duplicate tune slows deep pages.** With one tune of the collection also in another source (the
  first fixture was a copy of three HVSC files), storage can no longer treat places as tunes, and a page
  deep in the list costs about 75 ms (offset 30,800 of 61,722, title ascending) instead of about 10 ms.
  The bench's collection has no duplicates and does not see it.
- **Paint is not timed.** The time stops when the rows are laid out, and one frame's compositing is
  after it.
- **Each run is one run.** The numbers move between runs, the same interaction twice on this machine
  differing by a factor of two now and then, which is why the tables report the median beside the worst.
- **The late-frame runs are on a fake output.** The release thread, the clock and the late-frame
  definition are the real ones; the device and the listening check are not.

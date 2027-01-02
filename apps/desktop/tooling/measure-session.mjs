// Plays eight decks at once in the built app under a busy screen, and says whether every frame was on
// time, every launch on its line and the screen smooth:
//   pnpm build && node apps/desktop/tooling/measure-session.mjs [--minutes 5] [--tunes <folder>]
//     [--no-scan]  scans no tune while measuring: whether scans beside playback cost frames
//     [--inspect]  leaves playback's inspector on 9230, for a CPU profile
// It launches the app itself, unpackaged, where fake outputs are honored: a throwaway profile, eight
// fake MIDI outputs, eight devices switched on, and a window that keeps drawing whatever covers it.
// Release threads and time are real. It fills eight decks by 40 rows, lets them play, resets the
// timing and then, for `--minutes`, scrolls, drags clips and a track with the pointer, launches rows,
// drags the BPM, opens menus and has one more tune scanned.
// `--tunes` is a folder that is, or holds, HVSC: `TUNES` names what is taken from it, and a made tune
// stands in for one that is not there, as all do without it. Tunes are copied into the throwaway
// profile's folder and go with it.
// It prints one JSON report and exits 1 when a bar is missed, 2 when it cannot run.
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { arch, constants, cpus, getPriority, release, totalmem, version } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';
import { beatSid } from '../e2e/fixtures/beat-sid.ts';
import { prepareApp } from '../e2e/launch.ts';
import { findAppPage, isAppPage } from './app-page.mjs';

const DECKS = 8;
const ROWS = 40;
/**
 * The longest a frame may take to follow the one before, in whole milliseconds: five frames of a
 * 100 Hz display read as anything from 49.8 to 50.2.
 */
const LONGEST_GAP_MS = 50;
/** A gap between two releases to one device worth naming, though none of them was late. */
const SILENCE_MS = 40;
/** What a run has to keep to. A late frame itself is playback's `LATE_AFTER_MS`. */
const BARS = { lateFrames: 0, worstLaunchFrames: 1, launches: 100, longestGapMs: LONGEST_GAP_MS };
/** Chromium draws and runs the page as if the window were uncovered, whatever is over it. */
const KEEP_DRAWING = [
  '--disable-features=CalculateNativeWinOcclusion',
  '--disable-renderer-backgrounding',
  '--disable-backgrounding-occluded-windows',
];
const SCAN_WAIT_MS = 300_000;
/** Wider than a track starts, so that eight decks overflow a wide window and the grid scrolls both ways. */
const TRACK_PX = 340;
/** One notch of a wheel on Windows, sent about as fast as the page takes them: a wheel spun hard. */
const NOTCH_PX = 100;
/** Enough of them to cross the 40 rows. */
const NOTCHES = 24;
/** What a hand takes between reaching a place, pressing and letting go, at its quickest. */
const HAND_MS = 60;

/**
 * What plays. `file` is under HVSC's MUSICIANS folder; `made` is the `beatSid` that stands in for it.
 * The heavy ones are the dearest known, about 1 ms a play call; no scan finds a repeat or an end of
 * the endless ones; `late` is scanned while the measurement runs.
 */
const HEAVY = { busy: 28 };
const TUNES = [
  { role: 'heavy', file: 'T/Tel_Kees/Funkey.sid', made: HEAVY },
  {
    role: 'heavy',
    file: 'H/Hubbard_Rob/Last_V8_C128_version.sid',
    made: { ...HEAVY, frames: 11 },
  },
  { role: 'endless', file: 'H/Hubbard_Rob/Commando.sid', made: { endless: true } },
  {
    role: 'endless',
    file: 'H/Hubbard_Rob/Monty_on_the_Run.sid',
    made: { endless: true, frames: 10 },
  },
  { role: 'ordinary', file: 'H/Hubbard_Rob/Delta.sid', made: { frames: 12 } },
  { role: 'ordinary', file: 'D/Daglish_Ben/Last_Ninja.sid', made: { frames: 11 } },
  { role: 'ordinary', file: 'H/Hubbard_Rob/Sanxion.sid', made: { frames: 10 } },
  { role: 'ordinary', file: 'D/Daglish_Ben/Trap.sid', made: { frames: 21 } },
  { role: 'ordinary', file: 'H/Hubbard_Rob/Crazy_Comets.sid', made: { frames: 12 } },
  { role: 'ordinary', file: 'H/Hubbard_Rob/Thing_on_a_Spring.sid', made: { frames: 11 } },
  { role: 'ordinary', file: 'G/Galway_Martin/Parallax.sid', made: { frames: 10 } },
  { role: 'ordinary', file: 'G/Gray_Matt/Driller.sid', made: { frames: 12 } },
  { role: 'late', file: 'G/Galway_Martin/Wizball.sid', made: { ...HEAVY, endless: true } },
];

function option(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : process.argv[at + 1];
}
const given = (name) => process.argv.includes(`--${name}`);

const MINUTES = Number(option('minutes', '5'));
const FOLDER = option('tunes', null);
const SCAN = !given('no-scan');
const log = (message) => console.error(`[measure] ${message}`);
const tenth = (value) => Math.round(value * 10) / 10;
const median = (values) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** Writes the tunes into `folder`, each HVSC's when `--tunes` has it and a made one otherwise. */
function writeTunes(folder, notes) {
  mkdirSync(folder, { recursive: true });
  const roots = FOLDER === null ? [] : ['', 'MUSICIANS', join('C64Music', 'MUSICIANS')];
  if (FOLDER === null) notes.push('no --tunes: made tunes');
  return TUNES.map(({ role, file, made }, index) => {
    const name = `tune-${String(index).padStart(2, '0')}.sid`;
    const found = roots.map((root) => join(FOLDER, root, file)).find((path) => existsSync(path));
    if (found !== undefined) copyFileSync(found, join(folder, name));
    else {
      if (FOLDER !== null)
        notes.push(`${file} is not under --tunes: a made ${role} tune stands in`);
      writeFileSync(join(folder, name), beatSid(`Made ${role} ${index}`, made));
    }
    return { role, name, source: found === undefined ? 'made' : file };
  });
}

/**
 * Runs in the page: finds what the pointer can reach and records what was drawn and heard. The
 * actions ask it in as few calls as they can and read nothing else of the page, so that the
 * measuring itself costs the frames little.
 */
function installMeasure(longestGapMs) {
  const PRESSED = 'button, select, input, [role="separator"], [role="spinbutton"]';
  const dev = () => globalThis.__liveSidDev;
  let doing = 'waiting';
  let during = new Set([doing]);
  let gaps = [];
  let longGaps = [];
  let samples = [];
  let slowFrames = [];
  let observer;
  let secondGap = 0;
  let started = 0;
  let frame = 0;
  let timer;
  const seconds = () => Math.round((performance.now() - started) / 100) / 10;
  let marked;

  /** The decks' engine clips that play or wait, as the rows they are on. */
  function busyRows() {
    const { set, engine } = dev().session.getSnapshot();
    const busy = new Set(
      engine.decks.flatMap((deck) => [...deck.clips, ...deck.waiting].map((clip) => clip.id)),
    );
    const rows = set.arranged.decks.flatMap((deck) =>
      deck.tracks.flatMap((track) =>
        Object.entries(track.clips)
          .filter(([, clip]) => busy.has(clip.id))
          .map(([row]) => Number(row)),
      ),
    );
    return new Set(rows);
  }

  const playing = () =>
    dev()
      .session.getSnapshot()
      .engine.decks.filter((deck) => deck.clips.some((clip) => clip.status === 'playing')).length;

  const scanning = () =>
    Object.values(dev().session.getSnapshot().tunes).some((tune) => tune.status !== 'ready');

  /**
   * A point of the element that a press reaches, or null while none of it is on screen. Unless
   * `onButtons`, one that is on no control of the element's own.
   */
  function point(selector, { onButtons = false, across = 0.5 } = {}) {
    const element = document.querySelector(selector);
    if (element === null) return null;
    const box = element.getBoundingClientRect();
    for (const [x, y] of [
      [across, 0.5],
      [across, 0.3],
      [0.65, 0.3],
      [0.35, 0.3],
      [0.8, 0.2],
    ]) {
      const at = { x: box.left + box.width * x, y: box.top + box.height * y };
      const hit = document.elementFromPoint(at.x, at.y);
      if (hit === null || !element.contains(hit)) continue;
      if (onButtons || hit.closest(PRESSED) === null) return at;
    }
    return null;
  }

  globalThis.__measure = {
    point,
    playing,
    /**
     * Of one selector a row, those of rows that neither play nor wait and that stand between the
     * track headers and the deck feet. Told by their boxes alone: a hit test for each of forty
     * rows holds the page long enough to be the stutter.
     */
    freeRows(selectors) {
      const busy = busyRows();
      const top = document
        .querySelector('[data-grid-place="column"]')
        .getBoundingClientRect().bottom;
      const bottom = document.querySelector('[data-grid-place="foot"]').getBoundingClientRect().top;
      return selectors.flatMap((selector, row) => {
        if (busy.has(row)) return [];
        const box = document.querySelector(selector)?.getBoundingClientRect();
        return box !== undefined && box.top >= top && box.bottom <= bottom ? [{ row }] : [];
      });
    },
    /** Remembers the arrangement, for `changed`: an edit replaces it. */
    mark() {
      marked = dev().session.getSnapshot().set.arranged;
    },
    changed: () => dev().session.getSnapshot().set.arranged !== marked,
    menuOpen: () => document.querySelector('[role="menu"]') !== null,
    doing(what) {
      doing = what;
      during.add(what);
    },
    start() {
      started = performance.now();
      let last = null;
      // What ran in a frame that took too long: the script, or the style, layout and paint after it.
      observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (entry.duration <= longestGapMs) continue;
          slowFrames.push({
            at: seconds(),
            ms: Math.round(entry.duration),
            renderMs: Math.round(entry.startTime + entry.duration - entry.renderStart),
            styleAndLayoutMs: Math.round(
              entry.startTime + entry.duration - entry.styleAndLayoutStart,
            ),
            doing,
            scripts: entry.scripts.map((script) => ({
              from: `${script.sourceURL.split('/').pop()}:${script.sourceCharPosition}`,
              invoker: script.invoker,
              ms: Math.round(script.duration),
              forcedLayoutMs: Math.round(script.forcedStyleAndLayoutDuration),
            })),
          });
        }
      });
      observer.observe({ type: 'long-animation-frame' });
      frame = requestAnimationFrame(function tick(now) {
        if (last !== null) {
          const gap = now - last;
          gaps.push(gap);
          secondGap = Math.max(secondGap, gap);
          if (Math.round(gap) > longestGapMs)
            longGaps.push({ at: seconds(), gapMs: Math.round(gap), doing });
        }
        last = now;
        frame = requestAnimationFrame(tick);
      });
      timer = setInterval(() => {
        samples.push({
          at: seconds(),
          doing: [...during],
          scanning: scanning(),
          playing: playing(),
          gapMs: Math.round(secondGap),
          timing: dev().timing(),
        });
        during = new Set([doing]);
        secondGap = 0;
      }, 1000);
    },
    stop() {
      cancelAnimationFrame(frame);
      clearInterval(timer);
      observer.disconnect();
      const sorted = [...gaps].sort((a, b) => a - b);
      return {
        frames: gaps.length,
        medianGapMs: sorted[Math.floor(sorted.length / 2)] ?? 0,
        longestGapMs: sorted[sorted.length - 1] ?? 0,
        longGaps,
        slowFrames,
        samples,
      };
    },
  };
}

/** The app's processes with their processor share and memory since the last time asked. */
const usage = (app) =>
  app.evaluate(({ app: electronApp }) =>
    electronApp.getAppMetrics().map((metric) => ({
      pid: metric.pid,
      type: metric.type,
      name: metric.name ?? metric.serviceName ?? '',
      cpu: metric.cpu.percentCPUUsage,
      memoryKb: metric.memory.workingSetSize,
    })),
  );

const PROCESSES = {
  playback: (metric) => metric.name === 'live-sid-playback',
  page: (metric) => metric.type === 'Tab',
};

/** Fails unless playback's processor priority is the raised one: its figures mean nothing otherwise. */
async function requireRaisedPriority(app, lines) {
  const playback = (await usage(app)).find(PROCESSES.playback);
  if (playback === undefined) throw new Error('playback is not among the app’s processes');
  const said = lines.find((line) => line.includes("could not raise this process's priority"));
  // The line can have gone by before anything listened: the process is asked too.
  const raised = getPriority(playback.pid) <= constants.priority.PRIORITY_HIGH;
  if (said !== undefined || !raised)
    throw new Error(
      `playback could not raise its priority, so no figure would count: ${said ?? 'its process is not at high priority'}`,
    );
}

/** The tunes' selections, as the Library's table gives them when each row is chosen. */
async function selections(page, tunes) {
  const table = page.getByRole('treegrid', { name: 'Tunes' });
  await table.locator('[role="row"][data-index="0"]').click();
  const found = new Map();
  for (let row = 0; row < tunes.length; row++) {
    if (row > 0) await page.keyboard.press('ArrowDown');
    await page.waitForFunction(
      (seen) => {
        const selection = globalThis.__liveSidDev.snapshot().selection;
        return selection !== null && !seen.includes(selection.fileName);
      },
      [...found.keys()],
    );
    const selection = await page.evaluate(() => globalThis.__liveSidDev.snapshot().selection);
    found.set(selection.fileName, selection);
  }
  return tunes.map(({ name }) => {
    const selection = found.get(name);
    if (selection === undefined) throw new Error(`the Library does not list ${name}`);
    return selection;
  });
}

/**
 * Fills each deck's track, and a second track on the first deck for the track drag to carry, and
 * widens them all. Every row has the two heavy and the two endless tunes among its eight, on decks
 * that move along by the row. Returns the tracks' ids.
 */
function fill({ chosen, ordinary, decks, rows, width }) {
  const { session } = globalThis.__liveSidDev;
  const arranged = () => session.getSnapshot().set.arranged;
  const drop = (tune, track, row) => {
    if (!session.drop({ of: 'tune', tune, onto: { track, row } }))
      throw new Error(`${tune.fileName} could not be placed in row ${row + 1}`);
  };
  const main = arranged().decks.map((deck) => deck.tracks[0].id);
  if (main.length !== decks) throw new Error(`the set has ${main.length} decks, not ${decks}`);
  for (let row = 0; row < rows; row++) {
    main.forEach((track, place) => {
      const turn = (place + row) % decks;
      const tune = turn < 4 ? chosen[turn] : ordinary[(row * 4 + turn - 4) % ordinary.length];
      drop(tune, track, row);
    });
  }
  const [first] = arranged().decks;
  session.use(`deck/${first.id}/add-track`);
  const spare = arranged().decks[0].tracks[1].id;
  for (let row = 0; row < 4; row++) drop(ordinary[row], spare, row);
  session.resizeEveryTrack(width);
  return { main, spare };
}

const cell = (track, row) => `[data-grid-row="${row}"] [data-grid-column="${track}"]`;
const header = (track) => `[data-grid-place="column"][data-grid-column="${track}"]`;

/** What the DJ does, each a few seconds of pointer and keys. `done` counts what took effect. */
function actionsOn(page, tracks, done) {
  const grid = page.getByRole('grid', { name: 'Session' });
  const pause = (ms) => page.waitForTimeout(ms);
  const point = (selector, how) =>
    page.evaluate(([s, h]) => globalThis.__measure.point(s, h), [selector, how]);
  const mark = () => page.evaluate(() => globalThis.__measure.mark());
  const changed = () => page.evaluate(() => globalThis.__measure.changed());
  let turn = 0;

  /** A move a frame at a time, as a hand makes it. */
  async function glide(from, to, steps) {
    for (let step = 1; step <= steps; step++) {
      const part = step / steps;
      await page.mouse.move(from.x + (to.x - from.x) * part, from.y + (to.y - from.y) * part);
      await pause(12);
    }
  }

  /** The pointer to a place, and what the hover draws there drawn, before anything is pressed. */
  async function reach(at) {
    await page.mouse.move(at.x, at.y);
    await pause(HAND_MS);
  }

  /** A click as a hand makes it: there first, then down and, a moment later, up. */
  async function click(at, button = 'left') {
    await reach(at);
    await page.mouse.down({ button });
    await pause(HAND_MS);
    await page.mouse.up({ button });
  }

  async function drag(from, to) {
    await reach(from);
    await page.mouse.down();
    await glide(from, to, 40);
    await pause(HAND_MS);
    await page.mouse.up();
    await pause(200);
  }

  /** The rows on screen that neither play nor wait, of those `selectorOf` names something in. */
  const freeRows = (selectorOf) =>
    page.evaluate(
      (selectors) => globalThis.__measure.freeRows(selectors),
      Array.from({ length: ROWS }, (_, row) => selectorOf(row)),
    );

  return {
    async scroll() {
      const box = await grid.boundingBox();
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      for (const [x, y] of [
        [0, NOTCH_PX],
        [0, -NOTCH_PX],
        [NOTCH_PX, 0],
        [-NOTCH_PX, 0],
      ]) {
        for (let tick = 0; tick < NOTCHES; tick++) {
          await page.mouse.wheel(x, y);
          await pause(16);
        }
      }
      done.scrolls++;
    },

    async launch() {
      const launches = await freeRows((row) => `[data-control="row/${row}/launch"]`);
      if (launches.length === 0) return;
      const { row } = launches[(turn += 7) % launches.length];
      const at = await point(`[data-control="row/${row}/launch"]`, { onButtons: true });
      if (at === null) return;
      await click(at);
      done.rowLaunches++;
      // Past the bar's line, which all eight wait for.
      await pause(2200);
    },

    /** Two neighboring decks' clips to another row, then back by undo. */
    async dragClips() {
      const left = tracks.main[(turn += 1) % 3];
      const right = tracks.main[(turn % 3) + 1];
      const rows = await freeRows((row) => cell(left, row));
      if (rows.length < 2) return;
      const { row } = rows[turn % (rows.length - 1)];
      const source = await point(cell(left, row));
      const other = await point(cell(right, row));
      const target = await point(cell(left, rows[rows.length - 1].row));
      if (source === null || other === null || target === null) return;
      await click(source);
      await page.keyboard.down('Shift');
      await click(other);
      await page.keyboard.up('Shift');
      await mark();
      await drag(source, target);
      if (!(await changed())) return;
      done.clipDrags++;
      await page.keyboard.press('Control+z');
      await pause(200);
    },

    /** The second track of the first deck to the next deck and back. */
    async dragTrack() {
      const from = await point(header(tracks.spare));
      const over = await point(header(tracks.main[1]), { across: 0.8 });
      if (from === null || over === null) return;
      await mark();
      await drag(from, over);
      if (!(await changed())) return;
      done.trackDrags++;
      const there = await point(header(tracks.spare));
      const home = await point(header(tracks.main[0]), { across: 0.8 });
      if (there !== null && home !== null) await drag(there, home);
    },

    async bpm() {
      const box = await page.locator('[data-control="mixer/bpm"]').boundingBox();
      const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      const up = { x: at.x, y: at.y - 24 };
      const down = { x: at.x, y: at.y + 24 };
      await reach(at);
      await page.mouse.down();
      await glide(at, up, 24);
      await glide(up, down, 48);
      await glide(down, at, 24);
      await page.mouse.up();
      done.bpmDrags++;
    },

    async menus() {
      const [first] = await freeRows((row) => cell(tracks.main[2], row));
      const places = [
        first === undefined ? null : await point(cell(tracks.main[2], first.row)),
        await point(header(tracks.main[1])),
        await point('[data-grid-place="group"]'),
      ];
      for (const at of places) {
        if (!at) continue;
        await click(at, 'right');
        await pause(250);
        if (await page.evaluate(() => globalThis.__measure.menuOpen())) done.menus++;
        await page.keyboard.press('Escape');
        await pause(100);
      }
    },
  };
}

/** The mean and the worst of a process's samples. */
function processFigures(samples) {
  if (samples.length === 0) return null;
  const cpu = samples.map((sample) => sample.cpu);
  return {
    cpuPercentMean: tenth(cpu.reduce((sum, value) => sum + value, 0) / cpu.length),
    cpuPercentMax: tenth(Math.max(...cpu)),
    memoryMbMax: Math.round(Math.max(...samples.map((sample) => sample.memoryKb)) / 1024),
  };
}

/** Where a figure grew: what the screen was doing then is the suspect. */
function suspectsOf(samples) {
  const lateFrames = [];
  const launches = [];
  const releaseGaps = [];
  const restarts = [];
  let before = { lateFrames: 0, worstLaunchFrames: 0, worstGapMs: 0, released: 0 };
  for (const { at, doing, scanning, timing } of samples) {
    if (timing === null) continue;
    if (timing.released < before.released) restarts.push({ at, doing });
    if (timing.lateFrames > before.lateFrames)
      lateFrames.push({ at, added: timing.lateFrames - before.lateFrames, doing, scanning });
    if (
      timing.worstLaunchFrames > before.worstLaunchFrames &&
      timing.worstLaunchFrames > BARS.worstLaunchFrames
    )
      launches.push({ at, frames: tenth(timing.worstLaunchFrames), doing, scanning });
    // Two frames of a deck apart or more, on time or not.
    if (timing.worstGapMs > before.worstGapMs && timing.worstGapMs > SILENCE_MS)
      releaseGaps.push({ at, gapMs: tenth(timing.worstGapMs), doing, scanning });
    before = timing;
  }
  return { lateFrames, launches, releaseGaps, restarts };
}

async function measure(page, app, tunes, notes) {
  await page.waitForFunction(() => globalThis.__liveSidDev !== undefined);
  await page.waitForFunction(
    (decks) => {
      const { ready, engine } = globalThis.__liveSidDev.session.getSnapshot();
      return ready && engine.decks.filter((deck) => deck.output === 'ready').length === decks;
    },
    DECKS,
    { timeout: 30_000 },
  );
  await page.evaluate(installMeasure, LONGEST_GAP_MS);

  await page.evaluate((folder) => globalThis.__liveSidDev.addFolder(folder), tunes.folder);
  await page.waitForFunction(
    (count) =>
      globalThis.__liveSidDev
        .snapshot()
        .sources.some((source) => source.status === 'watching' && source.tunes === count),
    tunes.list.length,
    { timeout: 60_000 },
  );
  const chosen = await selections(page, tunes.list);
  const byRole = (role) => chosen.filter((_, index) => tunes.list[index].role === role);
  log(`${tunes.list.length} tunes read`);

  const tracks = await page.evaluate(fill, {
    chosen: [...byRole('heavy'), ...byRole('endless')],
    ordinary: byRole('ordinary'),
    decks: DECKS,
    rows: ROWS,
    width: TRACK_PX,
  });
  const inUse = tunes.list.filter((tune) => tune.role !== 'late').length;
  const scanStarted = Date.now();
  await page.waitForFunction(
    (count) => {
      const all = Object.values(globalThis.__liveSidDev.session.getSnapshot().tunes);
      return all.length === count && all.every((tune) => tune.status === 'ready');
    },
    inUse,
    { timeout: SCAN_WAIT_MS, polling: 250 },
  );
  const scanSeconds = tenth((Date.now() - scanStarted) / 1000);
  log(`${inUse} tunes scanned in ${scanSeconds} s`);

  const first = await page.evaluate(() =>
    globalThis.__measure.point('[data-control="row/0/launch"]', { onButtons: true }),
  );
  if (first === null) throw new Error('the first row’s launch is not on screen');
  await page.mouse.click(first.x, first.y);
  await page.waitForFunction((decks) => globalThis.__measure.playing() === decks, DECKS, {
    timeout: 30_000,
  });

  const drawn = await page.evaluate(
    () =>
      new Promise((resolve) => {
        let frames = 0;
        const from = performance.now();
        requestAnimationFrame(function count() {
          frames++;
          if (performance.now() - from < 1000) requestAnimationFrame(count);
          else resolve(frames);
        });
      }),
  );
  if (drawn < 20) throw new Error(`the window draws ${drawn} frames a second: is the display on?`);
  // Every deck plays 5 s before anything counts: the second above and four more.
  await page.waitForTimeout(4000);

  const done = { scrolls: 0, rowLaunches: 0, clipDrags: 0, trackDrags: 0, bpmDrags: 0, menus: 0 };
  const actions = actionsOn(page, tracks, done);
  const cycle = ['scroll', 'launch', 'dragClips', 'bpm', 'launch', 'menus', 'dragTrack'];

  const processes = { playback: [], page: [] };
  await usage(app);
  const usageTimer = setInterval(() => {
    usage(app)
      .then((metrics) => {
        for (const [name, is] of Object.entries(PROCESSES)) {
          const found = metrics.find(is);
          if (found !== undefined) processes[name].push(found);
        }
      })
      .catch((error) => notes.push(`a processor sample was lost: ${error.message}`));
  }, 5000);

  await page.evaluate(() => {
    globalThis.__liveSidDev.resetTiming();
    globalThis.__measure.start();
  });
  log(`measuring for ${MINUTES} min`);
  const from = Date.now();
  const until = from + MINUTES * 60_000;
  let scanned = !SCAN;
  let minute = 1;
  try {
    for (let step = 0; Date.now() < until; step++) {
      const what = cycle[step % cycle.length];
      if (!scanned && Date.now() - from > (until - from) * 0.4) {
        scanned = true;
        await page.evaluate(
          ([tune, track]) => {
            globalThis.__measure.doing('a new tune scanned');
            const { session } = globalThis.__liveSidDev;
            if (!session.drop({ of: 'tune', tune, onto: { track, row: 4 } }))
              throw new Error('the tune to scan could not be placed');
          },
          [byRole('late')[0], tracks.spare],
        );
        log('one more tune placed, to be scanned');
      }
      await page.evaluate((name) => globalThis.__measure.doing(name), what);
      await actions[what]();
      if (Date.now() - from > minute * 60_000) {
        const now = await page.evaluate(() => globalThis.__liveSidDev.timing());
        log(
          `${minute} min: ${now?.lateFrames} late frames, ${now?.launches} launches, ` +
            `worst ${tenth(now?.worstLaunchFrames ?? 0)} frames off`,
        );
        minute++;
      }
    }
    await page.evaluate(() => globalThis.__measure.doing('settling'));
    await page.waitForTimeout(1500);
  } finally {
    clearInterval(usageTimer);
  }

  const record = await page.evaluate(() => globalThis.__measure.stop());
  const { samples } = record;
  const timing = samples.findLast((sample) => sample.timing !== null)?.timing;
  if (timing === undefined) throw new Error('playback reported no timing');
  const cores = samples.flatMap((sample) => (sample.timing === null ? [] : [sample.timing.cores]));

  const bar = (value, limit, met) => ({ value, bar: limit, ok: met });
  const bars = {
    lateFrames: bar(timing.lateFrames, BARS.lateFrames, timing.lateFrames <= BARS.lateFrames),
    worstLaunchFrames: {
      ...bar(
        Math.round(timing.worstLaunchFrames * 100) / 100,
        BARS.worstLaunchFrames,
        timing.worstLaunchFrames <= BARS.worstLaunchFrames && timing.launches >= BARS.launches,
      ),
      launches: timing.launches,
      launchesWanted: BARS.launches,
    },
    longestGapMs: bar(
      tenth(record.longestGapMs),
      BARS.longestGapMs,
      Math.round(record.longestGapMs) <= BARS.longestGapMs,
    ),
  };
  const suspects = suspectsOf(samples);
  const thinSeconds = samples.filter((sample) => sample.playing < DECKS).length;
  const faults = [
    ...(thinSeconds > 0 ? [`fewer than ${DECKS} decks played in ${thinSeconds} samples`] : []),
    ...(suspects.restarts.length > 0 ? ['playback restarted'] : []),
    ...(timing.released === 0 ? ['no frame was released'] : []),
    ...Object.keys(done).flatMap((what) => (done[what] === 0 ? [`no ${what}`] : [])),
  ];
  // The other bars say nothing of a run that did not play and do what it was meant to.
  bars.faults = bar(faults, [], faults.length === 0);

  return {
    ok: Object.values(bars).every((entry) => entry.ok),
    bars,
    recorded: {
      cores: { median: tenth(median(cores)), max: tenth(Math.max(...cores)) },
      worstGapMs: tenth(timing.worstGapMs),
      jitterMs: Math.round(timing.jitterMs * 100) / 100,
      driftMs: tenth(timing.driftMs),
      worstLaunchMs: tenth(timing.worstLaunchMs),
      released: timing.released,
      framesDrawn: record.frames,
      medianDrawnGapMs: tenth(record.medianGapMs),
      playback: processFigures(processes.playback),
      page: processFigures(processes.page),
    },
    run: {
      minutes: MINUTES,
      scannedWhileMeasuring: SCAN,
      tunesScannedFirst: inUse,
      firstScanSeconds: scanSeconds,
      secondsScanningWhileMeasuring: samples.filter((sample) => sample.scanning).length,
      secondsWithFewerThanEightPlaying: thinSeconds,
      done,
    },
    suspects: {
      ...suspects,
      longGaps: {
        over: record.longGaps.length,
        longest: record.longGaps.sort((a, b) => b.gapMs - a.gapMs).slice(0, 8),
      },
      longestFrames: record.slowFrames.sort((a, b) => b.ms - a.ms).slice(0, 5),
    },
  };
}

const notes = [];
const lines = [];
let app;
let prepared;
let report;
try {
  if (!(MINUTES > 0)) throw new Error('--minutes takes a number above 0');
  const outputs = Array.from({ length: DECKS }, (_, place) => `SID ${place + 1}`);
  prepared = prepareApp({
    fakeMidi: { outputs: outputs.map((name) => ({ name })) },
    seed: {
      devices: outputs.map((output, place) => ({
        id: `device-${place}`,
        output,
        name: output,
        type: null,
        clock: 'pal',
        chips: ['6581'],
        on: true,
      })),
    },
    args: KEEP_DRAWING,
  });
  if (given('inspect')) delete prepared.env['LIVE_SID_INSPECT'];
  const folder = join(prepared.workDir, 'music');
  const tunes = { folder, list: writeTunes(folder, notes) };

  app = await electron.launch({
    executablePath: prepared.executablePath,
    args: [...prepared.args],
    env: prepared.env,
  });
  for (const stream of [app.process().stdout, app.process().stderr]) {
    stream?.on('data', (chunk) => lines.push(...String(chunk).split(/\r?\n/).filter(Boolean)));
  }
  const page =
    findAppPage(app.windows()) ?? (await app.waitForEvent('window', { predicate: isAppPage }));
  // The whole of the screen's work area, so that the grid draws all it can.
  await app.evaluate(({ BrowserWindow, screen }) => {
    BrowserWindow.getAllWindows()[0].setBounds(screen.getPrimaryDisplay().workArea);
  });
  await page.waitForTimeout(1000);
  await requireRaisedPriority(app, lines);

  const figures = await measure(page, app, tunes, notes);
  await requireRaisedPriority(app, lines);
  const electronVersion = await app.evaluate(() => process.versions.electron);
  const size = await page.evaluate(() => `${globalThis.innerWidth}x${globalThis.innerHeight}`);
  report = {
    ...figures,
    machine: {
      cpu: cpus()[0].model.trim(),
      logicalCores: cpus().length,
      memoryGb: Math.round(totalmem() / 2 ** 30),
      os: `${version()} ${release()} ${arch()}`,
      node: process.versions.node,
      electron: electronVersion,
      window: size,
    },
    tunes: tunes.list.map(({ role, source }) => `${role}: ${source}`),
    notes,
    playbackLog: lines.filter((line) => /\[playback\] (warn: (?!linked)|error:)/.test(line)),
  };
} catch (error) {
  console.error(`[measure] failed: ${error instanceof Error ? error.message : String(error)}`);
  for (const line of lines.slice(-20)) console.error(line);
  process.exitCode = 2;
} finally {
  await app?.close().catch(() => undefined);
  prepared?.dispose();
}

if (report !== undefined) {
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

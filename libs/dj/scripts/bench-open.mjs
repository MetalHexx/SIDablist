// Manual bench: how long the thread that plays a deck is held by a `load` over a playing tune, and
// by readying and starting, over a playing tune, one opened elsewhere. For the machine that
// matters rather than CI.
//
//   pnpm build
//   node libs/dj/scripts/bench-open.mjs [folder of .sid files] [--limit 500]
//
// Prints milliseconds at the 50th, 90th and 99th percentile, over the bundled tunes and, with a
// folder, over at most `--limit` of its tunes, spread evenly through it. Each time is the work from
// the command to the new tune's first frames. A `load` takes effect once the frames ahead of it
// have passed, so its time also holds the ordinary wakes until then. What a host runs on workers
// (opening, replays, scans) is left out. The sink is the real ASID sink over a port that discards,
// on a clock the bench moves, so no waiting is timed.

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ASID_MSG_SID_DATA, ASID_MSG_START, createAsidSink } from '@sidablist/asid';
import { PAL_PHI2_HZ, milliseconds, parseSidFile } from '@sidablist/core';
import { BUNDLED_TUNES, decodeBundledTune } from '../dist/__fixtures__/index.js';
import { createDj, createMixDj, openTune } from '../dist/index.js';

const BUNDLED_ROUNDS = 50;
const WARM_UP_ROUNDS = 5;
const STEP_MS = 10;
const PLAYING_MS = 200;
const MAX_LOAD_STEPS = 50;

const tick = () => new Promise((resolve) => setImmediate(resolve));
const never = () => new Promise(() => {});
const heavyWork = {
  replayRunner: () => ({ run: never, dispose() {} }),
  scanner: { scan: never, dispose() {} },
};

/** What a desk needs of its host, on a clock that moves only when the bench steps it. */
function host() {
  let now = 1000;
  let onWake = null;
  /** Since `restarts` was last called: whether a run has begun, and a frame of it gone out. */
  let begun = false;
  let sounded = false;
  const time = { now: () => milliseconds(now) };
  const port = {
    portId: 'null',
    supportsCancel: true,
    send(bytes) {
      if (bytes[2] === ASID_MSG_START) begun = true;
      else if (bytes[2] === ASID_MSG_SID_DATA && begun) sounded = true;
    },
    cancelPending: () => true,
  };
  const sink = createAsidSink(port, {
    time,
    scheduleAheadMs: milliseconds(15),
    holdMs: milliseconds(60),
  });
  const wake = () => onWake?.();
  const step = async () => {
    now += STEP_MS;
    wake();
    await tick();
  };
  return {
    plugs: {
      time,
      heavyWork,
      wake: {
        start: (_periodUs, callback) => (onWake = callback),
        stop: () => (onWake = null),
      },
    },
    output: { sink, targetClockHz: PAL_PHI2_HZ, lookaheadMs: 60 },
    wake,
    async play(ms) {
      await tick();
      for (let passed = 0; passed < ms; passed += STEP_MS) await step();
    },
    /** Runs `command` and then the wakes until the run it starts has put a frame out. */
    async restarts(command) {
      begun = false;
      sounded = false;
      command();
      await tick();
      for (let steps = 0; !sounded; steps++) {
        if (steps === MAX_LOAD_STEPS) throw new Error('no run started');
        await step();
      }
    },
  };
}

/** How long `work` takes, with everything it sets going. */
async function timed(work) {
  const start = performance.now();
  await work();
  return performance.now() - start;
}

/** A desk that loads, as a deck is given a tune today. */
function loadingDesk() {
  const { plugs, output, play, restarts } = host();
  const tunes = new Map();
  const loaded = new Set();
  const desk = createDj({
    ...plugs,
    fetchTune: (name) => Promise.resolve(tunes.get(name)),
    report: (message) => {
      if (message.kind === 'loaded') loaded.add(message.tune);
    },
  });
  desk.send({ kind: 'add-deck', deck: 'a' });
  desk.setOutput('a', output);
  const load = (tune) => desk.send({ kind: 'load', deck: 'a', ends: 'playing', ...tune });

  return {
    async measure(playing, next) {
      for (const { tune, bytes } of [playing, next]) tunes.set(tune, bytes);
      loaded.clear();
      load(playing.load);
      await play(PLAYING_MS);
      const ms = await timed(() => restarts(() => load(next.load)));
      await play(PLAYING_MS);
      if (!loaded.has(playing.tune) || !loaded.has(next.tune)) throw new Error('did not load');
      return ms;
    },
    dispose: () => desk.dispose(),
  };
}

/** A desk that mixes, as a deck is given a tune opened elsewhere. */
function mixingDesk() {
  const { plugs, output, wake, play } = host();
  const tunes = new Map();
  let picture = null;
  const desk = createMixDj({
    ...plugs,
    fetchTune: never,
    fetchOpened: (name) => Promise.resolve(tunes.get(name)),
    report: () => {},
    mixReport: (message) => (picture = message),
  });
  desk.send({ kind: 'add-deck', deck: 'a' });
  desk.setOutput('a', output);
  const ready = ({ tune, subtune }) =>
    desk.mix({
      kind: 'ready',
      deck: 'a',
      tag: tune,
      tune,
      subtune,
      trackLoop: null,
      grid: null,
      ratio: null,
    });
  const start = () => desk.mix({ kind: 'start', starts: [{ deck: 'a', from: 'next' }], beats: 0 });
  const expectPlaying = ({ tune }) => {
    const deck = picture?.decks[0];
    if (deck?.tag !== tune || deck.state !== 'playing') throw new Error('did not start');
  };

  return {
    async measure(playing, next) {
      for (const { tune, opened } of [playing, next]) tunes.set(tune, opened);
      ready(playing.load);
      await tick();
      start();
      await play(PLAYING_MS);
      expectPlaying(playing);
      const ms = await timed(async () => {
        ready(next.load);
        await tick();
        start();
        await tick();
        wake();
        await tick();
      });
      await play(PLAYING_MS);
      expectPlaying(next);
      return ms;
    },
    dispose: () => desk.dispose(),
  };
}

/** A tune as both desks take it: its bytes, and opened ahead of any timing. */
function prepare(name, bytes) {
  const subtune = parseSidFile(bytes).startSong;
  return { tune: name, bytes, opened: openTune(bytes, subtune), load: { tune: name, subtune } };
}

/** Times every pair of a playing and a next tune on both desks; a pair that fails is skipped. */
async function run(pairs) {
  const times = { load: [], opened: [] };
  let skipped = 0;
  let desks = null;
  for (const pair of pairs) {
    try {
      const [playing, next] = pair();
      desks ??= { load: loadingDesk(), opened: mixingDesk() };
      const load = await desks.load.measure(playing, next);
      const opened = await desks.opened.measure(playing, next);
      times.load.push(load);
      times.opened.push(opened);
    } catch {
      skipped++;
      desks?.load.dispose();
      desks?.opened.dispose();
      desks = null;
    }
  }
  desks?.load.dispose();
  desks?.opened.dispose();
  return { times, skipped };
}

function row({ times, skipped }) {
  const columns = { timed: times.load.length, skipped };
  for (const [kind, values] of Object.entries(times)) {
    const sorted = [...values].sort((a, b) => a - b);
    for (const p of [50, 90, 99]) {
      const value = sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))];
      columns[`${kind} p${p} ms`] = value === undefined ? '-' : Number(value.toFixed(2));
    }
  }
  return columns;
}

const args = process.argv.slice(2);
const at = args.indexOf('--limit');
const limit = at === -1 ? 500 : Number(args.splice(at, 2)[1]);
const [folder, ...extra] = args;
if (extra.length > 0 || !(limit > 0)) {
  console.error('usage: node libs/dj/scripts/bench-open.mjs [folder of .sid files] [--limit 500]');
  process.exit(1);
}

const bundled = BUNDLED_TUNES.map(({ id, base64 }) => prepare(id, decodeBundledTune(base64)));
/** Each bundled tune over the other, `rounds` times. */
const bundledPairs = (rounds) =>
  Array.from({ length: rounds }, () =>
    bundled.map((next, i) => () => [bundled[(i + 1) % bundled.length], next]),
  ).flat();

await run(bundledPairs(WARM_UP_ROUNDS));
const rows = { bundled: row(await run(bundledPairs(BUNDLED_ROUNDS))) };

if (folder !== undefined) {
  const files = readdirSync(folder, { recursive: true })
    .filter((file) => file.toLowerCase().endsWith('.sid'))
    .sort();
  const count = Math.min(limit, files.length);
  if (count === 0) {
    console.error(`no .sid file under ${folder}`);
    process.exit(1);
  }
  const pairs = Array.from({ length: count }, (_, i) => {
    const file = files[Math.floor((i * files.length) / count)];
    return () => [bundled[0], prepare(file, readFileSync(join(folder, file)))];
  });
  rows.folder = row(await run(pairs));
}

console.table(rows);

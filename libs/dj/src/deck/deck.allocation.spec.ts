import { createBeatClock } from '@sidablist/clock';
import { describe, expect, it } from 'vitest';
import type { JumpTarget } from '../messages/commands.js';
import { SETTING } from '../messages/setting-table.js';
import { Rig } from '../testing/harness.js';
import { ALLOCATION_NOISE_BYTES, measureAllocation } from '../testing/measure-allocation.js';

/**
 * Frames a pass renders. The engine's clock callback is handed each frame's due time, a fractional
 * double that V8 boxes: about 16 bytes a frame that nothing here can avoid. The pass is long enough
 * for a per-frame allocation of any size to show above the noise, and short enough that those boxes
 * do not reach it.
 */
const FRAMES = 5_000;
const PRESSES = 300;
/** Enough passes for the engine to have optimised everything the frame path reaches. */
const WARMUP_FRAMES = 8;
/** A pass of presses is short, so it takes many more to tier everything a press reaches up; code still being tiered up allocates. */
const WARMUP_PRESSES = 60;
const LONG_RUN_MS = 120_000;
/**
 * What a `setting` press may allocate on top of the noise. The command path is not the frame path:
 * validating a command and building its `landed` report allocate. A pass of `PRESSES` of them has
 * measured 223 to 239 KiB, about 40 KiB (some 130 bytes a press) more than the same presses of a
 * `nudge`, and too close to `ALLOCATION_NOISE_BYTES` to be held to it. This allowance covers that
 * difference about twice over. A picture built for each press does not fit in it, nor does a small
 * object for each frame a press re-renders or shapes again.
 */
const SETTING_PRESS_BYTES = 256;
/**
 * What a flush that shapes the held frames again may allocate on top of that. It is made between
 * ticks, not on the frame path, but it reaches every frame the sink holds: the due time it hands
 * the sink for each is a double V8 boxes. A flush of about seven frames has measured some 260 bytes;
 * this allows about a fifth more, so a small object for each frame it shapes does not fit.
 */
const RESHAPE_BYTES = 320;

describe('the frame path', { timeout: LONG_RUN_MS }, () => {
  it('allocates nothing over plain play with a restore point saved and an update made every frame', async () => {
    const rig = new Rig({ quiet: true });
    const { sink } = rig.addDeck('a', { lookaheadMs: 60 });
    await rig.load('a', 'still-time', { ends: 'playing' });
    const { time, wake } = rig;
    rig.advance(500);

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < FRAMES; i++) {
          time.ms += 20;
          sink!.advanceTo(time.ms);
          wake.fire();
        }
      },
      { warmup: WARMUP_FRAMES },
    );

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    rig.dispose();
  });

  it('allocates nothing in the re-render and the saves of presses that each rewind 120 ms of held frames', async () => {
    const rig = new Rig({ quiet: true });
    const { sink } = rig.addDeck('a', { lookaheadMs: 120 });
    await rig.load('a', 'still-time', { ends: 'playing' });
    const { time, wake, dj } = rig;
    rig.advance(500);
    // A nudge of 0 on a nudge that is already 0: each press lands, rewinds and re-renders, and
    // changes no field of the picture, so none is built.
    const release = { kind: 'nudge', deck: 'a', amount: 0 } as const;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < PRESSES; i++) {
          time.ms += 20;
          sink!.advanceTo(time.ms);
          dj.send(release);
          wake.fire();
        }
      },
      { warmup: WARMUP_PRESSES },
    );

    const rewinds = rig.picture().timing.rewinds;
    expect(rewinds).toBeGreaterThan(PRESSES * 8);
    expect(rig.picture().timing.rewoundFrames).toBeGreaterThan(rewinds * 4);
    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    rig.dispose();
  });
});

/**
 * How much more a frame a deck that follows a clock may measure than one that does not: half of one
 * boxed double, so anything boxed for every frame shows.
 */
const FOLLOWING_BYTES_A_FRAME = 8;

describe('the frame path of a deck that follows a clock', { timeout: LONG_RUN_MS }, () => {
  /** A quiet rig playing on a deck given a beat clock, following it or left on its own speed. */
  async function paced(follows: boolean) {
    const rig = new Rig({ quiet: true });
    const clock = createBeatClock({ bpm: 125 });
    const { deck, sink } = rig.openDeck('a', 60, { beatClock: clock });
    deck.receive({ kind: 'load', deck: 'a', tune: 'still-time', subtune: 1, ends: 'stopped' });
    await rig.settle();
    if (follows) {
      const grid = { beatFrames: 24, beatOneFrame: 0, startFrame: 0, endFrame: null };
      deck.repace((pace) => {
        pace.grid = grid;
        pace.follow(clock.beatAt(rig.time.ms));
      });
    }
    deck.receive({ kind: 'play', deck: 'a' });
    await rig.settle();
    rig.advance(500);
    return { rig, deck, sink };
  }

  it('allocates no more over plain play than a deck that does not follow', async () => {
    const measured: number[] = [];
    for (const follows of [false, true]) {
      const { rig, deck, sink } = await paced(follows);
      const { time } = rig;

      const { heapGrowthBytes, scavenges } = await measureAllocation(
        () => {
          for (let i = 0; i < FRAMES; i++) {
            time.ms += 20;
            sink.advanceTo(time.ms);
            deck.wake(time.ms);
          }
        },
        { warmup: WARMUP_FRAMES },
      );

      expect(deck.pace.following).toBe(follows);
      expect(scavenges).toBe(0);
      expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
      measured.push(heapGrowthBytes);
      rig.dispose();
    }

    const [plain, following] = measured;
    expect(following, `grew ${following} against ${plain}`).toBeLessThan(
      plain + FRAMES * FOLLOWING_BYTES_A_FRAME,
    );
  });
});

/** A quiet rig playing with offsets, holds, a pitch, a mute and a voice hold in force. */
async function shaped(lookaheadMs: number): Promise<Rig> {
  const rig = new Rig({ quiet: true });
  rig.addDeck('a', { lookaheadMs });
  await rig.load('a', 'still-time', { ends: 'playing' });
  rig.send({
    kind: 'settings',
    deck: 'a',
    settingsIn: 'main',
    changes: [
      { setting: SETTING.CUTOFF_OFFSET, value: 100 },
      { setting: SETTING.VOICE_1_FREQUENCY_OFFSET, value: 30 },
      { setting: SETTING.VOICE_2_WAVEFORM_HOLD, value: 4 },
      { setting: SETTING.VOLUME_HOLD, value: 9 },
      { setting: SETTING.KEY, value: 3 },
      { setting: SETTING.VOICE_1_COARSE, value: 2 },
      { setting: SETTING.VOICE_3_FINE, value: 20 },
      { setting: SETTING.VOICE_3_MUTE, value: 1 },
    ],
  });
  rig.send({ kind: 'voice-hold', deck: 'a', voice: 0, held: true });
  await rig.microtasks();
  rig.advance(500);
  expect(rig.picture().settings.main).toHaveLength(8);
  return rig;
}

describe('the frame path with the tune shaped', { timeout: LONG_RUN_MS }, () => {
  it('allocates nothing over plain play with offsets, holds, a pitch and a voice hold in force', async () => {
    const rig = await shaped(60);
    const { time, wake } = rig;
    const sink = rig.sinks.get('a')!;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < FRAMES; i++) {
          time.ms += 20;
          sink.advanceTo(time.ms);
          wake.fire();
        }
      },
      { warmup: WARMUP_FRAMES },
    );

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    rig.dispose();
  });

  it('allocates nothing in the saves of presses that rewind it', async () => {
    const rig = await shaped(120);
    const { time, wake, dj } = rig;
    const sink = rig.sinks.get('a')!;
    const release = { kind: 'nudge', deck: 'a', amount: 0 } as const;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < PRESSES; i++) {
          time.ms += 20;
          sink.advanceTo(time.ms);
          dj.send(release);
          wake.fire();
        }
      },
      { warmup: WARMUP_PRESSES },
    );

    const rewinds = rig.picture().timing.rewinds;
    expect(rewinds).toBeGreaterThan(PRESSES * 8);
    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    rig.dispose();
  });

  it('stays inside the command budget over presses that set a value already in force', async () => {
    const rig = await shaped(120);
    const { time, wake, dj } = rig;
    const sink = rig.sinks.get('a')!;
    // The cutoff offset `shaped` set: each press lands, shapes the held frames again, applies it to
    // the engine and changes no field of the picture.
    const press = {
      kind: 'setting',
      deck: 'a',
      setting: SETTING.CUTOFF_OFFSET,
      value: 100,
    } as const;
    const rewinds = rig.picture().timing.rewinds;
    const pictures = rig.ofKind('picture').length;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < PRESSES; i++) {
          time.ms += 20;
          sink.advanceTo(time.ms);
          dj.send(press);
          wake.fire();
        }
      },
      { warmup: WARMUP_PRESSES },
    );

    expect(rig.ofKind('picture')).toHaveLength(pictures);
    expect(rig.picture().timing.rewinds).toBe(rewinds);
    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(
      ALLOCATION_NOISE_BYTES + PRESSES * (SETTING_PRESS_BYTES + RESHAPE_BYTES),
    );
    rig.dispose();
  });

  it('stays inside the command budget over a sweep of the key that goes out and back every frame', async () => {
    const rig = await shaped(120);
    const { time, wake, dj } = rig;
    const sink = rig.sinks.get('a')!;
    // Out and back in one turn: the flush shapes the held frames once, with each change landing in
    // turn, and the list ends where it began, so no picture is built. A pitch is the one setting
    // whose value is worked out for every voice, on every frame it reaches.
    const sweep = [
      { kind: 'setting', deck: 'a', setting: SETTING.KEY, value: -2 },
      { kind: 'setting', deck: 'a', setting: SETTING.KEY, value: 3 },
    ] as const;
    const rewinds = rig.picture().timing.rewinds;
    const pictures = rig.ofKind('picture').length;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < PRESSES; i++) {
          time.ms += 20;
          sink.advanceTo(time.ms);
          for (const press of sweep) dj.send(press);
          wake.fire();
        }
      },
      { warmup: WARMUP_PRESSES },
    );

    expect(rig.ofKind('picture')).toHaveLength(pictures);
    expect(rig.picture().timing.rewinds).toBe(rewinds);
    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(
      ALLOCATION_NOISE_BYTES + PRESSES * (sweep.length * SETTING_PRESS_BYTES + RESHAPE_BYTES),
    );
    rig.dispose();
  });
});

/**
 * A deck with a loop running boxes the `lapProgress` of every update it reports (and, for a length
 * that is not whole, the lap phase and length it is worked out from): up to about 70 bytes a frame
 * over the due time's 16. The pass is shorter than the plain one so those boxes stay under the
 * budget, and still long enough for an allocation of a hundred bytes a frame to show above it.
 */
const LOOP_FRAMES = 2_000;
/** Handed off between this many times in a pass, with a press for each: each landing builds its pictures. */
const HAND_OFFS = 8;
const FRAMES_PER_HAND_OFF = 25;

/** Loops the allocation specs run: two whole ones to hand off between, and one whose length is not whole. */
const LOOP_A: JumpTarget = { startFrame: 500, endFrame: 510 };
const LOOP_B: JumpTarget = { startFrame: 1000, endFrame: 1010 };
const FRACTIONAL: JumpTarget = { startFrame: 500, endFrame: 517.4 };

/** A quiet rig whose deck has `target` running as a loop, with 500 and 1000 ready. */
async function looping(target: JumpTarget): Promise<Rig> {
  const rig = new Rig({ quiet: true });
  rig.addDeck('a', { lookaheadMs: 60 });
  await rig.load('a', 'still-time', { ends: 'playing' });
  rig.send({ kind: 'targets', deck: 'a', frames: [500, 1000] });
  await rig.settle();
  rig.advance(300);
  rig.send({ kind: 'hot-cue', deck: 'a', target });
  await rig.microtasks();
  rig.advance(100);
  expect(rig.picture().loop).toMatchObject({ startFrame: target.startFrame });
  return rig;
}

describe('the frame path with a loop running', () => {
  for (const [name, target] of [
    ['whole', LOOP_A],
    ['not whole', FRACTIONAL],
  ] as const) {
    it(`allocates nothing but boxed numbers over the laps of a loop whose length is ${name}`, async () => {
      const rig = await looping(target);
      const { time, wake } = rig;
      const sink = rig.sinks.get('a')!;
      const before = rig.picture().timing.framesDelivered;

      const { heapGrowthBytes, scavenges } = await measureAllocation(
        () => {
          for (let i = 0; i < LOOP_FRAMES; i++) {
            time.ms += 20;
            sink.advanceTo(time.ms);
            wake.fire();
          }
        },
        { warmup: WARMUP_FRAMES },
      );

      expect(rig.picture().timing.framesDelivered).toBeGreaterThan(before + LOOP_FRAMES);
      expect(rig.picture().loop).toMatchObject({ startFrame: target.startFrame });
      expect(scavenges).toBe(0);
      expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
      rig.dispose();
    });
  }

  it('reads each queued landing from the hand-offs, and builds a picture only where something changed', async () => {
    const rig = await looping(LOOP_A);
    const { time, wake, dj } = rig;
    const sink = rig.sinks.get('a')!;
    const queueB = { kind: 'hot-cue', deck: 'a', target: LOOP_B } as const;
    const queueA = { kind: 'hot-cue', deck: 'a', target: LOOP_A } as const;
    const pass = (): void => {
      for (let i = 0; i < HAND_OFFS; i++) {
        dj.send(i % 2 === 0 ? queueB : queueA);
        for (let frame = 0; frame < FRAMES_PER_HAND_OFF; frame++) {
          time.ms += 20;
          sink.advanceTo(time.ms);
          wake.fire();
        }
      }
    };

    const { heapGrowthBytes, scavenges } = await measureAllocation(pass, {
      warmup: WARMUP_PRESSES,
    });

    // Each press queued the other loop, which landed at the wrap: the deck ends where it began.
    expect(rig.picture().loop).toMatchObject({ startFrame: 500 });
    expect(rig.picture().queued).toBeNull();
    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);

    // What a pass reports: a picture for each press (a target queued) and for each landing (a loop
    // running, nothing queued), and none on the frames between.
    const pictures = (): number => rig.ofKind('picture').length;
    const built = pictures();
    pass();
    expect(pictures() - built).toBeLessThanOrEqual(HAND_OFFS * 2);
    expect(pictures() - built).toBeGreaterThanOrEqual(HAND_OFFS);
    rig.dispose();
  });
});

/**
 * A tick under the hand asks the rate source, which runs inside the engine's tick: it reads and
 * writes the hand's numbers and allocates nothing of its own. What the pass allocates is what a
 * loop's does (the boxed doubles the engine hands it and takes back, the update's lap progress
 * and, while slip counts, its position), so the pass is no longer than a loop's.
 */
const HAND_FRAMES = 1_500;

/** A wrapping loop the record can be thrown round for as long as a pass lasts, inside the register record's reach. */
const WRAPPING: JumpTarget = { startFrame: 100, endFrame: 120, wraps: true };

describe('the frame path with the hand on the record', () => {
  /** A quiet rig whose deck loops with slip on, so a hand on the record is a nested departure. */
  async function handOnLoop(): Promise<Rig> {
    const rig = new Rig({ quiet: true });
    rig.addDeck('a', { lookaheadMs: 60 });
    await rig.load('a', 'still-time', { ends: 'playing' });
    rig.send({ kind: 'targets', deck: 'a', frames: [100] });
    await rig.settle();
    rig.advance(300);
    rig.send({ kind: 'slip', deck: 'a', on: true });
    rig.send({ kind: 'hot-cue', deck: 'a', target: WRAPPING });
    await rig.microtasks();
    rig.advance(100);
    rig.send({ kind: 'hand-touch', deck: 'a', atMs: rig.time.ms });
    await rig.microtasks();
    rig.advance(100);
    expect(rig.picture().hand).toBe('down');
    return rig;
  }

  it('allocates nothing but boxed numbers over the ticks of a hand that holds the record, and of a throw', async () => {
    const rig = await handOnLoop();
    const { time, wake } = rig;
    const sink = rig.sinks.get('a')!;
    const tick = (): void => {
      time.ms += 20;
      sink.advanceTo(time.ms);
      wake.fire();
    };

    for (const phase of ['held', 'thrown'] as const) {
      if (phase === 'thrown') {
        // With slip on a lift lands the deck on the count; off, it throws. A grip this long keeps
        // the throw at its release speed for the whole pass.
        rig.send({ kind: 'slip', deck: 'a', on: false });
        rig.send({ kind: 'hand-move', deck: 'a', travelFrames: 4, atMs: 100 });
        rig.send({ kind: 'hand-move', deck: 'a', travelFrames: 8, atMs: 120 });
        rig.send({ kind: 'hand-lift', deck: 'a', atMs: 130, gripSeconds: 1_000_000 });
        await rig.microtasks();
        rig.advance(100);
        expect(rig.picture().hand).toBe('thrown');
      }
      const before = rig.picture().timing.framesDelivered;

      const { heapGrowthBytes, scavenges } = await measureAllocation(
        () => {
          for (let i = 0; i < HAND_FRAMES; i++) tick();
        },
        { warmup: WARMUP_FRAMES },
      );

      expect(rig.picture().timing.framesDelivered).toBeGreaterThan(before + HAND_FRAMES);
      expect(rig.picture().hand).toBe(phase === 'held' ? 'down' : 'thrown');
      expect(scavenges, `${phase} scavenged`).toBe(0);
      expect(heapGrowthBytes, `${phase} grew ${heapGrowthBytes}`).toBeLessThan(
        ALLOCATION_NOISE_BYTES,
      );
    }
    rig.dispose();
  });

  it('allocates nothing in the saves of presses that rewind a hand that is down', async () => {
    const rig = await handOnLoop();
    const { time, wake, dj } = rig;
    const sink = rig.sinks.get('a')!;
    // A hand move to where the hand already is: it lands, rewinds and re-renders, and changes
    // nothing a picture holds.
    const hold = { kind: 'hand-move', deck: 'a', travelFrames: 0, atMs: 0 } as const;

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < PRESSES; i++) {
          time.ms += 20;
          sink.advanceTo(time.ms);
          dj.send(hold);
          wake.fire();
        }
      },
      { warmup: WARMUP_PRESSES },
    );

    expect(rig.picture().timing.rewinds).toBeGreaterThan(PRESSES * 4);
    expect(rig.picture().hand).toBe('down');
    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    rig.dispose();
  });
});

/**
 * A quiet rig playing Insid3-out (a frame every 9.975 ms from time 1000, a note start every 12
 * frames) with a run of taps held and the grid they fitted in force: both are in every restore
 * point, and every delivered frame is written into the history a tap marks from.
 */
async function tapped(lookaheadMs: number): Promise<Rig> {
  const rig = new Rig({ quiet: true });
  rig.addDeck('a', { lookaheadMs });
  await rig.load('a', 'insid3-out', { ends: 'playing' });
  rig.advance(2500);
  // Frame 64 delivers the position 65, a note start; each tap after it is a beat (12 frames) on.
  const firstMs = 1000 + 9.975 * 64 + 1;
  for (let beat = 0; beat < 5; beat++) {
    rig.send({ kind: 'tap', deck: 'a', atMs: firstMs + 119.7 * beat });
    await rig.microtasks();
    rig.advance(20);
  }
  rig.advance(500);
  expect(rig.picture().grid).toMatchObject({ beatFrames: 12 });
  return rig;
}

/** Insid3-out delivers two frames a tick of 20 ms, so a pass of half the ticks renders as many frames as the others. */
const TAPPED_TICKS = FRAMES / 2;

describe(
  'the frame path with a run of taps and the grid they fitted',
  { timeout: LONG_RUN_MS },
  () => {
    it('allocates nothing over plain play', async () => {
      const rig = await tapped(60);
      const { time, wake } = rig;
      const sink = rig.sinks.get('a')!;

      const { heapGrowthBytes, scavenges } = await measureAllocation(
        () => {
          for (let i = 0; i < TAPPED_TICKS; i++) {
            time.ms += 20;
            sink.advanceTo(time.ms);
            wake.fire();
          }
        },
        { warmup: WARMUP_FRAMES },
      );

      expect(scavenges).toBe(0);
      expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
      rig.dispose();
    });

    it('allocates nothing in the saves of presses that rewind it', async () => {
      const rig = await tapped(120);
      const { time, wake, dj } = rig;
      const sink = rig.sinks.get('a')!;
      const release = { kind: 'nudge', deck: 'a', amount: 0 } as const;

      const { heapGrowthBytes, scavenges } = await measureAllocation(
        () => {
          for (let i = 0; i < PRESSES; i++) {
            time.ms += 20;
            sink.advanceTo(time.ms);
            dj.send(release);
            wake.fire();
          }
        },
        { warmup: WARMUP_PRESSES },
      );

      expect(rig.picture().timing.rewinds).toBeGreaterThan(PRESSES * 4);
      expect(scavenges).toBe(0);
      expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
      rig.dispose();
    });
  },
);

describe('the frame path after a grid changes', { timeout: LONG_RUN_MS }, () => {
  it('allocates nothing over plain play once a grid has been given, changed and cleared', async () => {
    const rig = await tapped(60);
    const { time, wake, dj } = rig;
    const sink = rig.sinks.get('a')!;
    for (const grid of [
      { beatFrames: 16, beatOneFrame: 3 },
      null,
      { beatFrames: 8, beatOneFrame: 1 },
    ]) {
      dj.send({ kind: 'grid', deck: 'a', grid });
      await rig.microtasks();
      rig.advance(40);
    }
    expect(rig.picture().grid).toEqual({ beatFrames: 8, beatOneFrame: 1 });

    const { heapGrowthBytes, scavenges } = await measureAllocation(
      () => {
        for (let i = 0; i < TAPPED_TICKS; i++) {
          time.ms += 20;
          sink.advanceTo(time.ms);
          wake.fire();
        }
      },
      { warmup: WARMUP_FRAMES },
    );

    expect(scavenges).toBe(0);
    expect(heapGrowthBytes, `grew ${heapGrowthBytes}`).toBeLessThan(ALLOCATION_NOISE_BYTES);
    rig.dispose();
  });
});

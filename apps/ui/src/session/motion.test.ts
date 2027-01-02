import type { ClipProgress, TuneFacts } from '@live-sid/core';
import { describe, expect, it } from 'vitest';
import { createMotion, placeOf } from './motion.js';

// 1000 frames of 20 ms: 20 s a turn at the tune's own speed, which is 0.05 frames a millisecond.
const facts: TuneFacts = { lengthFrames: 1000, repeatFrame: 200, frameMs: 20, bpm: 125 };

const playing = (clip = 'a', changes: Partial<ClipProgress> = {}): ClipProgress => ({
  deck: `deck-${clip}`,
  clip,
  position: 100,
  lap: 0,
  framesPerMs: 0.05,
  ...changes,
});

const paused = (clip = 'a') => playing(clip, { framesPerMs: 0 });

function fakeClock() {
  let now = 0;
  let last = 0;
  const frames = new Map<number, () => void>();
  return {
    now: () => now,
    request(frame: () => void) {
      frames.set(++last, frame);
      return last;
    },
    cancel(handle: number) {
      frames.delete(handle);
    },
    /** How many frames are asked for. */
    waiting: () => frames.size,
    advance(ms: number) {
      now += ms;
      const due = [...frames.values()];
      frames.clear();
      for (const frame of due) frame();
    },
  };
}

/** A motion on screen that knows the clips `a` and `b`. */
function motionOf(bpm: number | null = 125) {
  const clock = fakeClock();
  const motion = createMotion(clock);
  motion.know(
    new Map([
      ['a', { facts, bpm }],
      ['b', { facts, bpm }],
    ]),
  );
  motion.show(true);
  return { clock, motion };
}

describe('placeOf', () => {
  it('runs on from the report at its speed', () => {
    expect(placeOf(playing(), 200, facts, 125)).toEqual({ frames: 110, seconds: 17.8, lap: 0 });
  });

  it('takes a repeat from the report that says so', () => {
    const repeated = playing('a', { position: 200, lap: 1 });
    expect(placeOf(repeated, 100, facts, 125)).toEqual({ frames: 205, seconds: 15.9, lap: 1 });
  });

  it('holds at the end of a turn, whether the tune repeats or ends', () => {
    const late = playing('a', { position: 990 });
    expect(placeOf(late, 5_000, facts, 125)).toMatchObject({ frames: 1000, seconds: 0 });
    const ending = { ...facts, repeatFrame: null };
    expect(placeOf(late, 5_000, ending, 125)).toMatchObject({ frames: 1000, seconds: 0 });
  });

  it('counts up when no end is known', () => {
    const open = { ...facts, lengthFrames: null, repeatFrame: null };
    expect(placeOf(playing('a', { position: 990 }), 200, open, 125)).toMatchObject({
      frames: 1000,
      seconds: 20,
    });
  });

  it('stands still while paused, timed at the speed its deck would play it', () => {
    expect(placeOf(paused(), 5_000, facts, 150)).toMatchObject({ frames: 100, seconds: 15 });
  });

  it('times a paused clip at the tune’s own speed when a tempo is not known', () => {
    expect(placeOf(paused(), 0, facts, null).seconds).toBe(18);
    expect(placeOf(paused(), 0, { ...facts, bpm: null }, 150).seconds).toBe(18);
  });

  it('takes twice as long at half time', () => {
    const half = playing('a', { framesPerMs: 0.025 });
    expect(placeOf(half, 0, facts, 62.5).seconds).toBe(36);
    expect(placeOf(paused(), 0, facts, 62.5).seconds).toBe(36);
  });
});

describe('the frame loop', () => {
  it('is one however many clips move and however many listen', () => {
    const { clock, motion } = motionOf();
    motion.position('a')(() => undefined);
    motion.time('a')(() => undefined);
    motion.position('b')(() => undefined);
    motion.report({ clips: [playing('a'), playing('b')] });
    expect(clock.waiting()).toBe(1);
    clock.advance(16);
    expect(clock.waiting()).toBe(1);
  });

  it('paints as the clip moves', () => {
    const { clock, motion } = motionOf();
    const frames: number[] = [];
    motion.position('a')((value) => frames.push(value));
    motion.report({ clips: [playing()] });
    clock.advance(200);
    clock.advance(200);
    expect(frames).toEqual([100, 110, 120]);
  });

  it('stops while everything is paused', () => {
    const { clock, motion } = motionOf();
    motion.position('a')(() => undefined);
    motion.report({ clips: [paused()] });
    expect(clock.waiting()).toBe(0);
    motion.report({ clips: [playing()] });
    expect(clock.waiting()).toBe(1);
    motion.report({ clips: [paused()] });
    expect(clock.waiting()).toBe(0);
  });

  it('stops while hidden, though a report still paints', () => {
    const { clock, motion } = motionOf();
    const frames: number[] = [];
    motion.position('a')((value) => frames.push(value));
    motion.report({ clips: [playing()] });
    motion.show(false);
    expect(clock.waiting()).toBe(0);
    motion.report({ clips: [playing('a', { position: 300 })] });
    expect(frames).toEqual([100, 300]);
    motion.show(true);
    expect(clock.waiting()).toBe(1);
  });

  it('runs only while somebody listens', () => {
    const { clock, motion } = motionOf();
    motion.report({ clips: [playing()] });
    expect(clock.waiting()).toBe(0);
    const stop = motion.position('a')(() => undefined);
    expect(clock.waiting()).toBe(1);
    stop();
    expect(clock.waiting()).toBe(0);
  });

  it('ends with the motion', () => {
    const { clock, motion } = motionOf();
    motion.position('a')(() => undefined);
    motion.report({ clips: [playing()] });
    motion.dispose();
    expect(clock.waiting()).toBe(0);
  });
});

describe('painters', () => {
  it('give a text only when it changes', () => {
    const { clock, motion } = motionOf();
    const times: string[] = [];
    const laps: string[] = [];
    motion.time('a')((text) => times.push(text));
    motion.lap('a')((text) => laps.push(text));
    motion.report({ clips: [playing()] });
    clock.advance(16);
    motion.report({ clips: [playing('a', { position: 101 })] });
    clock.advance(1_000);
    expect(times).toEqual(['−0:18', '−0:17']);
    expect(laps).toEqual(['×1']);
  });

  it('are given the place at once when they subscribe late', () => {
    const { clock, motion } = motionOf();
    motion.report({ clips: [playing()] });
    clock.advance(200);
    const frames: number[] = [];
    motion.position('a')((value) => frames.push(value));
    expect(frames).toEqual([110]);
  });

  it('show the time left of a paused clip at the speed it was playing at', () => {
    const { motion } = motionOf(150);
    const times: string[] = [];
    motion.time('a')((text) => times.push(text));
    motion.report({ clips: [playing('a', { framesPerMs: 0.06 })] });
    motion.report({ clips: [paused()] });
    expect(times).toEqual(['−0:15']);
  });

  it('follow a change of the deck’s tempo while paused', () => {
    const { motion } = motionOf();
    const times: string[] = [];
    motion.time('a')((text) => times.push(text));
    motion.report({ clips: [paused()] });
    motion.know(new Map([['a', { facts, bpm: 150 }]]));
    expect(times).toEqual(['−0:18', '−0:15']);
  });
});

describe('the functions for a clip', () => {
  it('keep their identity across reports and unsubscribing', () => {
    const { motion } = motionOf();
    const position = motion.position('a');
    const time = motion.time('a');
    const lap = motion.lap('a');
    position(() => undefined)();
    motion.report({ clips: [playing()] });
    motion.report({ clips: [] });
    expect(motion.position('a')).toBe(position);
    expect(motion.time('a')).toBe(time);
    expect(motion.lap('a')).toBe(lap);
    expect(motion.position('b')).not.toBe(position);
  });

  it('are forgotten once the clip is neither loaded nor listened to', () => {
    const { motion } = motionOf();
    const position = motion.position('a');
    const stop = position(() => undefined);
    motion.know(new Map());
    expect(motion.position('a')).toBe(position);
    stop();
    expect(motion.position('a')).not.toBe(position);
  });
});

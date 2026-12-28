import { describe, it, expect } from 'vitest';
import { createRegisterFrame } from '../registers/register-frame.js';
import { createC64Machine } from '../cpu/c64-machine.js';
import { VOICE_CONTROL_REGISTERS } from '../registers/sid-constants.js';
import type { SidFile } from '../sid/sid-file.model.js';
import { frames } from '../units.js';
import { replayToFrame } from './replay-to-frame.js';

interface CodeBlock {
  readonly at: number;
  readonly bytes: readonly number[];
}

interface TuneOptions {
  playAddress?: number;
  songs?: number;
  speedFlags?: number;
  blocks: readonly CodeBlock[];
}

/** Assembles hand-written blocks into a `SidFile` whose payload is the machine's memory image. */
function tune(options: TuneOptions): SidFile {
  const loadAddress = 0x1000;
  const codeEnd = options.blocks.reduce(
    (end, block) => Math.max(end, block.at + block.bytes.length),
    loadAddress,
  );
  const data = new Uint8Array(codeEnd - loadAddress);
  for (const block of options.blocks) {
    data.set(block.bytes, block.at - loadAddress);
  }

  return {
    format: 'PSID',
    version: 2,
    loadAddress,
    initAddress: loadAddress,
    playAddress: options.playAddress ?? 0x1010,
    songs: options.songs ?? 1,
    startSong: 1,
    speedFlags: options.speedFlags ?? 0,
    name: '',
    author: '',
    released: '',
    clock: 'pal',
    chips: [{ address: 0xd400, model: 'unknown' }],
    fm: false,
    panning: { layout: 'standard', mode: 'direct' },
    songLengthsMs: null,
    musPlayer: false,
    data,
  };
}

const RTS = 0x60;

/** init sets each voice's control register once, non-zero; play increments a zero-page counter and
 *  stores it into $D400 every frame, so the accumulated state names how many frames actually ran. */
function counterTune(): SidFile {
  return tune({
    blocks: [
      {
        at: 0x1000,
        bytes: [
          0xa9,
          0x11, // LDA #$11
          0x8d,
          0x04,
          0xd4, // STA $D404 (voice 1 control)
          0x8d,
          0x0b,
          0xd4, // STA $D40B (voice 2 control)
          0x8d,
          0x12,
          0xd4, // STA $D412 (voice 3 control)
          RTS,
        ],
      },
      {
        at: 0x1010,
        bytes: [
          0xe6,
          0xfb, // INC $FB
          0xa5,
          0xfb, // LDA $FB
          0x8d,
          0x00,
          0xd4, // STA $D400
          RTS,
        ],
      },
    ],
  });
}

/** The play routine never returns, so the frame burns its whole cycle budget. */
function runawayTune(): SidFile {
  return tune({
    blocks: [
      { at: 0x1000, bytes: [RTS] },
      { at: 0x1010, bytes: [0x4c, 0x10, 0x10] }, // JMP $1010
    ],
  });
}

/** A header play address of 0 means the tune installs its own vector during init; this one's init
 *  returns without installing anything, so there is nothing to call each frame. */
function unplayableTune(): SidFile {
  return tune({ playAddress: 0, blocks: [{ at: 0x1000, bytes: [RTS] }] });
}

/**
 * The live path this replaces: a machine and frame built together, initialised, then run forward
 * frame by frame with each snapshot discarded. What `replayToFrame` has to reproduce exactly.
 */
function runLive(file: SidFile, subtune: number, frameCount: number) {
  const frame = createRegisterFrame();
  const machine = createC64Machine(file, frame);
  machine.initSubtune(subtune);
  for (let i = 0; i < frameCount; i++) {
    machine.runFrame();
    frame.takeSnapshot();
  }
  return { machine: machine.snapshot(), registers: frame.snapshotValues() };
}

describe('replayToFrame', () => {
  it('lands on the same machine and register state the live path reaches at that frame', () => {
    const file = counterTune();

    const replayed = replayToFrame(file, 1, frames(40), [false, false, false]);
    const live = runLive(file, 1, 40);

    expect(replayed.frame).toBe(40);
    expect(replayed.registers.values).toEqual(live.registers.values);
    expect(replayed.machine.memory).toEqual(live.machine.memory);
    expect(replayed.machine.cpu).toEqual(live.machine.cpu);
    expect(replayed.machine.playAddress).toBe(live.machine.playAddress);
    expect(replayed.machine.chips).toEqual(live.machine.chips);
  });

  it('is deterministic: the same request twice gives the same answer', () => {
    const file = counterTune();

    const first = replayToFrame(file, 1, frames(25), [false, false, false]);
    const second = replayToFrame(file, 1, frames(25), [false, false, false]);

    expect(second.registers.values).toEqual(first.registers.values);
    expect(second.machine.memory).toEqual(first.machine.memory);
  });

  it('actually runs the frames rather than stopping at init', () => {
    const file = counterTune();

    const shallow = replayToFrame(file, 1, frames(3), [false, false, false]);
    const deep = replayToFrame(file, 1, frames(30), [false, false, false]);

    // $D400 carries the play-call count, so the two must differ — a replay that never ran a frame
    // would leave both at init's state and pass every equality check above by coincidence.
    expect(deep.registers.values[0]).not.toBe(shallow.registers.values[0]);
  });

  it('runs no frames at all for a target of 0', () => {
    const result = replayToFrame(counterTune(), 1, frames(0), [false, false, false]);
    const live = runLive(counterTune(), 1, 0);

    expect(result.frame).toBe(0);
    expect(result.registers.values).toEqual(live.registers.values);
  });

  it('clamps a negative or fractional target to a whole frame at or after the start', () => {
    expect(replayToFrame(counterTune(), 1, frames(-12), [false, false, false]).frame).toBe(0);
    expect(replayToFrame(counterTune(), 1, frames(7.4), [false, false, false]).frame).toBe(7);
  });

  it('holds a muted voice at 0 throughout, leaving the others live', () => {
    const result = replayToFrame(counterTune(), 1, frames(20), [false, true, false]);

    const [voice0, voice1, voice2] = VOICE_CONTROL_REGISTERS.map(
      (register) => result.registers.values[register],
    );
    expect(voice1).toBe(0);
    expect(voice0).toBeGreaterThan(0);
    expect(voice2).toBeGreaterThan(0);
  });

  it('reports an init that cannot produce a playable machine', () => {
    expect(() => replayToFrame(unplayableTune(), 1, frames(10), [false, false, false])).toThrow(
      /^jump to frame 10 failed during init — /,
    );
  });

  it('reports a replayed frame that never returns, rather than the frame count it managed', () => {
    expect(() => replayToFrame(runawayTune(), 1, frames(5), [false, false, false])).toThrow(
      'jump to frame 5 exceeded its cycle budget during replay',
    );
  });

  it('reports a subtune the tune does not have', () => {
    expect(() => replayToFrame(counterTune(), 4, frames(10), [false, false, false])).toThrow(
      /^jump to frame 10 failed during init — /,
    );
  });
});

/** init programs CIA 1 timer A for exactly two play calls per frame, and the header says CIA-timed. */
function doubleSpeedTune(): SidFile {
  return tune({
    speedFlags: 1,
    blocks: [
      { at: 0x1000, bytes: [0xa9, 0x63, 0x8d, 0x04, 0xdc, 0xa9, 0x26, 0x8d, 0x05, 0xdc, RTS] },
      { at: 0x1010, bytes: [RTS] },
    ],
  });
}

/** init programs CIA 1 timer A to a latch of $1FFD, so 19656 / 8190 = 2.4 calls per frame — a rate
 *  that does not divide the frame evenly. */
function fractionalSpeedTune(): SidFile {
  return tune({
    speedFlags: 1,
    blocks: [
      { at: 0x1000, bytes: [0xa9, 0xfd, 0x8d, 0x04, 0xdc, 0xa9, 0x1f, 0x8d, 0x05, 0xdc, RTS] },
      { at: 0x1010, bytes: [RTS] },
    ],
  });
}

describe('replayToFrame from a start image', () => {
  const unmuted = [false, false, false];

  describe.each([
    ['a counting tune', counterTune],
    ['a double-speed tune', doubleSpeedTune],
    ['a fractional-speed tune', fractionalSpeedTune],
  ])('on %s', (_name, build) => {
    it('lands byte-identical to a replay from the top, in memory, registers and CPU state', () => {
      const file = build();

      const straight = replayToFrame(file, 1, frames(90), unmuted);
      const chained = replayToFrame(
        file,
        1,
        frames(90),
        unmuted,
        replayToFrame(file, 1, frames(35), unmuted),
      );

      expect(chained.frame).toBe(90);
      expect(chained.machine.memory).toEqual(straight.machine.memory);
      expect(chained.registers.values).toEqual(straight.registers.values);
      expect(chained.machine.cpu).toEqual(straight.machine.cpu);
      expect(chained).toEqual(straight);
    });

    it('stays identical across a chain of starts, each built from the one before', () => {
      const file = build();

      const first = replayToFrame(file, 1, frames(20), unmuted);
      const second = replayToFrame(file, 1, frames(55), unmuted, first);
      const third = replayToFrame(file, 1, frames(70), unmuted, second);

      expect(third).toEqual(replayToFrame(file, 1, frames(70), unmuted));
    });
  });

  it('returns the start image’s own state when the target is its frame', () => {
    const file = counterTune();
    const start = replayToFrame(file, 1, frames(30), unmuted);

    expect(replayToFrame(file, 1, frames(30), unmuted, start)).toEqual(start);
  });

  it('runs only the frames after the start', () => {
    const file = counterTune();
    const start = replayToFrame(file, 1, frames(30), unmuted);

    const chained = replayToFrame(file, 1, frames(31), unmuted, start);

    // $D400 carries the play-call count: one more call than the start image, not 31 from init.
    expect(chained.registers.values[0]).toBe(start.registers.values[0] + 1);
  });

  it('refuses a start image past the target with the replay error text', () => {
    const file = counterTune();
    const start = replayToFrame(file, 1, frames(30), unmuted);

    expect(() => replayToFrame(file, 1, frames(20), unmuted, start)).toThrow(
      /^jump to frame 20 failed during replay — /,
    );
  });
});

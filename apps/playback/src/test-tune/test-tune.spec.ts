import { createC64Machine, parseSidFile } from '@sidablist/core';
import { TEST_STEPS, type ChipModel } from '@live-sid/core';
import { describe, expect, it } from 'vitest';
import { DRIVER, SCRIPT_ADDRESS } from './driver.js';
import {
  TEST_TUNE_LOOP_FRAMES,
  TEST_TUNE_STEP_FRAMES,
  buildTestTune,
  testStepAt,
} from './test-tune.js';

const GATE_REGISTERS = [4, 11, 18];
const FILTER_CUTOFF_HIGH = 22;
const FILTER_ROUTING = 23;

/** Runs the tune on the real 6502 and returns each frame's writes, in order. */
function playFrames(model: ChipModel, frames: number): { register: number; value: number }[][] {
  const writes: { register: number; value: number }[][] = [];
  let current: { register: number; value: number }[] = [];
  const machine = createC64Machine(parseSidFile(buildTestTune({ model })), {
    onSidWrite: (register, value) => current.push({ register, value }),
  });
  expect(machine.initSubtune(1).completed).toBe(true);
  for (let frame = 0; frame < frames; frame++) {
    current = [];
    expect(machine.runFrame().completed).toBe(true);
    writes.push(current);
  }
  return writes;
}

describe('buildTestTune', () => {
  it.each([
    ['6581', 'mos6581'],
    ['8580', 'mos8580'],
  ] as const)('writes a PAL PSID v2 header for the %s', (model, parsedModel) => {
    const file = parseSidFile(buildTestTune({ model }));
    expect(file).toMatchObject({
      format: 'PSID',
      version: 2,
      clock: 'pal',
      chips: [{ address: 0xd400, model: parsedModel }],
      loadAddress: 0x1000,
      initAddress: 0x1000,
      playAddress: 0x1003,
      songs: 1,
      startSong: 1,
      speedFlags: 0,
      name: 'Live SID test tune',
      author: 'Live SID',
    });
  });

  it('places the script where the driver points', () => {
    expect(DRIVER.length).toBe(SCRIPT_ADDRESS - 0x1000);
  });
});

describe.each(['6581', '8580'] as const)('the test tune on a %s', (model) => {
  const frames = playFrames(model, TEST_TUNE_LOOP_FRAMES * 2);

  it("gates on only the step's own voice, and off in the gaps", () => {
    const gates = [false, false, false];
    frames.slice(0, TEST_TUNE_LOOP_FRAMES).forEach((writes, frame) => {
      for (const { register, value } of writes) {
        const voice = GATE_REGISTERS.indexOf(register);
        if (voice !== -1) gates[voice] = (value & 1) === 1;
      }
      const step = testStepAt(frame);
      // the filter step plays voice 1 through the filter
      const voiceOn = step === TEST_STEPS.indexOf('Filter') ? 0 : step;
      expect(gates, `frame ${frame}`).toEqual([0, 1, 2].map((voice) => voice === voiceOn));
    });
  });

  it('sweeps the filter cutoff up then down with voice 1 routed', () => {
    const { start, end } = TEST_TUNE_STEP_FRAMES[TEST_STEPS.indexOf('Filter')];
    const stepWrites = frames.slice(start, end).flat();
    const cutoffs = stepWrites.filter((w) => w.register === FILTER_CUTOFF_HIGH).map((w) => w.value);
    const peak = cutoffs.indexOf(Math.max(...cutoffs));

    expect(peak).toBeGreaterThan(0);
    expect(peak).toBeLessThan(cutoffs.length - 1);
    expect(cutoffs.slice(0, peak + 1)).toEqual(
      [...cutoffs.slice(0, peak + 1)].sort((a, b) => a - b),
    );
    expect(cutoffs.slice(peak)).toEqual([...cutoffs.slice(peak)].sort((a, b) => b - a));
    const routing = stepWrites.filter((w) => w.register === FILTER_ROUTING).map((w) => w.value);
    expect(routing.at(-1)! & 0x01).toBe(1);
  });

  it('repeats its writes identically each loop', () => {
    expect(frames.slice(TEST_TUNE_LOOP_FRAMES)).toEqual(frames.slice(0, TEST_TUNE_LOOP_FRAMES));
  });
});

describe('step frames', () => {
  it('has one ordered range per named step', () => {
    expect(TEST_TUNE_STEP_FRAMES).toHaveLength(TEST_STEPS.length);
    TEST_TUNE_STEP_FRAMES.forEach(({ start, end }, i) => {
      expect(end).toBeGreaterThan(start);
      expect(end).toBeLessThanOrEqual(TEST_TUNE_STEP_FRAMES[i + 1]?.start ?? TEST_TUNE_LOOP_FRAMES);
    });
  });

  it('maps frames to steps, null in gaps, and wraps by the loop', () => {
    TEST_TUNE_STEP_FRAMES.forEach(({ start, end }, i) => {
      expect(testStepAt(start)).toBe(i);
      expect(testStepAt(end - 1)).toBe(i);
      expect(testStepAt(end)).toBeNull();
      expect(testStepAt(start + TEST_TUNE_LOOP_FRAMES * 3)).toBe(i);
    });
  });
});

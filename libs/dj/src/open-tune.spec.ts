import { frames, replayToFrame } from '@sidablist/core';
import { describe, expect, it } from 'vitest';
import { openTune } from './open-tune.js';
import { COPY_TABLE, STEADY, psid } from './testing/steady-tune.js';

/** The offsets in a `psid` tune's bytes of its speed flags, its play address and its init routine. */
const SPEED_FLAGS_AT = 0x12;
const PLAY_ADDRESS_AT = 0x0c;
const INIT_AT = 0x7c;

/** LDA #$63; STA $DC04; LDA #$26; STA $DC05; RTS: a CIA timer of half a PAL frame. */
const TIMER_AT_TWICE = [0xa9, 0x63, 0x8d, 0x04, 0xdc, 0xa9, 0x26, 0x8d, 0x05, 0xdc, 0x60];

/** Burns some 10,000 cycles, then writes a counter: LDY #8; LDX #0; DEX; BNE; DEY; BNE; INC $FB; LDA $FB; STA $D400; RTS. */
const HEAVY = [
  0xa0, 0x08, 0xa2, 0x00, 0xca, 0xd0, 0xfd, 0x88, 0xd0, 0xf8, 0xe6, 0xfb, 0xa5, 0xfb, 0x8d, 0x00,
  0xd4, 0x60,
];

const PAL_INTERVAL_US = 19950;
const GRID = { beatFrames: 100, beatOneFrame: 250 };

/** A tune timed by the CIA rather than once a frame. */
function ciaTimed(bytes: Uint8Array): Uint8Array {
  new DataView(bytes.buffer).setUint32(SPEED_FLAGS_AT, 1);
  return bytes;
}

describe('openTune', () => {
  it('opens an ordinary tune with one image, at frame 0', () => {
    const opened = openTune(psid(COPY_TABLE, STEADY), 1, {
      grid: { beatFrames: 25, beatOneFrame: 0 },
    });

    expect(opened.subtune).toBe(1);
    expect(opened.images.map((image) => image.frame)).toEqual([0]);
    expect(opened.playIntervalUs).toBeCloseTo(PAL_INTERVAL_US, 6);
    expect(opened.loopStart).toBeUndefined();
  });

  it('reads the rate of a tune that plays twice a frame', () => {
    const bytes = ciaTimed(psid(COPY_TABLE, STEADY));
    bytes.set(TIMER_AT_TWICE, INIT_AT);

    expect(openTune(bytes, 1).playIntervalUs).toBeCloseTo(PAL_INTERVAL_US / 2, 6);
  });

  it('reads the rate a tune sets in its first play call, not the one init left', () => {
    const bytes = ciaTimed(psid(TIMER_AT_TWICE));

    expect(openTune(bytes, 1).playIntervalUs).toBeCloseTo(PAL_INTERVAL_US / 2, 6);
  });

  it('takes spaced images across the first beat of a heavy tune, each as a replay would', () => {
    const { file, images } = openTune(psid(HEAVY), 1, { grid: GRID });
    const wanted = 150;

    expect(images[0].frame).toBe(0);
    expect(images.length).toBeGreaterThan(1);
    expect(images.length).toBeLessThanOrEqual(16);
    const spacing = images[1].frame;
    expect(images.map((image) => image.frame)).toEqual(images.map((_, i) => i * spacing));
    expect(wanted - images[images.length - 1].frame).toBeLessThanOrEqual(spacing);
    const last = images[images.length - 1];
    expect(last).toEqual(replayToFrame(file, 1, frames(last.frame), [false, false, false]));
  });

  it('spreads at most 16 images over a beat too long for the usual spacing', () => {
    const { images } = openTune(psid(HEAVY), 1, { grid: { beatFrames: 1000, beatOneFrame: 0 } });

    expect(images).toHaveLength(16);
    expect(1000 - images[15].frame).toBeLessThanOrEqual(images[1].frame);
  });

  it('refuses a file that does not parse', () => {
    expect(() => openTune(new Uint8Array(8), 1)).toThrow(/unrecognized magic/);
  });

  it('refuses a subtune the file does not have', () => {
    const bytes = psid(COPY_TABLE, STEADY);

    expect(() => openTune(bytes, 0)).toThrow(/subtune 0 is outside 1\.\.1/);
    expect(() => openTune(bytes, 2)).toThrow(/subtune 2 is outside 1\.\.1/);
  });

  it('refuses a tune with no play routine', () => {
    const bytes = psid([0x60]);
    new DataView(bytes.buffer).setUint16(PLAY_ADDRESS_AT, 0);

    expect(() => openTune(bytes, 1)).toThrow(/no play routine/);
  });

  it('refuses a tune whose first play call does not return', () => {
    const jumpToItself = [0x4c, 0x10, 0x10];

    expect(() => openTune(psid(jumpToItself), 1)).toThrow(/did not return/);
  });

  it('gives plain data a structured clone carries whole', () => {
    const opened = openTune(psid(HEAVY), 1, { grid: GRID });

    expect(structuredClone(opened)).toEqual(opened);
  });
});

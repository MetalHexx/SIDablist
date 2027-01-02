import type { ChipModel } from '@live-sid/core';
import { DRIVER, INIT_ADDRESS, LOAD_ADDRESS, PLAY_ADDRESS } from './driver.js';
import { buildTestScript } from './script.js';

const HEADER_BYTES = 0x7c;
const TEXT_FIELD_BYTES = 32;
const FLAGS_CLOCK_PAL = 0x04;
const FLAGS_MODEL_6581 = 0x10;
const FLAGS_MODEL_8580 = 0x20;

const script = buildTestScript();

/** Frames in one pass of the test tune; the driver then restarts its script. */
export const TEST_TUNE_LOOP_FRAMES: number = script.loopFrames;

/** One `[start, end)` frame range per step, index `i` ↔ `TEST_STEPS[i]`. */
export const TEST_TUNE_STEP_FRAMES: readonly { readonly start: number; readonly end: number }[] =
  script.stepFrames;

/** The step sounding at `frame` (taken mod the loop), or `null` in the gap between steps. */
export function testStepAt(frame: number): number | null {
  const inLoop = ((frame % TEST_TUNE_LOOP_FRAMES) + TEST_TUNE_LOOP_FRAMES) % TEST_TUNE_LOOP_FRAMES;
  const index = TEST_TUNE_STEP_FRAMES.findIndex(
    ({ start, end }) => inLoop >= start && inLoop < end,
  );
  return index === -1 ? null : index;
}

function writeText(bytes: Uint8Array, offset: number, text: string): void {
  for (let i = 0; i < Math.min(text.length, TEXT_FIELD_BYTES); i++) {
    bytes[offset + i] = text.charCodeAt(i) & 0xff;
  }
}

/**
 * `script`, as `encodeScript` makes it, behind the driver as PSID v2 file bytes: PAL, one song,
 * played once per frame, on `options.model`.
 */
export function psidOf(
  script: Uint8Array,
  options: { readonly model: ChipModel; readonly title: string },
): Uint8Array {
  const payload = [LOAD_ADDRESS & 0xff, LOAD_ADDRESS >> 8, ...DRIVER, ...script];
  const bytes = new Uint8Array(HEADER_BYTES + payload.length);
  const view = new DataView(bytes.buffer);

  writeText(bytes, 0, 'PSID');
  view.setUint16(0x04, 2, false);
  view.setUint16(0x06, HEADER_BYTES, false);
  view.setUint16(0x08, 0, false); // load address: the payload's first two bytes carry it
  view.setUint16(0x0a, INIT_ADDRESS, false);
  view.setUint16(0x0c, PLAY_ADDRESS, false);
  view.setUint16(0x0e, 1, false);
  view.setUint16(0x10, 1, false);
  view.setUint32(0x12, 0, false);
  writeText(bytes, 0x16, options.title);
  writeText(bytes, 0x36, 'Live SID');
  writeText(bytes, 0x56, '2026 Live SID');
  view.setUint16(
    0x76,
    FLAGS_CLOCK_PAL | (options.model === '6581' ? FLAGS_MODEL_6581 : FLAGS_MODEL_8580),
    false,
  );
  bytes.set(payload, HEADER_BYTES);
  return bytes;
}

/** The test tune as PSID file bytes, on `options.model`. */
export function buildTestTune(options: { readonly model: ChipModel }): Uint8Array {
  return psidOf(script.bytes, { model: options.model, title: 'Live SID test tune' });
}

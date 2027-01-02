import type { TuneKey } from '@live-sid/core';
import { TUNE_INDEX_FORMAT_VERSION, type TuneIndexRecord } from '@sidablist/analysis';
import { LOAD_ADDRESS } from '../test-tune/driver.js';
import { encodeScript, type ScriptEvent } from '../test-tune/script.js';
import { psidOf } from '../test-tune/test-tune.js';

const PSID_HEADER_BYTES = 0x7c;
/** Where the driver starts its script again. */
const DRIVER_RESTART = 0x1049;

const GATE = 0x01;
const SAWTOOTH = 0x20;
const TRIANGLE = 0x10;

export interface BeatTuneOptions {
  /** Voice 1's frequency high byte: what tells this tune on the wire. */
  readonly mark: number;
  /** Frames in a beat; at 50 frames a second, 25 is 120 BPM. */
  readonly beatFrames: number;
  /** The frame of the first beat: under half a beat. */
  readonly firstBeat: number;
  /** Beats in one turn. */
  readonly beats: number;
  /** What the scan found of its length: a repeat from the top, an end, or neither. */
  readonly turn?: 'repeats' | 'ends' | 'unknown';
  /** False for a tune with no beat found. */
  readonly beat?: boolean;
  /** Its play routine never returns once the script has run through. */
  readonly breaks?: boolean;
}

export interface BeatTune {
  readonly key: TuneKey;
  readonly mark: number;
  readonly bytes: Uint8Array;
  readonly record: TuneIndexRecord;
}

const write = (register: number, value: number): ScriptEvent => ({
  kind: 'write',
  register,
  value,
});
const wait = (frames: number): ScriptEvent[] => (frames > 0 ? [{ kind: 'wait', frames }] : []);

/**
 * Spec-only. A small PSID and the scan record made for it by hand. Voice 1's gate opens on every
 * beat; voice 3's opens at the start and never closes, so that a note left hanging shows.
 */
export function beatTune(options: BeatTuneOptions): BeatTune {
  const { mark, beatFrames, firstBeat, beats } = options;
  const { turn = 'repeats', beat = true, breaks = false } = options;
  const held = Math.floor(beatFrames / 2);
  const frames = beats * beatFrames;

  const events: ScriptEvent[] = [
    write(24, 0x0f),
    write(0, 0x00),
    write(1, mark),
    write(5, 0x00),
    write(6, 0xf0),
    write(15, 0x10),
    write(20, 0xf0),
    write(18, TRIANGLE | GATE),
    ...wait(firstBeat),
  ];
  for (let index = 0; index < beats; index++) {
    const rest = index === beats - 1 ? beatFrames - firstBeat - held : beatFrames - held;
    events.push(
      write(1, mark),
      write(4, SAWTOOTH | GATE),
      ...wait(held),
      write(4, SAWTOOTH),
      ...wait(rest),
    );
  }

  const sidHash = `beat-${mark}-${beatFrames}-${firstBeat}-${beats}-${turn}-${beat}-${breaks}`;
  const bytes = psidOf(encodeScript(events), { model: '6581', title: sidHash });
  if (breaks) {
    // `JMP` to itself where the script would start again.
    const restart = PSID_HEADER_BYTES + 2 + DRIVER_RESTART - LOAD_ADDRESS;
    bytes.set([0x4c, DRIVER_RESTART & 0xff, DRIVER_RESTART >> 8], restart);
  }

  return {
    key: { sidHash, subtune: 1 },
    mark,
    bytes,
    record: {
      sidHash,
      subtune: 1,
      loopStartFrame: turn === 'repeats' ? 0 : null,
      loopPeriodFrames: turn === 'repeats' ? frames : null,
      endedAtFrame: turn === 'ends' ? frames : null,
      sectionBoundaries: [],
      detectedMoments: [],
      tonic: null,
      mode: null,
      camelot: null,
      tuningReferenceHz: null,
      tuningCents: null,
      keyConfidence: 'none',
      scalePitchClasses: [],
      beatGrid: beat
        ? { beatFrames, beatOneFrame: firstBeat, startFrame: 0, endFrame: null }
        : null,
      beatConfidence: beat ? 'strong' : 'none',
      callsPerFrame: 1,
      exactCallsPerFrame: 1,
      timingMode: 'rounded',
      formatVersion: TUNE_INDEX_FORMAT_VERSION,
      computedAt: '2026-01-01T00:00:00.000Z',
    },
  };
}

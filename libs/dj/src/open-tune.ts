import {
  DEFAULT_TIMING_MODE,
  NTSC_FRAME_INTERVAL_US,
  PAL_FRAME_INTERVAL_US,
  createC64Machine,
  createRegisterFrame,
  frames,
  parseSidFile,
  playCallIntervalUs,
  playRateFor,
  replayToFrame,
} from '@sidablist/core';
import type { C64Machine, ReplayResult, SidFile } from '@sidablist/core';
import type { HeldGrid } from '@sidablist/analysis';

/** What a host knows about the tune it is opening. */
export interface OpenTuneAbout {
  /** The tune's beat grid, with which a deck can be started in the middle of its first beat. */
  readonly grid?: HeldGrid | null;
}

/** A tune made ready for a deck to take with no init. Plain data; never changed by a deck, so one can serve several. */
export interface OpenedTune {
  readonly file: SidFile;
  /** From 1. */
  readonly subtune: number;
  /** Microseconds between play calls at the tune's own speed, once settled. */
  readonly playIntervalUs: number;
  /** Ascending; the first is frame 0, after init. */
  readonly images: readonly ReplayResult[];
  /** At the track loop's start, when a host adds one. */
  readonly loopStart?: ReplayResult;
}

/** The work between two images of a tune, in cycles of its play calls: about 5 ms on a desktop. */
const IMAGE_SPACING_CYCLES = 150_000;
/** The first play calls, whose mean cost says how heavy the tune is. */
const MEASURED_CALLS = 16;
const MAX_IMAGES = 16;
const NO_MUTES: readonly boolean[] = [false, false, false];

/** Runs one play call and returns the cycles it took. */
function playCall(machine: C64Machine): number {
  const { cyclesUsed, completed } = machine.runFrame();
  if (!completed) {
    throw new Error(
      `the play routine did not return within its cycle budget (${cyclesUsed} cycles)`,
    );
  }
  return cyclesUsed;
}

/**
 * Opens `subtune` of a `.sid` file: parses it, runs its init and, with a grid, takes the images that
 * let a deck start anywhere in the first beat without running many frames to get there. It runs the
 * tune's code on the calling thread, so a host calls it away from the thread that plays.
 *
 * @throws when the file does not parse, the subtune is out of range, the tune exposes no play
 *   routine, or a play call made here does not return.
 */
export function openTune(
  bytes: Uint8Array,
  subtune: number,
  about: OpenTuneAbout = {},
): OpenedTune {
  const file = parseSidFile(bytes);
  const songs = Math.max(1, file.songs);
  if (!Number.isInteger(subtune) || subtune < 1 || subtune > songs) {
    throw new Error(`subtune ${subtune} is outside 1..${songs}`);
  }
  const first = replayToFrame(file, subtune, frames(0), NO_MUTES);

  const scratch = createC64Machine(file, createRegisterFrame());
  scratch.restore(first.machine);
  // The rate is read after two calls, not after init: some tunes set their own in the first one.
  let cycles = playCall(scratch) + playCall(scratch);
  const rate = playRateFor(scratch, DEFAULT_TIMING_MODE);
  const nominalUs = file.clock === 'ntsc' ? NTSC_FRAME_INTERVAL_US : PAL_FRAME_INTERVAL_US;

  const images = [first];
  const grid = about.grid ?? null;
  if (grid !== null) {
    for (let call = 2; call < MEASURED_CALLS; call++) cycles += playCall(scratch);
    const wanted = Math.ceil((grid.beatOneFrame % grid.beatFrames) + grid.beatFrames);
    // Widened when the beat is too long for `MAX_IMAGES` at the usual spacing, so they cover all of it.
    const spacing = Math.max(
      1,
      Math.floor(IMAGE_SPACING_CYCLES / (cycles / MEASURED_CALLS)),
      Math.ceil(wanted / MAX_IMAGES),
    );
    for (let frame = spacing; frame < wanted; frame += spacing) {
      images.push(replayToFrame(file, subtune, frames(frame), NO_MUTES, images[images.length - 1]));
    }
  }
  return { file, subtune, playIntervalUs: playCallIntervalUs(nominalUs, rate), images };
}

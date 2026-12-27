/**
 * The test tune's register script: what the driver plays, as declarative events. Steps run one
 * after another and the script loops. Everything here is right on a 6581 and an 8580: plain
 * waveforms only, full sustain, moderate resonance, volume 15.
 */

export type ScriptEvent =
  | { readonly kind: 'write'; readonly register: number; readonly value: number }
  | { readonly kind: 'wait'; readonly frames: number };

export interface TestScript {
  /** The encoded entries, ending with the restart entry. */
  readonly bytes: Uint8Array;
  /** One `[start, end)` frame range per step: gate on at `start`, gate off at `end`. */
  readonly stepFrames: readonly { readonly start: number; readonly end: number }[];
  readonly loopFrames: number;
}

const WAIT_MARKER = 0xfe;
const RESTART_MARKER = 0xff;
const MAX_REGISTER = 0x18;
const MAX_WAIT_FRAMES = 255;

/** Frames each step sounds, then the silent gap before the next. 50 Hz: 2 s and 0.2 s. */
const STEP_FRAMES = 100;
const GAP_FRAMES = 10;
const SWEEP_PERIOD_FRAMES = 2;

const FILTER_CUTOFF_HIGH = 22;
const FILTER_ROUTING = 23;
const FILTER_MODE_VOLUME = 24;

const PULSE = 0x40;
const SAWTOOTH = 0x20;
const TRIANGLE = 0x10;
const GATE = 0x01;
const ATTACK_DECAY = 0x00;
const SUSTAIN_RELEASE = 0xf4; // full sustain
const VOLUME = 0x0f;
const LOW_PASS = 0x10;
const MODERATE_RESONANCE = 0x80;
const ROUTE_VOICE_1 = 0x01;

/** PAL SID frequency register values for C3, C4, E4 and G4. */
const C3 = 0x08b4;
const C4 = 0x1167;
const E4 = 0x15ed;
const G4 = 0x1a14;

const SWEEP_HALF_STEPS = STEP_FRAMES / SWEEP_PERIOD_FRAMES / 2;
const SWEEP_RISE = Array.from({ length: SWEEP_HALF_STEPS }, (_, i) => 0x10 + i * 8);
const SWEEP_FALL = Array.from({ length: SWEEP_HALF_STEPS }, (_, i) => 0xc8 - i * 8);
const SWEEP_CUTOFFS = [...SWEEP_RISE, ...SWEEP_FALL];

const write = (register: number, value: number): ScriptEvent => ({
  kind: 'write',
  register,
  value,
});
const wait = (frames: number): ScriptEvent => ({ kind: 'wait', frames });

/** Encodes events to the driver's two-byte entries and appends the restart entry. */
export function encodeScript(events: readonly ScriptEvent[]): Uint8Array {
  const bytes: number[] = [];
  for (const event of events) {
    if (event.kind === 'wait') {
      if (!Number.isInteger(event.frames) || event.frames < 1 || event.frames > MAX_WAIT_FRAMES) {
        throw new RangeError(`wait of ${event.frames} frames is outside 1..${MAX_WAIT_FRAMES}`);
      }
      bytes.push(WAIT_MARKER, event.frames);
    } else {
      if (
        !Number.isInteger(event.register) ||
        event.register < 0 ||
        event.register > MAX_REGISTER
      ) {
        throw new RangeError(`register ${event.register} is outside 0..${MAX_REGISTER}`);
      }
      bytes.push(event.register, event.value & 0xff);
    }
  }
  bytes.push(RESTART_MARKER, 0);
  return Uint8Array.from(bytes);
}

function voiceNote(voice: number, frequency: number, waveform: number): ScriptEvent[] {
  const base = voice * 7;
  return [
    write(base, frequency & 0xff),
    write(base + 1, frequency >> 8),
    write(base + 2, 0x00),
    write(base + 3, 0x08), // 50% pulse width; ignored by the other waveforms
    write(base + 5, ATTACK_DECAY),
    write(base + 6, SUSTAIN_RELEASE),
    write(base + 4, waveform | GATE),
  ];
}

const gateOff = (voice: number, waveform: number): ScriptEvent => write(voice * 7 + 4, waveform);

function voiceStep(voice: number, frequency: number, waveform: number): ScriptEvent[] {
  return [
    ...voiceNote(voice, frequency, waveform),
    wait(STEP_FRAMES),
    gateOff(voice, waveform),
    wait(GAP_FRAMES),
  ];
}

function filterStep(): ScriptEvent[] {
  const [first, ...rest] = SWEEP_CUTOFFS;
  return [
    write(21, 0x00),
    write(FILTER_CUTOFF_HIGH, first),
    write(FILTER_ROUTING, MODERATE_RESONANCE | ROUTE_VOICE_1),
    write(FILTER_MODE_VOLUME, LOW_PASS | VOLUME),
    ...voiceNote(0, C3, SAWTOOTH),
    wait(SWEEP_PERIOD_FRAMES),
    ...rest.flatMap((cutoff) => [write(FILTER_CUTOFF_HIGH, cutoff), wait(SWEEP_PERIOD_FRAMES)]),
    gateOff(0, SAWTOOTH),
    wait(GAP_FRAMES),
  ];
}

/** Builds the script and the frame ranges of its four steps. */
export function buildTestScript(): TestScript {
  const steps: ScriptEvent[][] = [
    [write(FILTER_ROUTING, 0x00), write(FILTER_MODE_VOLUME, VOLUME), ...voiceStep(0, C4, PULSE)],
    voiceStep(1, E4, TRIANGLE),
    voiceStep(2, G4, SAWTOOTH),
    filterStep(),
  ];
  const stepFrames = steps.map((_, i) => ({
    start: i * (STEP_FRAMES + GAP_FRAMES),
    end: i * (STEP_FRAMES + GAP_FRAMES) + STEP_FRAMES,
  }));
  return {
    bytes: encodeScript(steps.flat()),
    stepFrames,
    loopFrames: steps.length * (STEP_FRAMES + GAP_FRAMES),
  };
}

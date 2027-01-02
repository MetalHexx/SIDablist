/** How a `beatSid` tune runs. */
export interface BeatOptions {
  /** Play calls to a note, which sets the tempo: 12, 11, 10 and 21 give 125.3, 136.7, 150.3 and 71.6 BPM. */
  readonly frames?: number;
  /** Notes before it comes round. */
  readonly steps?: number;
  /** Stop after the last note instead of starting over. */
  readonly ends?: boolean;
  /** Passes of an idle loop before each play call, about 1,300 cycles each: a tune dear to play. */
  readonly busy?: number;
  /** Sweep the first voice's pulse width by a count too long to come round, so no repeat is found. */
  readonly endless?: boolean;
}

const LOAD = 0x1000;
/** Where the code keeps its frame count and its note, both inside the jump table's padding. */
const COUNT = LOAD + 6;
const STEP = LOAD + 7;
/** The notes' frequencies follow the code from here: every low byte, then every high byte. */
const NOTES_AT = 0x80;

const word = (value: number): [number, number] => [value & 255, value >> 8];

/** The play routine: a note every `frames` calls, its gate closed a call before the next. */
function playRoutine(frames: number, steps: number, ends: boolean): number[] {
  const lo = LOAD + NOTES_AT;
  const hi = lo + steps;
  const code: number[] = [];
  const labels: Record<string, number> = {};
  const branches: { readonly at: number; readonly to: string }[] = [];
  const emit = (...bytes: number[]): void => void code.push(...bytes);
  const branch = (opcode: number, to: string): void => {
    emit(opcode, 0);
    branches.push({ at: code.length - 1, to });
  };

  emit(0xce, ...word(COUNT));
  branch(0xf0, 'next');
  emit(0xad, ...word(COUNT), 0xc9, 0x02);
  branch(0xd0, 'done');
  emit(0xa9, 0x10, 0x8d, ...word(0xd404), 0x8d, ...word(0xd40b));
  labels['done'] = code.length;
  emit(0x60);

  labels['next'] = code.length;
  emit(0xa9, frames, 0x8d, ...word(COUNT), 0xee, ...word(STEP), 0xad, ...word(STEP), 0xc9, steps);
  branch(0x90, 'note');
  if (ends) emit(0xa9, 0x00, 0x8d, ...word(COUNT), 0xa9, steps, 0x8d, ...word(STEP), 0x60);
  else emit(0xa9, 0x00, 0x8d, ...word(STEP));

  labels['note'] = code.length;
  emit(0xaa, 0xbd, ...word(lo), 0x8d, ...word(0xd400), 0xbd, ...word(hi), 0x8d, ...word(0xd401));
  emit(0xa9, 0x11, 0x8d, ...word(0xd404));
  // Every other note is doubled on the second voice, which marks the beat.
  emit(0x8a, 0x29, 0x01);
  branch(0xd0, 'odd');
  emit(0xbd, ...word(hi), 0x8d, ...word(0xd408), 0xa9, 0x11, 0x8d, ...word(0xd40b));
  labels['odd'] = code.length;
  emit(0x60);

  for (const { at, to } of branches) code[at] = ((labels[to] ?? 0) - (at + 1)) & 255;
  return code;
}

/** What runs at `at` in place of the play routine, and goes on to it at `play`. */
function beforePlay(at: number, play: number, busy: number, endless: boolean): number[] {
  const code: number[] = [];
  // LDX #busy; LDY #0; DEY; BNE; DEX; BNE
  if (busy > 0) code.push(0xa2, busy, 0xa0, 0x00, 0x88, 0xd0, 0xfd, 0xca, 0xd0, 0xf8);
  if (endless) {
    // The count's two bytes come last: after the 20 bytes that step and use it, and the jump.
    const low = at + code.length + 23;
    const high = low + 1;
    code.push(0xee, ...word(low), 0xd0, 0x03, 0xee, ...word(high));
    code.push(0xad, ...word(low), 0x8d, ...word(0xd402));
    code.push(0xad, ...word(high), 0x8d, ...word(0xd403));
  }
  code.push(0x4c, ...word(play));
  if (endless) code.push(0, 0);
  return code;
}

/**
 * A PSID v2 with a beat, titled `title`: `steps` notes of `frames` play calls each, over and over.
 * The app's own scan reads its tempo and its repeat. Distinct titles make distinct tunes.
 */
export function beatSid(
  title: string,
  { frames = 12, steps = 64, ends = false, busy = 0, endless = false }: BeatOptions = {},
): Uint8Array {
  const init = [
    ...[0xa9, 0x0f, 0x8d, ...word(0xd418)],
    ...[0xa9, 0x00, 0x8d, ...word(0xd405), 0x8d, ...word(0xd40c)],
    ...[0xa9, 0xf0, 0x8d, ...word(0xd406), 0x8d, ...word(0xd40d)],
    ...[0xa9, 0x01, 0x8d, ...word(COUNT)],
    ...[0xa9, 0xff, 0x8d, ...word(STEP), 0x60],
  ];
  // Two jumps, then the count and the step, lie before the init routine.
  const initAt = LOAD + 8;
  const code = [
    ...[0x4c, ...word(initAt), 0x4c, ...word(initAt + init.length), 0x01, 0xff],
    ...init,
    ...playRoutine(frames, steps, ends),
  ];
  if (code.length > NOTES_AT) throw new Error(`the code is too long: ${code.length} bytes`);
  while (code.length < NOTES_AT) code.push(0);

  const seed = [...title].reduce((sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0, 7);
  const notes = Array.from(
    { length: steps },
    (_, i) => 0x0800 + ((((seed >>> (i % 13)) ^ (i * 2654435761)) >>> 0) % 0x2800),
  );
  code.push(...notes.map((note) => note & 255), ...notes.map((note) => note >> 8));
  if (busy > 0 || endless) {
    const at = LOAD + code.length;
    code.push(...beforePlay(at, initAt + init.length, busy, endless));
    // The second jump of the table is the play entry.
    [code[4], code[5]] = word(at);
  }

  const bytes = new Uint8Array(124 + 2 + code.length);
  const view = new DataView(bytes.buffer);
  const text = new TextEncoder();
  bytes.set(text.encode('PSID'), 0);
  view.setUint16(4, 2);
  view.setUint16(6, 124);
  view.setUint16(10, LOAD);
  view.setUint16(12, LOAD + 3);
  view.setUint16(14, 1);
  view.setUint16(16, 1);
  bytes.set(text.encode(title).subarray(0, 32), 22);
  view.setUint16(0x76, 0x0014); // PAL, 6581
  bytes.set(word(LOAD), 124);
  bytes.set(code, 126);
  return bytes;
}

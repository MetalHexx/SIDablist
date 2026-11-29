import { describe, expect, it } from 'vitest';
import type { DeckCommand, DeckId, JumpTarget } from '../messages/commands.js';
import { HOLD_RELEASED, SETTING } from '../messages/setting-table.js';
import { compareRewound, firstFrameDifference, type Press } from '../testing/compare.js';
import type { Rig } from '../testing/harness.js';
import { psid } from '../testing/steady-tune.js';

/**
 * A setting that only shapes the output lands in the frames the sink still holds by shaping them
 * again, not by rendering them again. Every case plays a deck that took its presses at held frames
 * against one that ran straight with each command at the frame it landed on, delivery by delivery,
 * and checks what was rewound for them.
 */

/**
 * A tune that writes only voice 1's frequency (a counter, so it moves), its control register twice
 * (a retrigger) and voice 2's control register, every frame: everything else a deck sends is the
 * output stage's, so a restoring write shows on the wire where a tune that writes every register
 * would hide it. INC $FB; LDA $FB; STA $D400; LDA #$40; STA $D404; LDA $FB; AND #1; ORA #$40;
 * STA $D404; STA $D40B; RTS.
 */
const SPARSE = [
  0xe6, 0xfb, 0xa5, 0xfb, 0x8d, 0x00, 0xd4, 0xa9, 0x40, 0x8d, 0x04, 0xd4, 0xa5, 0xfb, 0x29, 0x01,
  0x09, 0x40, 0x8d, 0x04, 0xd4, 0x8d, 0x0b, 0xd4, 0x60,
];
const SPARSE_RIG = { tunes: { sparse: psid(SPARSE) } };
/** What a case runs on: a tune that writes little, and a real one whose notes a pitch moves. */
const TUNES = ['sparse', 'insid3-out'] as const;

const press = (atMs: number, command: (deck: DeckId, rig: Rig) => DeckCommand): Press => ({
  atMs,
  command,
});

const set = (setting: number, value: number) => (deck: DeckId) =>
  ({ kind: 'setting', deck, setting, value }) as DeckCommand;

/** The next frame the deck's sink has not passed, read the way a host could: from its updates and its picture. */
function nextUnsent(rig: Rig): number {
  const updates = rig.ofKind('update');
  const frontier = updates[updates.length - 1].streamFrame + 1;
  return frontier - (rig.picture().output?.heldFrames ?? 0);
}

/** A press of `setting` every `everyMs` from `fromMs`, taking `values` in turn. */
function sweepOf(
  setting: number,
  values: readonly number[],
  fromMs = 150,
  toMs = 800,
  everyMs = 11,
): Press[] {
  const presses: Press[] = [];
  for (let at = fromMs, i = 0; at < toMs; at += everyMs, i++) {
    presses.push(press(at, set(setting, values[i % values.length])));
  }
  return presses;
}

/** A press every `everyMs` from `fromMs`, each a nudge of 0: it lands, rewinds and changes nothing. */
function rewindsEvery(fromMs: number, toMs: number, everyMs: number): Press[] {
  const presses: Press[] = [];
  for (let at = fromMs; at < toMs; at += everyMs) {
    presses.push(press(at, (deck) => ({ kind: 'nudge', deck, amount: 0 })));
  }
  return presses;
}

/** The frame numbers of the frames a deck sent that wrote `register`. */
function framesWriting(rig: Rig, register: number): number[] {
  return rig
    .frames()
    .filter((frame) => frame.registers.includes(register))
    .map((frame) => frame.frameNumber);
}

const wireOf = (rig: Rig) => rig.sinks.get('a')!.wire;

describe('a sweep of each setting that only shapes the output, among held frames', () => {
  const OFFSET_SWEEP = [0, 40, -25, 300, 0, 12, -90, 5];
  const HOLD_SWEEP = [3, HOLD_RELEASED, 12, 6, HOLD_RELEASED, 1];
  const PITCH_SWEEP = [0, 2, -5, 12, 0, 7, -12, 1];
  const FINE_SWEEP = [0, 35, -60, 10, 0, 99, -99];

  const kinds = [
    { name: 'a frequency offset', setting: SETTING.VOICE_1_FREQUENCY_OFFSET, values: OFFSET_SWEEP },
    { name: 'a cutoff offset', setting: SETTING.CUTOFF_OFFSET, values: OFFSET_SWEEP },
    {
      name: 'a pulse width offset',
      setting: SETTING.VOICE_2_PULSE_WIDTH_OFFSET,
      values: OFFSET_SWEEP,
    },
    { name: 'a volume hold', setting: SETTING.VOLUME_HOLD, values: HOLD_SWEEP },
    {
      name: 'a waveform hold',
      setting: SETTING.VOICE_2_WAVEFORM_HOLD,
      values: [8, HOLD_RELEASED, 4, 1],
    },
    {
      name: 'a frequency hold',
      setting: SETTING.VOICE_3_FREQUENCY_HOLD,
      values: [900, HOLD_RELEASED, 40, 4000],
    },
    { name: 'a coarse tuning', setting: SETTING.VOICE_1_COARSE, values: PITCH_SWEEP },
    { name: 'a fine tuning', setting: SETTING.VOICE_1_FINE, values: FINE_SWEEP },
    { name: 'the key', setting: SETTING.KEY, values: PITCH_SWEEP },
  ];
  const cases = kinds.flatMap((kind) => TUNES.map((tune) => ({ ...kind, tune })));

  it.each(cases)(
    'lands $name on $tune without rendering a frame again',
    async ({ setting, values, tune }) => {
      const sweep = sweepOf(setting, values);
      const run = { tune, rig: SPARSE_RIG, runMs: 900 };
      const { difference, rewound, straight } = await compareRewound({ ...run, presses: sweep });
      const plain = await compareRewound({ ...run, presses: [] });

      expect(difference).toBeNull();
      expect(rewound.landed('setting')).toHaveLength(sweep.length);
      expect(rewound.picture().timing.rewinds).toBe(0);
      expect(straight.picture().timing.rewinds).toBe(0);
      expect(rewound.warnings).toEqual([]);
      // The sweep reached the wire: the same deck with no presses sent something else.
      expect(firstFrameDifference(wireOf(rewound), wireOf(plain.rewound))).not.toBeNull();
    },
  );

  it('locks a switch, sets it and hands it back among held frames', async () => {
    const lock = (lockTo?: boolean) => (deck: DeckId) =>
      ({
        kind: 'flip-lock',
        deck,
        setting: SETTING.VOICE_1_GATE_HOLD,
        ...(lockTo === undefined ? {} : { lock: lockTo }),
      }) as DeckCommand;
    const presses: Press[] = [];
    for (let at = 150, i = 0; at < 800; at += 13, i++) {
      presses.push(press(at, lock([undefined, true, false, undefined, true][i % 5])));
    }
    const { difference, rewound } = await compareRewound({
      tune: 'sparse',
      rig: SPARSE_RIG,
      presses,
      runMs: 900,
    });

    expect(difference).toBeNull();
    expect(rewound.landed('flip-lock')).toHaveLength(presses.length);
    expect(rewound.picture().timing.rewinds).toBe(0);
    expect(rewound.warnings).toEqual([]);
  });

  it('shapes the frames again under a longer lookahead, with more of them held', async () => {
    const { difference, rewound } = await compareRewound({
      tune: 'insid3-out',
      lookaheadMs: 150,
      presses: [
        ...sweepOf(SETTING.VOICE_1_FREQUENCY_OFFSET, OFFSET_SWEEP),
        ...sweepOf(SETTING.KEY, PITCH_SWEEP, 155, 800, 17),
      ],
      runMs: 900,
    });

    expect(difference).toBeNull();
    expect(rewound.picture().timing.rewinds).toBe(0);
    expect(rewound.warnings).toEqual([]);
  });
});

describe('a field coming home and a hold released, among held frames', () => {
  it('sends the one restoring write at the frame the change lands on, and none after it', async () => {
    let landedAt = -1;
    const { difference, rewound } = await compareRewound({
      tune: 'sparse',
      rig: SPARSE_RIG,
      presses: [
        press(200, set(SETTING.CUTOFF_OFFSET, 80)),
        press(300, (deck, rig) => {
          landedAt = nextUnsent(rig);
          return set(SETTING.CUTOFF_OFFSET, 0)(deck);
        }),
      ],
      runMs: 600,
    });

    expect(difference).toBeNull();
    expect(rewound.picture().timing.rewinds).toBe(0);
    const writing = framesWriting(rewound, 21);
    // Forced into every frame while the offset stood, and into exactly one after it came home.
    expect(writing.filter((frame) => frame < landedAt).length).toBeGreaterThan(5);
    expect(writing.filter((frame) => frame >= landedAt)).toEqual([landedAt]);
  });

  it('sends the one restoring write when a hold is released, and when it is released twice', async () => {
    let releasedAt = -1;
    const { difference, rewound } = await compareRewound({
      tune: 'sparse',
      rig: SPARSE_RIG,
      presses: [
        press(200, set(SETTING.VOLUME_HOLD, 7)),
        press(300, (deck, rig) => {
          releasedAt = nextUnsent(rig);
          return set(SETTING.VOLUME_HOLD, HOLD_RELEASED)(deck);
        }),
        press(340, set(SETTING.VOLUME_HOLD, HOLD_RELEASED)),
        press(400, set(SETTING.VOLUME_HOLD, 3)),
        press(450, set(SETTING.VOLUME_HOLD, HOLD_RELEASED)),
      ],
      runMs: 700,
    });

    expect(difference).toBeNull();
    expect(rewound.picture().timing.rewinds).toBe(0);
    expect(rewound.warnings).toEqual([]);
    // Held while it stood; one write at the release, and none between it and the next hold.
    const writing = framesWriting(rewound, 24);
    expect(writing.filter((frame) => frame >= releasedAt && frame < releasedAt + 4)).toEqual([
      releasedAt,
    ]);
  });

  it('owes the write for a field that went out and came home in one turn', async () => {
    const { difference, rewound } = await compareRewound({
      tune: 'sparse',
      rig: SPARSE_RIG,
      presses: [
        // Out and back in one flush: the frame it lands on still carries the restoring write.
        press(300, set(SETTING.CUTOFF_OFFSET, 50)),
        press(300, set(SETTING.CUTOFF_OFFSET, 0)),
        press(400, set(SETTING.VOICE_1_FREQUENCY_OFFSET, 20)),
        press(400, set(SETTING.VOICE_1_COARSE, 3)),
        press(400, set(SETTING.VOICE_1_FREQUENCY_OFFSET, 0)),
        press(500, set(SETTING.KEY, 5)),
        press(500, set(SETTING.VOICE_1_COARSE, 0)),
        press(500, set(SETTING.KEY, 0)),
      ],
      runMs: 700,
    });

    expect(difference).toBeNull();
    expect(rewound.picture().timing.rewinds).toBe(0);
    expect(rewound.picture().settings.main).toEqual([]);
  });

  it('brings a pitch home with a restoring write for the frequency its voice sends', async () => {
    const { difference, rewound } = await compareRewound({
      tune: 'sparse',
      rig: SPARSE_RIG,
      presses: [
        press(200, set(SETTING.VOICE_1_COARSE, 7)),
        ...rewindsEvery(210, 280, 9),
        press(300, set(SETTING.VOICE_1_COARSE, 0)),
        press(330, set(SETTING.KEY, -3)),
        press(360, set(SETTING.KEY, 0)),
      ],
      runMs: 700,
    });

    expect(difference).toBeNull();
    expect(rewound.warnings).toEqual([]);
  });
});

describe('a sweep with mutes and voice holds, which are rewound as before', () => {
  it('rewinds for every mute press, and gives the straight deck’s frames', async () => {
    const sweep = sweepOf(SETTING.VOICE_2_MUTE, [1, 0, 1, 1, 0]);
    const { difference, rewound } = await compareRewound({
      tune: 'sparse',
      rig: SPARSE_RIG,
      presses: sweep,
      runMs: 900,
    });

    expect(difference).toBeNull();
    expect(rewound.picture().timing.rewinds).toBeGreaterThan(20);
    expect(rewound.warnings).toEqual([]);
  });

  it('rewinds a flush that holds a mute and an offset together', async () => {
    const presses: Press[] = [];
    for (let at = 150, i = 0; at < 700; at += 13, i++) {
      presses.push(press(at, set(SETTING.CUTOFF_OFFSET, (i * 29) % 90)));
      if (i % 3 === 0) presses.push(press(at, set(SETTING.VOICE_3_MUTE, i % 2)));
    }
    const { difference, rewound } = await compareRewound({
      tune: 'sparse',
      rig: SPARSE_RIG,
      presses,
      runMs: 800,
    });

    expect(difference).toBeNull();
    expect(rewound.picture().timing.rewinds).toBeGreaterThan(5);
    expect(rewound.warnings).toEqual([]);
  });

  it('rewinds for a voice hold and shapes again the offsets pressed between its presses', async () => {
    const { difference, rewound } = await compareRewound({
      tune: 'sparse',
      rig: SPARSE_RIG,
      presses: [
        press(250, (deck) => ({ kind: 'voice-hold', deck, voice: 0, held: true })),
        ...sweepOf(SETTING.CUTOFF_OFFSET, [10, 0, 60], 260, 500),
        press(520, (deck) => ({ kind: 'voice-hold', deck, voice: 0, held: false })),
        ...sweepOf(SETTING.VOICE_1_FREQUENCY_HOLD, [500, HOLD_RELEASED], 530, 800),
      ],
      runMs: 900,
    });

    expect(difference).toBeNull();
    expect(rewound.picture().timing.rewinds).toBeGreaterThan(1);
    expect(rewound.picture().timing.rewinds).toBeLessThan(6);
    expect(rewound.warnings).toEqual([]);
  });
});

describe('a real rewind landing inside a span that was shaped again', () => {
  it('keeps the settings the earlier frames were given, through speed changes and a seek', async () => {
    const { difference, rewound } = await compareRewound({
      tune: 'sparse',
      rig: SPARSE_RIG,
      prepare: (deck) => [{ kind: 'targets', deck, frames: [1500] }],
      presses: [
        ...sweepOf(SETTING.CUTOFF_OFFSET, [40, 0, -70, 25], 120, 900, 7),
        ...sweepOf(SETTING.VOICE_1_COARSE, [0, 3, -2], 123, 900, 19),
        press(205, (deck) => ({ kind: 'speed', deck, value: 1.3 })),
        press(333, (deck) => ({ kind: 'speed', deck, value: 0.8 })),
        press(470, (deck) => ({ kind: 'seek', deck, frame: 1500 })),
        press(640, (deck) => ({ kind: 'speed-jump', deck, amount: 0.15 })),
      ],
      runMs: 1000,
    });

    expect(difference).toBeNull();
    const rewinds = rewound.picture().timing.rewinds;
    expect(rewinds).toBeGreaterThanOrEqual(4);
    expect(rewinds).toBeLessThan(20);
    expect(rewound.warnings).toEqual([]);
  });

  it('keeps them through a rewind every few frames, with a hold and a pitch swept between', async () => {
    const { difference, rewound } = await compareRewound({
      tune: 'sparse',
      rig: SPARSE_RIG,
      presses: [
        ...sweepOf(SETTING.VOLUME_HOLD, [4, HOLD_RELEASED, 9, 2], 120, 800, 9),
        ...sweepOf(SETTING.KEY, [0, 5, -4], 125, 800, 21),
        ...rewindsEvery(131, 800, 23),
      ],
      runMs: 900,
    });

    expect(difference).toBeNull();
    expect(rewound.warnings).toEqual([]);
  });

  it('keeps them through a jump into a loop and a pause landed just after a sweep step', async () => {
    const { difference, rewound } = await compareRewound({
      tune: 'insid3-out',
      prepare: (deck) => [{ kind: 'targets', deck, frames: [500] }],
      presses: [
        ...sweepOf(SETTING.VOICE_1_FREQUENCY_OFFSET, [0, 30, -20, 90], 120, 900, 8),
        press(212, (deck) => ({
          kind: 'hot-cue',
          deck,
          target: { startFrame: 500, endFrame: 520 },
        })),
        press(401, (deck) => ({ kind: 'let-go', deck })),
        press(600, (deck) => ({ kind: 'pause', deck })),
      ],
      runMs: 800,
    });

    expect(difference).toBeNull();
    expect(rewound.warnings).toEqual([]);
  });
});

describe('a sweep among frames the hand on the record builds', () => {
  const at = (atMs: number, command: (deck: DeckId, atMs: number) => DeckCommand): Press =>
    press(atMs, (deck, rig) => command(deck, rig.time.ms));

  it('shapes again the frames of a held record and of a throw, a pitch and an offset together', async () => {
    const { difference, rewound } = await compareRewound({
      tune: 'insid3-out',
      presses: [
        at(300, (deck, atMs) => ({ kind: 'hand-touch', deck, atMs })),
        at(340, (deck, atMs) => ({ kind: 'hand-move', deck, travelFrames: 4, atMs })),
        at(380, (deck, atMs) => ({ kind: 'hand-move', deck, travelFrames: -3, atMs })),
        at(420, (deck, atMs) => ({ kind: 'hand-move', deck, travelFrames: 9, atMs })),
        at(470, (deck, atMs) => ({ kind: 'hand-lift', deck, atMs, gripSeconds: 0.2 })),
        ...sweepOf(SETTING.KEY, [0, 3, -4, 7], 310, 900, 13),
        ...sweepOf(SETTING.VOICE_2_FREQUENCY_OFFSET, [0, 40, -30], 311, 900, 17),
      ],
      runMs: 1100,
    });

    expect(difference).toBeNull();
    expect(rewound.picture().hand).toBe('up');
    expect(rewound.landed('setting').length).toBeGreaterThan(70);
    expect(rewound.warnings).toEqual([]);
  });
});

describe('a sweep across a jump that swaps the settings in play', () => {
  const OWN: JumpTarget = {
    startFrame: 200,
    endFrame: 230,
    settings: [
      { setting: SETTING.VOICE_2_FREQUENCY_OFFSET, value: 70 },
      { setting: SETTING.KEY, value: 7 },
      { setting: SETTING.CUTOFF_HOLD, value: 600 },
    ],
  };
  const OTHER: JumpTarget = {
    startFrame: 300,
    endFrame: 318,
    settings: [{ setting: SETTING.VOLUME_HOLD, value: 5 }],
  };
  const PLAIN: JumpTarget = { startFrame: 500, endFrame: 520 };
  const targets = (deck: DeckId): DeckCommand[] => [
    { kind: 'targets', deck, frames: [200, 300, 500] },
  ];

  it('gives each list what was swept in it, whichever the frames held were shaped under', async () => {
    const { difference, rewound } = await compareRewound({
      tune: 'insid3-out',
      prepare: targets,
      presses: [
        press(100, set(SETTING.CUTOFF_OFFSET, 80)),
        ...sweepOf(SETTING.VOLUME_OFFSET, [0, 6, -3, 9], 105, 150, 9),
        press(150, (deck) => ({ kind: 'hot-cue', deck, target: OWN })),
        ...sweepOf(SETTING.VOLUME_OFFSET, [2, -8, 0, 14], 155, 470, 9),
        press(480, (deck) => ({ kind: 'hot-cue', deck, target: OTHER })),
        ...sweepOf(SETTING.VOLUME_OFFSET, [4, 0, -6], 485, 700, 9),
        press(710, (deck) => ({ kind: 'let-go', deck })),
        ...sweepOf(SETTING.VOLUME_OFFSET, [1, -1, 0, 8], 715, 900, 9),
      ],
      runMs: 1000,
    });

    expect(difference).toBeNull();
    const lists = new Set(rewound.landed('setting').map((event) => event.settingsIn));
    expect(lists).toEqual(new Set(['main', 'loop']));
    expect(rewound.warnings).toEqual([]);
  });

  it('shapes the frames again up to a hand-off that lands the loop’s own settings, and no further', async () => {
    const { difference, rewound } = await compareRewound({
      tune: 'insid3-out',
      prepare: targets,
      presses: [
        press(100, (deck) => ({ kind: 'hot-cue', deck, target: PLAIN })),
        press(180, (deck) => ({ kind: 'hot-cue', deck, target: OWN })),
        ...sweepOf(SETTING.VOICE_1_FREQUENCY_OFFSET, [0, 25, -15, 60], 185, 700, 5),
        ...sweepOf(SETTING.VOICE_2_COARSE, [0, 4, -4], 187, 700, 13),
        press(500, (deck) => ({ kind: 'hot-cue', deck, target: PLAIN })),
        press(600, (deck) => ({ kind: 'let-go', deck })),
      ],
      runMs: 900,
    });

    expect(difference).toBeNull();
    expect(rewound.landed('setting').length).toBeGreaterThan(50);
    expect(rewound.warnings).toEqual([]);
  });

  it('lands a lock named a few frames ahead, inside the held frames, among sweeps before and after it', async () => {
    const { difference, rewound } = await compareRewound({
      tune: 'sparse',
      rig: SPARSE_RIG,
      presses: [
        ...sweepOf(SETTING.CUTOFF_OFFSET, [10, 0, -30], 120, 400, 11),
        press(220, (deck, rig) => ({
          kind: 'flip-lock',
          deck,
          setting: SETTING.VOICE_3_TEST_HOLD,
          when: { at: 'frame', frame: nextUnsent(rig) + 2 },
        })),
        ...sweepOf(SETTING.KEY, [0, 2, -1], 125, 400, 14),
      ],
      runMs: 600,
    });

    expect(difference).toBeNull();
    expect(rewound.landed('flip-lock')).toHaveLength(1);
    expect(rewound.warnings).toEqual([]);
  });
});

/** A small seeded random source, so every run presses the same moments. */
function random(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return (state >>> 0) / 2 ** 32;
  };
}

/** A setting that only shapes the output, with values that take it off home and bring it back. */
const OUTPUT_ONLY: readonly { readonly setting: number; readonly values: readonly number[] }[] = [
  { setting: SETTING.CUTOFF_OFFSET, values: [0, 70, -40, 0, 255] },
  { setting: SETTING.VOICE_1_FREQUENCY_OFFSET, values: [0, 25, -60, 0] },
  { setting: SETTING.VOICE_3_PULSE_WIDTH_OFFSET, values: [0, 200, -50, 0] },
  { setting: SETTING.VOLUME_HOLD, values: [HOLD_RELEASED, 2, 11, HOLD_RELEASED] },
  { setting: SETTING.VOICE_2_RELEASE_HOLD, values: [HOLD_RELEASED, 5, HOLD_RELEASED, 12] },
  { setting: SETTING.VOICE_1_GATE_HOLD, values: [HOLD_RELEASED, 0, 1] },
  { setting: SETTING.VOICE_1_COARSE, values: [0, 5, -7, 0] },
  { setting: SETTING.VOICE_1_FINE, values: [0, 40, -25, 0] },
  { setting: SETTING.KEY, values: [0, 3, -5, 0, 12] },
];

describe('a deck shaped again by presses at random moments', () => {
  for (let seed = 1; seed <= 16; seed++) {
    it(`gives what a straight deck gives (seed ${seed})`, async () => {
      const next = random(seed * 7919);
      const presses: Press[] = [];
      for (let i = 0, count = 12 + Math.floor(next() * 30); i < count; i++) {
        const atMs = 100 + Math.floor(next() * 650);
        const kind = Math.floor(next() * 10);
        const shape = OUTPUT_ONLY[Math.floor(next() * OUTPUT_ONLY.length)];
        const value = shape.values[Math.floor(next() * shape.values.length)];
        const ahead = next() < 0.15 ? Math.floor(next() * 4) : -1;
        const speed = 0.7 + Math.floor(next() * 8) / 10;
        presses.push(
          press(atMs, (deck, rig): DeckCommand => {
            const when =
              ahead < 0 ? {} : { when: { at: 'frame' as const, frame: nextUnsent(rig) + ahead } };
            switch (kind) {
              case 0:
                return { kind: 'speed', deck, value: speed, ...when };
              case 1:
                return { kind: 'nudge', deck, amount: 0, ...when };
              case 2:
                return {
                  kind: 'settings',
                  deck,
                  settingsIn: 'main',
                  changes: [{ setting: shape.setting, value }],
                  ...when,
                };
              case 3:
                return {
                  kind: 'setting',
                  deck,
                  setting: SETTING.VOICE_1_MUTE,
                  value: value === 0 ? 0 : 1,
                  ...when,
                };
              default:
                return { kind: 'setting', deck, setting: shape.setting, value, ...when };
            }
          }),
        );
      }

      const { difference, rewound } = await compareRewound({
        tune: seed % 2 === 0 ? 'sparse' : 'insid3-out',
        rig: SPARSE_RIG,
        lookaheadMs: 60 + Math.floor(next() * 4) * 30,
        presses,
        runMs: 900,
      });

      expect(difference).toBeNull();
      expect(rewound.warnings).toEqual([]);
    });
  }
});

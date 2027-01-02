import { describe, expect, it } from 'vitest';
import type { MixCommand } from './commands.js';
import { validateMix } from './validate.js';

const READY = {
  kind: 'ready',
  deck: 'a',
  tag: 'load 1',
  tune: 'one',
  subtune: 1,
  trackLoop: { loopStartFrame: 10, loopPeriodFrames: 64, endedAtFrame: null },
  grid: { beatFrames: 8, beatOneFrame: 2, startFrame: 0, endFrame: null },
  ratio: 'half',
} as const;

/** One good and one bad of each kind, with the field the bad one is refused for. */
const SAMPLES: Readonly<Record<MixCommand['kind'], readonly [MixCommand, unknown, string]>> = {
  ready: [READY, { ...READY, subtune: 0 }, 'subtune'],
  unready: [{ kind: 'unready', deck: 'a' }, { kind: 'unready', deck: '' }, 'deck'],
  start: [
    { kind: 'start', starts: [{ deck: 'a', from: 'next' }], beats: 4, keepTempo: true },
    { kind: 'start', starts: [{ deck: 'a', from: 'next' }], beats: 1.5 },
    'beats',
  ],
  cancel: [{ kind: 'cancel', deck: 'a' }, { kind: 'cancel' }, 'deck'],
  pause: [{ kind: 'pause', deck: 'a' }, { kind: 'pause', deck: 1 }, 'deck'],
  stop: [{ kind: 'stop', deck: 'a' }, { kind: 'stop', deck: null }, 'deck'],
  eject: [{ kind: 'eject', deck: 'a' }, { kind: 'eject', deck: ['a'] }, 'deck'],
  'hand-over': [
    { kind: 'hand-over', moves: [{ from: 'a', to: 'b' }] },
    { kind: 'hand-over', moves: [{ from: 'a', to: 'a' }] },
    'moves[0].to',
  ],
  mute: [{ kind: 'mute', deck: 'a', on: true }, { kind: 'mute', deck: 'a', on: 1 }, 'on'],
  apart: [{ kind: 'apart', deck: 'a', on: false }, { kind: 'apart', deck: 'a' }, 'on'],
  follow: [{ kind: 'follow', deck: 'a', on: true }, { kind: 'follow', deck: 'a', on: 1 }, 'on'],
  hold: [{ kind: 'hold', what: 'tempo' }, { kind: 'hold', what: 'bar' }, 'what'],
  ratio: [
    { kind: 'ratio', deck: 'a', ratio: null },
    { kind: 'ratio', deck: 'a', ratio: 'triple' },
    'ratio',
  ],
  lead: [{ kind: 'lead', deck: null }, { kind: 'lead', deck: '' }, 'deck'],
  'auto-lead': [{ kind: 'auto-lead', on: true }, { kind: 'auto-lead' }, 'on'],
  tempo: [{ kind: 'tempo', bpm: 128.5 }, { kind: 'tempo', bpm: 0 }, 'bpm'],
};

describe('validateMix', () => {
  it.each(Object.entries(SAMPLES))('takes a good %s and refuses a bad one', (kind, sample) => {
    const [good, bad, field] = sample;

    expect(validateMix(good)).toEqual({ ok: true, reason: null });
    const refused = validateMix(bad);
    expect(refused.ok).toBe(false);
    expect(refused.reason).toMatch(`${kind}: ${field} `);
    expect(validateMix({ ...good, when: 'now' }).reason).toBe(`${kind}: when is not a known field`);
  });

  it.each([
    ['a bare grid and no loop or ratio', { grid: { beatFrames: 8, beatOneFrame: 0 } }],
    ['no grid', { grid: null, trackLoop: null, ratio: null }],
  ])('takes a ready with %s', (_, change) => {
    expect(validateMix({ ...READY, ...change }).ok).toBe(true);
  });

  it.each([
    ['ready: trackLoop ', { ...READY, trackLoop: undefined }],
    ['ready: ratio ', { ...READY, ratio: 'triple' }],
    ['ready: tag ', { ...READY, tag: '' }],
    ['ready: grid.extra ', { ...READY, grid: { beatFrames: 8, beatOneFrame: 0, extra: 1 } }],
    ['ready: grid.startFrame ', { ...READY, grid: { ...READY.grid, startFrame: -1 } }],
    ['start: starts ', { kind: 'start', starts: [], beats: 0 }],
    ['start: beats ', { kind: 'start', starts: [{ deck: 'a', from: 'top' }], beats: -1 }],
    [
      'start: keepTempo ',
      { kind: 'start', starts: [{ deck: 'a', from: 'top' }], beats: 0, keepTempo: 1 },
    ],
    ['start: starts[0].from ', { kind: 'start', starts: [{ deck: 'a' }], beats: 0 }],
    ['start: starts[0].at ', { kind: 'start', starts: [{ deck: 'a', at: 1 }], beats: 0 }],
    [
      'start: starts[1].deck ',
      {
        kind: 'start',
        starts: [
          { deck: 'a', from: 'top' },
          { deck: 'a', from: 'next' },
        ],
        beats: 0,
      },
    ],
    ['start: deck ', { kind: 'start', deck: 'a', starts: [{ deck: 'a', from: 'top' }], beats: 0 }],
    [
      'hand-over: moves[1].from ',
      {
        kind: 'hand-over',
        moves: [
          { from: 'a', to: 'b' },
          { from: 'a', to: 'c' },
        ],
      },
    ],
    [
      'hand-over: moves[1].to ',
      {
        kind: 'hand-over',
        moves: [
          { from: 'a', to: 'c' },
          { from: 'b', to: 'c' },
        ],
      },
    ],
    ['mix command: kind ', { kind: 'warp', deck: 'a' }],
    ['mix command: must be ', 'pause'],
  ])('refuses with "%s"', (start, command) => {
    const verdict = validateMix(command);

    expect(verdict.ok).toBe(false);
    expect(verdict.reason).toContain(start);
  });

  it('never throws', () => {
    const hostile = new Proxy(
      {},
      {
        get: () => {
          throw new Error('no');
        },
      },
    );

    expect(validateMix(hostile)).toEqual({ ok: false, reason: 'mix command: could not be read' });
    expect(validateMix(undefined).ok).toBe(false);
  });
});

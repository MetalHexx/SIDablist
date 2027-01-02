import { describe, expect, it } from 'vitest';
import { readEngineCommand } from './read-command.js';
import type { EngineCommand } from './types.js';

type Kind = EngineCommand['kind'];

/** One of every command; the type makes a new kind fail to compile until it has a sample. */
const SAMPLES: { readonly [K in Kind]: Extract<EngineCommand, { kind: K }> } = {
  arrange: {
    kind: 'arrange',
    decks: [
      { id: 'd1', device: 'out-1', sync: true, muted: false },
      { id: 'player', device: null, sync: false, muted: false, borrows: true },
    ],
    moves: [{ clip: 'c1', to: 'd1' }],
    gone: ['c2'],
  },
  mix: { kind: 'mix', auto: true, hold: 'beat' },
  tempo: { kind: 'tempo', bpm: 132.5 },
  lead: { kind: 'lead', deck: 'd1' },
  'give-tune': { kind: 'give-tune', sidHash: 'aB3-_', bytes: new Uint8Array([1, 2, 3]) },
  'ready-tunes': { kind: 'ready-tunes', tunes: [{ sidHash: 'abc', subtune: 1 }] },
  launch: {
    kind: 'launch',
    starts: [
      {
        deck: 'd1',
        clip: { id: 'c1', tune: { sidHash: 'abc', subtune: 2 }, voices: [0, 1, 2], ratio: null },
      },
    ],
    wait: 4,
  },
  cancel: { kind: 'cancel', deck: 'd1' },
  pause: { kind: 'pause', deck: 'd1' },
  resume: { kind: 'resume', deck: 'd1', wait: 4 },
  restart: { kind: 'restart', deck: 'd1' },
  stop: { kind: 'stop', deck: 'd1' },
  play: { kind: 'play', from: 'top' },
  ratio: { kind: 'ratio', clip: 'c1', ratio: 'half' },
};

const many = (count: number, item: unknown) => Array.from({ length: count }, () => item);

const BAD_ID = [7, null, '', 'x'.repeat(65)];
const BAD_HASH = [7, null, '', 'a b', 'a.b', 'x'.repeat(65)];
const BAD_SUBTUNE = ['1', 0, 257, 1.5, NaN];
const BAD_FLAG = ['true', 0, null];
const BAD_RATIO = ['triple', 1, undefined];
const BAD_NULLABLE_ID = [7, '', 'x'.repeat(65), undefined];

/** For each kind, every field as a dotted path, with values it must refuse. Leaving it out is tried too. */
const BROKEN: Readonly<Record<Kind, readonly (readonly [string, readonly unknown[]])[]>> = {
  arrange: [
    ['decks', [null, {}, many(65, SAMPLES.arrange.decks[0])]],
    ['decks.0', [null, 'd1', []]],
    ['decks.0.id', BAD_ID],
    ['decks.0.device', [7, '', 'x'.repeat(201), undefined]],
    ['decks.0.sync', BAD_FLAG],
    ['decks.0.muted', BAD_FLAG],
    ['decks.1.borrows', [false, 1, null]],
    ['moves', [null, many(4097, SAMPLES.arrange.moves[0])]],
    ['moves.0', [null]],
    ['moves.0.clip', BAD_ID],
    ['moves.0.to', BAD_ID],
    ['gone', [null, 'c2', many(4097, 'c2')]],
    ['gone.0', BAD_ID],
  ],
  mix: [
    ['auto', BAD_FLAG],
    ['hold', ['bar', true, null]],
  ],
  tempo: [['bpm', ['120', 0, -1, Infinity, NaN, null]]],
  lead: [['deck', BAD_NULLABLE_ID]],
  'give-tune': [
    ['sidHash', BAD_HASH],
    ['bytes', [null, [1, 2], new Uint8Array(0), new Uint8Array(1024 * 1024 + 1)]],
  ],
  'ready-tunes': [
    ['tunes', [null, many(4097, { sidHash: 'abc', subtune: 1 })]],
    ['tunes.0', [null]],
    ['tunes.0.sidHash', BAD_HASH],
    ['tunes.0.subtune', BAD_SUBTUNE],
  ],
  launch: [
    ['starts', [null, many(65, SAMPLES.launch.starts[0])]],
    ['starts.0', [null]],
    ['starts.0.deck', BAD_ID],
    ['starts.0.clip', [null]],
    ['starts.0.clip.id', BAD_ID],
    ['starts.0.clip.tune', [null, 'abc:1']],
    ['starts.0.clip.tune.sidHash', BAD_HASH],
    ['starts.0.clip.tune.subtune', BAD_SUBTUNE],
    ['starts.0.clip.voices', [null, [], [3], [0, 0], [0, 1, 2, 0], ['0']]],
    ['starts.0.clip.ratio', BAD_RATIO],
    ['wait', ['0', -1, 65, 0.5, null]],
  ],
  cancel: [['deck', BAD_ID]],
  pause: [['deck', BAD_ID]],
  resume: [
    ['deck', BAD_ID],
    ['wait', ['0', -1, 65, 0.5, null]],
  ],
  restart: [['deck', BAD_ID]],
  stop: [['deck', BAD_NULLABLE_ID]],
  play: [['from', ['bottom', 0, null]]],
  ratio: [
    ['clip', BAD_ID],
    ['ratio', BAD_RATIO],
  ],
};

/** A copy of `value` with a field nothing names on every object in it. */
function padded(value: unknown): unknown {
  if (value instanceof Uint8Array) return value;
  if (Array.isArray(value)) return value.map(padded);
  if (typeof value !== 'object' || value === null) return value;
  const entries = Object.entries(value).map(([key, item]) => [key, padded(item)]);
  return { ...Object.fromEntries(entries), extra: 'field' };
}

/** A copy of `command` with the field at `path` set to what `change` leaves there. */
function changed(
  command: EngineCommand,
  path: string,
  change: (holder: Record<string, unknown>, key: string) => void,
): unknown {
  const copy = padded(command) as Record<string, unknown>;
  const keys = path.split('.');
  const last = keys.pop() as string;
  let holder = copy;
  for (const key of keys) holder = holder[key] as Record<string, unknown>;
  change(holder, last);
  return copy;
}

const kinds = Object.keys(SAMPLES) as Kind[];

describe('readEngineCommand', () => {
  it.each(kinds)('rebuilds %s from the fields the contract names', (kind) => {
    const input = padded(SAMPLES[kind]);

    const read = readEngineCommand(input);

    expect(read).toStrictEqual(SAMPLES[kind]);
    expect(read).not.toBe(input);
  });

  it.each(kinds)('refuses %s with any one field broken', (kind) => {
    for (const [path, values] of BROKEN[kind]) {
      const missing = changed(SAMPLES[kind], path, (holder, key) => delete holder[key]);
      // `borrows` is the one field that may be left out.
      if (!path.endsWith('borrows')) {
        expect(readEngineCommand(missing), `${path} missing`).toBeNull();
      }
      values.forEach((value, index) => {
        const broken = changed(SAMPLES[kind], path, (holder, key) => {
          holder[key] = value;
        });
        expect(readEngineCommand(broken), `${path} bad value ${index}`).toBeNull();
      });
    }
  });

  it('accepts the values at the edge of each range', () => {
    const clip = {
      id: 'x'.repeat(64),
      tune: { sidHash: 'x'.repeat(64), subtune: 256 },
      voices: [2],
      ratio: 'double',
    };
    const commands = [
      { kind: 'launch', starts: [{ deck: 'd', clip }], wait: 0 },
      { kind: 'launch', starts: [], wait: 64 },
      {
        kind: 'arrange',
        decks: [{ id: 'd', device: 'x'.repeat(200), sync: false, muted: true }],
        moves: [],
        gone: many(4096, 'c'),
      },
      { kind: 'give-tune', sidHash: 'a', bytes: new Uint8Array(1024 * 1024) },
      { kind: 'lead', deck: null },
      { kind: 'stop', deck: null },
    ];

    for (const command of commands) expect(readEngineCommand(command)).toStrictEqual(command);
  });

  it('refuses what is not a command', () => {
    const throwing = {
      get kind(): string {
        throw new Error('no');
      },
    };
    for (const value of [undefined, null, 7, 'play', [], {}, { kind: 'rewind' }, throwing]) {
      expect(readEngineCommand(value)).toBeNull();
    }
  });
});

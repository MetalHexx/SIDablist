import { describe, expect, it } from 'vitest';
import type { PlaybackInbound } from './messages.js';
import { readPlaybackInbound } from './read-inbound.js';

const DEVICE = {
  id: 'dev-1',
  output: 'TeensyROM',
  name: 'My C64',
  type: null,
  clock: 'pal',
  chips: ['6581', '8580'],
  on: true,
} as const;

const MESSAGES: readonly PlaybackInbound[] = [
  { kind: 'devices', devices: [DEVICE, { ...DEVICE, id: 'dev-2', type: 'teensyrom' }] },
  { kind: 'devices', devices: [] },
  { kind: 'test', device: 'dev-1', on: false },
  { kind: 'inject-late-frame' },
  { kind: 'engine', command: { kind: 'stop', deck: null } },
  { kind: 'reset-timing' },
];

const devices = (overrides: Record<string, unknown>): unknown => ({
  kind: 'devices',
  devices: [{ ...DEVICE, ...overrides }],
});

const REFUSED: readonly (readonly [string, unknown])[] = [
  ['not an object', 'devices'],
  ['null', null],
  ['a list', [{ kind: 'reset-timing' }]],
  ['no kind', {}],
  ['an unknown kind', { kind: 'play' }],
  ['devices that are no list', { kind: 'devices', devices: DEVICE }],
  ['a device that is no record', { kind: 'devices', devices: [null] }],
  ['an empty id', devices({ id: '' })],
  ['an id too long', devices({ id: 'x'.repeat(65) })],
  ['an empty output', devices({ output: '' })],
  ['an output too long', devices({ output: 'x'.repeat(201) })],
  ['a name that is no text', devices({ name: 7 })],
  ['a name too long', devices({ name: 'x'.repeat(201) })],
  ['a type that is no text', devices({ type: 1 })],
  ['an unknown clock', devices({ clock: 'secam' })],
  ['no chips', devices({ chips: [] })],
  ['four chips', devices({ chips: ['6581', '6581', '6581', '6581'] })],
  ['an unknown chip', devices({ chips: ['6502'] })],
  ['an `on` that is no boolean', devices({ on: 'yes' })],
  ['a test of no device', { kind: 'test', device: '', on: true }],
  ['a test neither on nor off', { kind: 'test', device: 'dev-1', on: 1 }],
  ['an engine message with a bad command', { kind: 'engine', command: { kind: 'stop' } }],
  ['an engine message with no command', { kind: 'engine' }],
];

describe('readPlaybackInbound', () => {
  it.each(MESSAGES)('passes a $kind message as it is', (message) => {
    expect(readPlaybackInbound(message)).toEqual(message);
  });

  it.each(REFUSED)('refuses %s', (_, message) => {
    expect(readPlaybackInbound(message)).toBeNull();
  });

  it('rebuilds a message from the fields it names, dropping every other', () => {
    expect(
      readPlaybackInbound({ kind: 'test', device: 'dev-1', on: true, sneaked: 1 }),
    ).toStrictEqual({ kind: 'test', device: 'dev-1', on: true });
    expect(
      readPlaybackInbound({ kind: 'devices', devices: [{ ...DEVICE, port: 'x' }], all: true }),
    ).toStrictEqual({ kind: 'devices', devices: [DEVICE] });
  });

  it('refuses what throws on the way through', () => {
    const hostile = {
      get kind(): string {
        throw new Error('boom');
      },
    };
    expect(readPlaybackInbound(hostile)).toBeNull();
  });
});

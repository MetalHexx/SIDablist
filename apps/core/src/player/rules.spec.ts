import { describe, expect, it } from 'vitest';
import type { Device } from '../model/types.js';
import { playRefusal, playability, playerDevice } from './rules.js';

function device(overrides: Partial<Device>): Device {
  return {
    id: 'd1',
    output: 'Out 1',
    name: 'TeensyROM 1',
    type: null,
    clock: 'pal',
    chips: ['6581'],
    on: true,
    ...overrides,
  };
}

describe('playerDevice', () => {
  it('is the first switched-on device, in settings order, that is available', () => {
    const devices = [
      device({ id: 'off', on: false }),
      device({ id: 'missing' }),
      device({ id: 'busy' }),
      device({ id: 'first' }),
      device({ id: 'second' }),
    ];
    const states = {
      off: 'available',
      missing: 'missing',
      busy: 'in-use',
      first: 'available',
      second: 'available',
    } as const;
    expect(playerDevice(devices, states)?.id).toBe('first');
  });

  it('is null when none is on and available, or the states do not know the device', () => {
    expect(playerDevice([], {})).toBeNull();
    expect(playerDevice([device({ id: 'a' })], {})).toBeNull();
    expect(playerDevice([device({ id: 'a', on: false })], { a: 'available' })).toBeNull();
    expect(playerDevice([device({ id: 'a' })], { a: 'in-use' })).toBeNull();
  });
});

describe('playability', () => {
  it('names the SIDs a tune needs beyond the device chips', () => {
    expect(playability({ sids: 7, fm: false }, device({}))).toBe(
      'Needs 7 SIDs. TeensyROM 1 has 1.',
    );
    expect(playability({ sids: 3, fm: false }, device({ chips: ['6581', '8580'] }))).toBe(
      'Needs 3 SIDs. TeensyROM 1 has 2.',
    );
  });

  it('names a missing FM chip, after the chip count', () => {
    expect(playability({ sids: 1, fm: true }, device({}))).toBe(
      'Needs an FM chip. TeensyROM 1 has none.',
    );
    expect(playability({ sids: 2, fm: true }, device({}))).toMatch(/^Needs 2 SIDs/);
  });

  it('is null for a tune the device can play, and with no device to judge against', () => {
    expect(playability({ sids: 2, fm: false }, device({ chips: ['6581', '8580'] }))).toBeNull();
    expect(playability({ sids: 7, fm: true }, null)).toBeNull();
  });
});

describe('playRefusal', () => {
  it('refuses an unreadable tune first, with or without a device', () => {
    const tune = { readable: false, sids: 2, fm: true };
    expect(playRefusal(tune, device({}))).toBe('Unreadable file.');
    expect(playRefusal(tune, null)).toBe('Unreadable file.');
  });

  it('judges a readable tune by playability', () => {
    expect(playRefusal({ readable: true, sids: 2, fm: false }, device({}))).toBe(
      'Needs 2 SIDs. TeensyROM 1 has 1.',
    );
    expect(playRefusal({ readable: true, sids: 1, fm: false }, device({}))).toBeNull();
    expect(playRefusal({ readable: true, sids: 7, fm: true }, null)).toBeNull();
  });
});

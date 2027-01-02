import { describe, expect, it } from 'vitest';
import type { Device } from '../model/types.js';
import { MAX_DEVICE_NAME, deviceEntries, switchOutput, updateDevice } from './device-rules.js';

const dev = (over: Partial<Device>): Device => ({
  id: 'a',
  output: 'Out A',
  name: 'A',
  type: null,
  clock: 'pal',
  chips: ['6581'],
  on: true,
  ...over,
});

describe('switchOutput', () => {
  it('creates a default device when switched on for the first time', () => {
    expect(switchOutput([], 'Out A', true, () => 'new')).toEqual([
      {
        id: 'new',
        output: 'Out A',
        name: 'Out A',
        type: null,
        clock: 'pal',
        chips: ['6581'],
        on: true,
      },
    ]);
  });

  it('keeps a switched-off device, and re-enables it rather than creating another', () => {
    const kept = dev({ name: 'Mine', clock: 'ntsc' });
    const off = switchOutput([kept], 'Out A', false, () => 'x');
    expect(off).toEqual([{ ...kept, on: false }]);
    expect(switchOutput(off, 'Out A', true, () => 'x')).toEqual([kept]);
  });

  it('changes nothing when there is nothing to change', () => {
    const devices = [dev({})];
    expect(switchOutput(devices, 'Out A', true, () => 'x')).toBe(devices);
    expect(switchOutput(devices, 'Other', false, () => 'x')).toBe(devices);
  });
});

describe('updateDevice', () => {
  const devices = [dev({})];

  it('patches only the named fields', () => {
    expect(
      updateDevice(devices, 'a', { name: 'B', clock: 'ntsc', chips: ['8580', '8580'], type: 't' }),
    ).toEqual([dev({ name: 'B', clock: 'ntsc', chips: ['8580', '8580'], type: 't' })]);
    expect(updateDevice(devices, 'a', { type: null })[0]).toEqual(devices[0]);
  });

  it('takes a name as long as the limit and refuses a longer one', () => {
    const longest = 'n'.repeat(MAX_DEVICE_NAME);
    expect(updateDevice(devices, 'a', { name: longest })[0].name).toBe(longest);
    expect(updateDevice(devices, 'a', { name: `${longest}n` })).toBe(devices);
  });

  it('refuses an empty name, an out-of-range chip list and an unknown id', () => {
    expect(updateDevice(devices, 'a', { name: '  ' })).toBe(devices);
    expect(updateDevice(devices, 'a', { chips: [] })).toBe(devices);
    expect(updateDevice(devices, 'a', { chips: ['6581', '6581', '6581', '6581'] })).toBe(devices);
    expect(updateDevice(devices, 'zzz', { name: 'B' })).toBe(devices);
  });
});

describe('deviceEntries', () => {
  it('lists system outputs in order, then switched-on devices that are missing', () => {
    const a = dev({ id: 'a', output: 'Out A' });
    const gone = dev({ id: 'g', output: 'Gone' });
    const goneOff = dev({ id: 'h', output: 'Gone Too', on: false });
    expect(deviceEntries([gone, goneOff, a], ['Out B', 'Out A'])).toEqual([
      { output: 'Out B', device: null, present: true },
      { output: 'Out A', device: a, present: true },
      { output: 'Gone', device: gone, present: false },
    ]);
  });
});

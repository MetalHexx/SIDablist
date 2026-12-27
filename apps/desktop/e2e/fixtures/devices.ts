import type { LaunchOptions } from '../launch.js';

/** Two identical TeensyROMs, one of them held by another program, and an unrelated port. */
export const OUTPUTS: NonNullable<LaunchOptions['fakeMidi']> = {
  outputs: [
    { name: 'TeensyROM MIDI' },
    { name: '2- TeensyROM MIDI', inUse: true },
    { name: 'loopMIDI Port' },
  ],
};

/** A switched-on device on an output the system does not have. */
export const MISSING_DEVICE_SEED = {
  devices: [
    {
      id: 'pico',
      output: 'USBSID-Pico',
      name: 'USBSID-Pico',
      type: null,
      clock: 'pal',
      chips: ['6581'],
      on: true,
    },
  ],
};

/** One switched-on device on an output the fake system has. */
export const TEENSY_SEED = {
  devices: [
    {
      id: 'teensy',
      output: 'TeensyROM MIDI',
      name: 'TeensyROM MIDI',
      type: null,
      clock: 'pal',
      chips: ['6581'],
      on: true,
    },
  ],
};

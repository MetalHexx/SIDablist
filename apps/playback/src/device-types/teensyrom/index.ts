import type { DeviceType } from '@live-sid/core';

/** The one place in the app that names a make. */
export const TEENSYROM: DeviceType = {
  id: 'teensyrom',
  label: 'TeensyROM',
  sound: { sink: 'asid', transport: 'midi' },
  query: null,
  reports: { clock: false, chips: false, name: false },
};

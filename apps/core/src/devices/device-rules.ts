import type { ChipModel, Clock, Device, DeviceId } from '../model/types.js';
import type { DeviceEntry } from './device-type.js';

/** The longest name a device may have, here and at playback's door. */
export const MAX_DEVICE_NAME = 200;

export interface DevicePatch {
  readonly name?: string;
  readonly type?: string | null;
  readonly clock?: Clock;
  readonly chips?: readonly ChipModel[];
}

/**
 * Switching on re-enables a kept device on that output, or creates a default one. Switching off
 * keeps the device, with `on: false`.
 */
export function switchOutput(
  devices: readonly Device[],
  output: string,
  on: boolean,
  newId: () => string,
): readonly Device[] {
  const index = devices.findIndex((d) => d.output === output);
  if (index === -1) {
    if (!on) return devices;
    return [
      ...devices,
      { id: newId(), output, name: output, type: null, clock: 'pal', chips: ['6581'], on: true },
    ];
  }
  const kept = devices[index];
  if (kept.on === on) return devices;
  return devices.map((d, i) => (i === index ? { ...d, on } : d));
}

/**
 * Refuses a chip list outside 1-3 and a name that is empty or over `MAX_DEVICE_NAME`, returning the
 * list unchanged.
 */
export function updateDevice(
  devices: readonly Device[],
  id: DeviceId,
  patch: DevicePatch,
): readonly Device[] {
  if (patch.name !== undefined && (patch.name.trim() === '' || patch.name.length > MAX_DEVICE_NAME))
    return devices;
  if (patch.chips !== undefined && (patch.chips.length < 1 || patch.chips.length > 3))
    return devices;
  if (!devices.some((d) => d.id === id)) return devices;
  return devices.map((d) =>
    d.id === id
      ? {
          ...d,
          ...(patch.name !== undefined && { name: patch.name }),
          ...(patch.type !== undefined && { type: patch.type }),
          ...(patch.clock !== undefined && { clock: patch.clock }),
          ...(patch.chips !== undefined && { chips: patch.chips }),
        }
      : d,
  );
}

/** The system's outputs in system order, each with its device if any, then switched-on devices whose output is absent. */
export function deviceEntries(
  devices: readonly Device[],
  outputs: readonly string[],
): readonly DeviceEntry[] {
  const entries: DeviceEntry[] = outputs.map((output) => ({
    output,
    device: devices.find((d) => d.output === output) ?? null,
    present: true,
  }));
  for (const device of devices) {
    if (device.on && !outputs.includes(device.output)) {
      entries.push({ output: device.output, device, present: false });
    }
  }
  return entries;
}

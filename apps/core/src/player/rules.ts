import type { Device, DeviceId, DeviceState } from '../model/types.js';

/** The player's text when `playerDevice` is null: every device is off, missing or in use. */
export const NO_PLAYER_DEVICE = 'No device is available.';

/** The first switched-on device, in settings order, that is `available`. */
export function playerDevice(
  devices: readonly Device[],
  states: Readonly<Record<DeviceId, DeviceState>>,
): Device | null {
  return devices.find((device) => device.on && states[device.id] === 'available') ?? null;
}

/**
 * Why `device` cannot play `tune`, or null when it can. With no device there is nothing to judge
 * against, so nothing is refused. Judges chip count and FM only; a tune that needs more chips is
 * named first.
 */
export function playability(
  tune: { readonly sids: number; readonly fm: boolean },
  device: Device | null,
): string | null {
  if (device === null) return null;
  if (tune.sids > device.chips.length) {
    return `Needs ${tune.sids} SIDs. ${device.name} has ${device.chips.length}.`;
  }
  if (tune.fm) return `Needs an FM chip. ${device.name} has none.`;
  return null;
}

import type { EngineDeckState, TuneKey } from '../engine/types.js';
import type { Device, DeviceId, DeviceState } from '../model/types.js';
import { STOPPED_PLAYER, type PlayerState } from './types.js';

/** The player's text when `playerDevice` is null: every device is off, missing, in use or busy. */
export const NO_PLAYER_DEVICE = 'No device is available.';

/** The first switched-on device, in settings order, that is `available` and not in `busy`. */
export function playerDevice(
  devices: readonly Device[],
  states: Readonly<Record<DeviceId, DeviceState>>,
  busy: readonly DeviceId[] = [],
): Device | null {
  return (
    devices.find(
      (device) => device.on && states[device.id] === 'available' && !busy.includes(device.id),
    ) ?? null
  );
}

/** A tune the player was given, and the device it was given for. */
export interface PlayerTune extends TuneKey {
  readonly device: DeviceId;
}

/**
 * What the player is doing, from its deck in the engine's state and the tune it was last given: a
 * clip that waits or plays speaks for itself; a failure, or neither, is about `last`, and with no
 * `last` there is nothing to say.
 */
export function playerStateOf(
  deck: EngineDeckState | undefined,
  last: PlayerTune | null,
): PlayerState {
  const waiting = deck?.waiting[0];
  const clip = waiting ?? deck?.clips.find((entry) => entry.status === 'playing');
  if (clip !== undefined) {
    return {
      status: waiting === undefined ? 'playing' : 'starting',
      sidHash: clip.tune.sidHash,
      subtune: clip.tune.subtune,
      device: deck?.device ?? null,
      reason: null,
    };
  }
  if (last === null) return STOPPED_PLAYER;
  const reason = deck?.failure?.reason ?? null;
  return {
    status: reason === null ? 'stopped' : 'failed',
    sidHash: last.sidHash,
    subtune: last.subtune,
    device: last.device,
    reason,
  };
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

/**
 * Why Play is refused for `tune` on `device`, or null when it is not: an unreadable file whatever
 * the device, else `playability`.
 */
export function playRefusal(
  tune: { readonly readable: boolean; readonly sids: number; readonly fm: boolean },
  device: Device | null,
): string | null {
  return tune.readable ? playability(tune, device) : 'Unreadable file.';
}

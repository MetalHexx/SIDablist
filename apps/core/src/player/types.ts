import type { DeviceId } from '../model/types.js';

/** What the player is doing. `reason` is set only when `status` is `failed`. */
export interface PlayerState {
  readonly status: 'stopped' | 'starting' | 'playing' | 'failed';
  readonly sidHash: string | null;
  /** The subtune playing or starting, from 1; null until it is known. */
  readonly subtune: number | null;
  readonly device: DeviceId | null;
  readonly reason: string | null;
}

export const STOPPED_PLAYER: PlayerState = {
  status: 'stopped',
  sidHash: null,
  subtune: null,
  device: null,
  reason: null,
};

import type { Device } from '../model/index.js';
import { NEW_PLAYED } from './defaults.js';
import { addDeck } from './edits.js';
import { SET_VERSION, type Arrangement, type SetDocument } from './types.js';

/** A fresh set: a deck with one empty track for each device, in their order, or one deck with no device. */
export function newSet(devices: readonly Device[], newId: () => string): SetDocument {
  const empty: Arrangement = { decks: [], colorsTaken: 0 };
  const wanted = devices.length > 0 ? devices : [null];
  return {
    version: SET_VERSION,
    arranged: wanted.reduce((a, device) => addDeck(a, device, newId), empty),
    played: NEW_PLAYED,
    tunes: {},
  };
}

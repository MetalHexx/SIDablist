/** The menu for whatever is selected on the grid. */
import { keyLabel, type Platform, type SessionAction } from '../keys/index.js';
import {
  findDeck,
  findTrack,
  pasteLandings,
  pickedClips,
  type ColorPlace,
  type SlotRef,
} from '../set/index.js';
import type { SessionSnapshot } from './types.js';

export interface MenuItem {
  readonly action: SessionAction;
  readonly label: string;
  readonly shortcut: string;
  readonly enabled: boolean;
}

export interface SessionMenu {
  readonly items: readonly MenuItem[];
  /** Null when what is selected takes no color; `current` is null when the selected clips differ. */
  readonly colors: { readonly current: ColorPlace | null } | null;
}

/** The top left corner of the selected slots, where a paste lands; null when no slot is selected. */
export function pasteCorner(snapshot: SessionSnapshot): SlotRef | null {
  const { slots } = snapshot.selection;
  // Slots run leftmost first, so the first has the left edge but not always the top one.
  if (slots.length === 0) return null;
  return { track: slots[0].track, row: Math.min(...slots.map((slot) => slot.row)) };
}

function canPaste(snapshot: SessionSnapshot): boolean {
  const { clipboard } = snapshot;
  const corner = pasteCorner(snapshot);
  if (clipboard === null || clipboard.clips.length === 0 || corner === null) return false;
  return pasteLandings(snapshot.set.arranged, clipboard, corner) !== null;
}

/** Null where there is no menu. */
export function menuOf(snapshot: SessionSnapshot, platform: Platform): SessionMenu | null {
  const { arranged } = snapshot.set;
  const { cursor } = snapshot.selection;
  const item = (action: SessionAction, label: string, enabled = true): MenuItem => ({
    action,
    label,
    shortcut: keyLabel(action, platform),
    enabled,
  });
  switch (cursor.at) {
    case 'slot': {
      const paste = item('edit.paste', 'Paste', canPaste(snapshot));
      const clips = pickedClips(arranged, snapshot.selection).map((placed) => placed.clip);
      if (clips.length === 0) return { items: [paste], colors: null };
      const [{ color }] = clips;
      return {
        items: [
          item('edit.cut', 'Cut'),
          item('edit.copy', 'Copy'),
          paste,
          item('edit.duplicate', 'Duplicate'),
          item('edit.delete', 'Delete'),
        ],
        colors: { current: clips.every((clip) => clip.color === color) ? color : null },
      };
    }
    case 'track': {
      const track = findTrack(arranged, cursor.track)?.track;
      if (track === undefined) return null;
      return {
        items: [
          item('track.rename', 'Rename'),
          item('edit.duplicate', 'Duplicate'),
          item('track.fold', track.folded ? 'Unfold' : 'Fold'),
          item('edit.delete', 'Delete'),
        ],
        colors: { current: track.color },
      };
    }
    case 'deck':
      if (findDeck(arranged, cursor.deck) === null) return null;
      return {
        items: [item('track.add', 'Add track'), item('edit.delete', 'Delete')],
        colors: null,
      };
    default:
      return null;
  }
}

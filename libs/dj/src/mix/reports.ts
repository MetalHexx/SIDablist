/** What the desk that mixes tells its host: plain data, and never ahead of the sound. */

import type { DeckId } from '../messages/commands.js';
import type { StartFrom } from './commands.js';

/** One deck as it is heard. */
export interface MixDeckPicture {
  readonly deck: DeckId;
  readonly state: 'empty' | 'playing' | 'paused' | 'stopped' | 'ended' | 'failed';
  /** The host's name for the load in the deck; null when it is empty. */
  readonly tag: string | null;
  /** Why the deck failed; null otherwise. */
  readonly error: string | null;
  /** Where a silent deck's tune is held; null while it plays, and with none held. */
  readonly held: { readonly frame: number; readonly lap: number } | null;
  /** The tune readied behind it; null with none. */
  readonly next: {
    readonly tag: string;
    readonly state: 'opening' | 'ready' | 'failed';
    readonly error: string | null;
  } | null;
  /** The start the deck is in, until its tune is heard; null with none. */
  readonly waiting: {
    readonly from: StartFrom;
    readonly tag: string;
    /** When the line it waits for falls; null for a start that waits for none. */
    readonly lineAtMs: number | null;
  } | null;
  readonly muted: boolean;
  readonly apart: boolean;
}

/** The desk as it is heard at `atMs`. */
export interface MixPicture {
  readonly kind: 'mix';
  readonly atMs: number;
  /** Whether any deck is playing. */
  readonly playing: boolean;
  /** In the order the decks were added. */
  readonly decks: readonly MixDeckPicture[];
}

export type MixReport = MixPicture;

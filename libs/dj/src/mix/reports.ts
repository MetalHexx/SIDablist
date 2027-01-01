/** What the desk that mixes tells its host: plain data, and never ahead of the sound. */

import type { DeckId } from '../messages/commands.js';
import type { StartFrom, TempoRatio } from './commands.js';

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
  /** Whether the deck is told to follow the mix. */
  readonly follows: boolean;
  /** The tempo the tune plays at, in its own beats; null for a tune with no beat. */
  readonly bpm: number | null;
  /** How the tune's beats are counted against the mix's; null for a tune with no beat. */
  readonly ratio: TempoRatio | null;
  /** Whether a tune that follows or leads is heard on the mix's beat. */
  readonly onBeat: boolean;
  readonly canFollow: boolean;
  readonly canLead: boolean;
  /** Whether the next ratio slower is in reach; false for a deck that neither follows nor leads. */
  readonly canHalve: boolean;
  /** As `canHalve`, for the next ratio faster. */
  readonly canDouble: boolean;
}

/** The desk as it is heard at `atMs`. */
export interface MixPicture {
  readonly kind: 'mix';
  readonly atMs: number;
  /** Whether any deck that does not stand apart is playing. */
  readonly playing: boolean;
  /** The mix's tempo, as heard. */
  readonly bpm: number;
  /** The tempos the mix can be set to, which a leading deck narrows. */
  readonly reach: { readonly min: number; readonly max: number };
  /** The deck that leads; null while the mixer does. */
  readonly leader: DeckId | null;
  readonly autoLead: boolean;
  readonly hold: 'beat' | 'tempo';
  /** In the order the decks were added. */
  readonly decks: readonly MixDeckPicture[];
}

export type MixReport = MixPicture;

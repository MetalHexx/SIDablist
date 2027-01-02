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
    /**
     * When the line it waits for is heard, at the tempo now; for a tune carried on, the moment in
     * the beat it waits for. Null while a tune of its start is opening, and for one that waits for
     * none.
     */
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
  /**
   * The deck that leads; null while the mixer does. A deck given the lead before it is heard playing
   * is named once it is, and until then the one before it is while that still plays.
   */
  readonly leader: DeckId | null;
  readonly autoLead: boolean;
  readonly hold: 'beat' | 'tempo';
  /** In the order the decks were added. */
  readonly decks: readonly MixDeckPicture[];
}

/**
 * A tune a start brought in has been heard on its first beat, or on its first frame when it has no
 * beat. Sent once for each deck, and never for a deck that falls silent first. The moments are the
 * stamps the deck's port was given: due time plus the sink's schedule-ahead.
 */
export interface MixStarted {
  readonly kind: 'started';
  readonly deck: DeckId;
  readonly tag: string;
  readonly from: StartFrom;
  /** When its first frame was stamped. */
  readonly atMs: number;
  /** When the line it was started on fell; null for one that started at once or carried on. */
  readonly lineAtMs: number | null;
  /** When its first beat was stamped; null for a tune with no beat. */
  readonly beatAtMs: number | null;
}

export type MixReport = MixPicture | MixStarted;

/**
 * What a host sends the desk that mixes. All plain data, as the deck commands are. Each acts on a
 * deck as the desk has already decided it, which may be ahead of what is heard.
 */

import type { HeldGrid } from '@sidablist/analysis';
import type { DeckId, TrackLoop } from '../messages/commands.js';

/**
 * What a start plays: `next`, the readied tune; `top`, the tune in the deck from its start; `here`,
 * the tune in the deck, held, from where it is.
 */
export type StartFrom = 'next' | 'top' | 'here';

/** How a tune's tempo is counted against the mix's. */
export type TempoRatio = 'half' | 'normal' | 'double';

export type MixCommand =
  /**
   * Readies a tune behind the one in the deck. `tag` is the host's name for this load, and is in
   * everything reported about it.
   */
  | {
      readonly kind: 'ready';
      readonly deck: DeckId;
      readonly tag: string;
      readonly tune: string;
      readonly subtune: number;
      readonly trackLoop: TrackLoop | null;
      readonly grid: HeldGrid | null;
      readonly ratio: TempoRatio | null;
    }
  | { readonly kind: 'unready'; readonly deck: DeckId }
  /** Starts every deck named together, once the tunes they start are ready. */
  | {
      readonly kind: 'start';
      readonly starts: readonly { readonly deck: DeckId; readonly from: StartFrom }[];
      /** 0: at once. */
      readonly beats: 0;
    }
  /**
   * `cancel` takes the deck out of a start still waiting; `pause` and `stop` hold its tune where it
   * is, and `stop` also cancels; `eject` lets its tune go.
   */
  | { readonly kind: 'cancel' | 'pause' | 'stop' | 'eject'; readonly deck: DeckId }
  /** Moves playing tunes from deck to deck, all at once. */
  | {
      readonly kind: 'hand-over';
      readonly moves: readonly { readonly from: DeckId; readonly to: DeckId }[];
    }
  /** `mute` silences every tune the deck plays; `apart` marks a deck the mix never counts. */
  | { readonly kind: 'mute' | 'apart'; readonly deck: DeckId; readonly on: boolean };

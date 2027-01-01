/**
 * Who leads the mix: pure rules over plain values. Null is the mixer, which leads whenever no deck
 * does.
 */

import type { DeckId } from '../messages/commands.js';

/** What the lead rules read of one deck. */
export interface LeadDeck {
  readonly deck: DeckId;
  readonly playing: boolean;
  /** Its tune has a beat. */
  readonly beat: boolean;
  /** Its tune keeps to the mix. */
  readonly follows: boolean;
  readonly apart: boolean;
  /** Orders when the decks began to play: the lower has played longer. */
  readonly since: number;
}

/** The answer to a host's `lead`. */
export interface LeadAnswer {
  readonly leader: DeckId | null;
  /** Why it is refused; null when `leader` is to take the lead. */
  readonly refused: string | null;
}

/** Why `deck` cannot lead; null when it can. */
function bar(deck: LeadDeck): string | null {
  if (!deck.playing) return `deck ${deck.deck} is not playing`;
  if (!deck.beat) return `deck ${deck.deck} holds no tune with a beat`;
  return deck.apart ? `deck ${deck.deck} stands apart` : null;
}

const mayLead = (deck: LeadDeck): boolean => bar(deck) === null;

/** The deck the lead passes to: one that follows before one that does not, then the longest playing. */
export function nextLeader(decks: readonly LeadDeck[]): DeckId | null {
  let next: LeadDeck | null = null;
  for (const deck of decks) {
    if (!mayLead(deck)) continue;
    const before =
      next === null || (deck.follows === next.follows ? deck.since < next.since : deck.follows);
    if (before) next = deck;
  }
  return next?.deck ?? null;
}

/**
 * Who leads once the decks or `auto-lead` have changed. A leader that still can keeps the lead;
 * otherwise `auto-lead` passes it to the next deck, and without it the mixer has it.
 */
export function settleLeader(
  leader: DeckId | null,
  autoLead: boolean,
  decks: readonly LeadDeck[],
): DeckId | null {
  if (decks.some((deck) => deck.deck === leader && mayLead(deck))) return leader;
  return autoLead ? nextLeader(decks) : null;
}

/** The answer to a host's `lead`, which names a deck or, with null, the mixer. */
export function askLead(
  asked: DeckId | null,
  autoLead: boolean,
  decks: readonly LeadDeck[],
): LeadAnswer {
  if (asked === null) {
    const taken = autoLead && decks.some(mayLead);
    return { leader: null, refused: taken ? 'auto-lead is on and a deck can lead' : null };
  }
  const deck = decks.find((candidate) => candidate.deck === asked);
  return { leader: asked, refused: deck === undefined ? `unknown deck ${asked}` : bar(deck) };
}

/** Who leads after tunes moved between decks: the lead goes with its tune. */
export function movedLeader(
  leader: DeckId | null,
  moves: readonly { readonly from: DeckId; readonly to: DeckId }[],
): DeckId | null {
  return moves.find((move) => move.from === leader)?.to ?? leader;
}

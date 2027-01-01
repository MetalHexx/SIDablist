/** What launching a row or a selection starts: one clip for each deck. */
import { deckClips } from './find.js';
import type { Arrangement, ClipId, DeckId, SetClip, SetDeck } from './types.js';

export interface Start {
  readonly deck: DeckId;
  readonly clip: SetClip;
}

/** Whether the deck, with the device it has in the arrangement asked about, can play the clip. */
export type CanStart = (deck: SetDeck, clip: SetClip) => boolean;

/** Leftmost deck first: of each deck's `candidates`, the first that can start. */
function firstOfEachDeck(
  a: Arrangement,
  candidates: (deck: SetDeck) => readonly SetClip[],
  canStart: CanStart,
): readonly Start[] {
  return a.decks.flatMap((deck) => {
    const clip = candidates(deck).find((candidate) => canStart(deck, candidate));
    return clip ? [{ deck: deck.id, clip }] : [];
  });
}

/** Folded tracks take part. */
export function startsOfRow(a: Arrangement, row: number, canStart: CanStart): readonly Start[] {
  return firstOfEachDeck(a, (deck) => deck.tracks.flatMap((t) => t.clips[row] ?? []), canStart);
}

/** In each deck the leftmost track's, then the topmost, of `clips`. */
export function startsOfClips(
  a: Arrangement,
  clips: readonly ClipId[],
  canStart: CanStart,
): readonly Start[] {
  const wanted = new Set(clips);
  return firstOfEachDeck(
    a,
    (deck) => deckClips(deck).filter((clip) => wanted.has(clip.id)),
    canStart,
  );
}

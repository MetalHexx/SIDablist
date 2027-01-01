/** Lookups over an arrangement. */
import type {
  Arrangement,
  ClipId,
  DeckId,
  PlacedClip,
  SetClip,
  SetDeck,
  SetTrack,
  SlotRef,
  TrackId,
} from './types.js';

export function findDeck(a: Arrangement, id: DeckId): SetDeck | null {
  return a.decks.find((deck) => deck.id === id) ?? null;
}

export function findTrack(
  a: Arrangement,
  id: TrackId,
): { readonly deck: SetDeck; readonly track: SetTrack } | null {
  for (const deck of a.decks) {
    const track = deck.tracks.find((t) => t.id === id);
    if (track) return { deck, track };
  }
  return null;
}

/** Every track, left to right across the decks. */
export function allTracks(a: Arrangement): readonly SetTrack[] {
  return a.decks.flatMap((deck) => deck.tracks);
}

/** The unfolded tracks, left to right across the decks: the columns every range, drop and paste counts in. */
export function openTracks(a: Arrangement): readonly SetTrack[] {
  return allTracks(a).filter((track) => !track.folded);
}

export function clipAt(a: Arrangement, slot: SlotRef): SetClip | null {
  return findTrack(a, slot.track)?.track.clips[slot.row] ?? null;
}

/** The rows of a track that hold a clip, top down. */
export function filledRows(track: SetTrack): readonly number[] {
  return Object.keys(track.clips)
    .map(Number)
    .sort((x, y) => x - y);
}

/** A deck's clips, leftmost track first, then topmost. */
export function deckClips(deck: SetDeck): readonly SetClip[] {
  return deck.tracks.flatMap((track) => filledRows(track).map((row) => track.clips[row]));
}

/** The lowest row any track has a clip in; -1 when there is none. */
export function lastFilledRow(a: Arrangement): number {
  return allTracks(a).reduce((last, track) => Math.max(last, filledRows(track).at(-1) ?? -1), -1);
}

const placed = new WeakMap<Arrangement, ReadonlyMap<ClipId, PlacedClip>>();

/**
 * Every clip with where it is, leftmost then topmost. Worked out once for each arrangement, because
 * it is asked for on every change of the screen.
 */
export function placedClips(a: Arrangement): ReadonlyMap<ClipId, PlacedClip> {
  const known = placed.get(a);
  if (known) return known;
  const clips = new Map<ClipId, PlacedClip>();
  for (const deck of a.decks) {
    for (const track of deck.tracks) {
      for (const row of filledRows(track)) {
        const clip = track.clips[row];
        clips.set(clip.id, { deck: deck.id, track: track.id, row, clip });
      }
    }
  }
  placed.set(a, clips);
  return clips;
}

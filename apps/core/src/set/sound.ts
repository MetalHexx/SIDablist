/**
 * What a change of the set means to the sound. It is always the difference between two whole
 * arrangements, never what a gesture meant to do, so an edit, an undo and a redo cannot part.
 */
import {
  losesVoice,
  type ClipId,
  type ClipMove,
  type DeckId,
  type EngineClipState,
  type EngineState,
  type TempoRatio,
} from '../engine/index.js';
import { deckClips, findDeck, placedClips } from './find.js';
import type { CanStart } from './launch.js';
import type { Arrangement } from './types.js';

export interface SoundChange {
  /** Clips now on another deck that can play them, leftmost then topmost. */
  readonly moves: readonly ClipMove[];
  /**
   * Clips no longer in the set, those moved to a deck that cannot play them, and those on a deck
   * whose device changed to one that cannot.
   */
  readonly gone: readonly ClipId[];
  readonly ratios: readonly { readonly clip: ClipId; readonly ratio: TempoRatio | null }[];
}

/**
 * Lists every clip that left or changed deck, playing or not: the engine ignores what it does not
 * know. A clip that is new, or came back, is no change, so an undo never starts one.
 */
export function soundChange(
  before: Arrangement,
  after: Arrangement,
  canStart: CanStart,
): SoundChange {
  const was = placedClips(before);
  const now = placedClips(after);
  const moves: ClipMove[] = [];
  const gone: ClipId[] = [...was.keys()].filter((id) => !now.has(id));
  const ratios: { clip: ClipId; ratio: TempoRatio | null }[] = [];
  for (const deck of after.decks) {
    const had = findDeck(before, deck.id);
    const rewired = had !== null && had.device?.id !== deck.device?.id;
    for (const clip of deckClips(deck)) {
      const old = was.get(clip.id);
      if (old === undefined) continue;
      if (old.clip.ratio !== clip.ratio) ratios.push({ clip: clip.id, ratio: clip.ratio });
      const moved = old.deck !== deck.id;
      if (!moved && !rewired) continue;
      if (!canStart(deck, clip)) gone.push(clip.id);
      else if (moved) moves.push({ clip: clip.id, to: deck.id });
    }
  }
  return { moves, gone, ratios };
}

/** The playing clips a change would stop, for a drag to mark before the drop. */
export function stoppedBy(change: SoundChange, engine: EngineState): readonly ClipId[] {
  const playing = new Map<ClipId, EngineClipState>();
  for (const deck of engine.decks) {
    for (const clip of deck.clips) {
      if (clip.status === 'playing') playing.set(clip.id, clip);
    }
  }
  const stopped = new Set(change.gone.filter((id) => playing.has(id)));
  const landed = new Map<DeckId, readonly EngineClipState[]>();
  for (const { clip, to } of change.moves) {
    const moving = playing.get(clip);
    if (moving === undefined) continue;
    const there = landed.get(to) ?? [];
    // The first listed carries on.
    if (losesVoice(there, moving).length > 0) stopped.add(clip);
    else landed.set(to, [...there, moving]);
  }
  const leaving = new Set([...change.gone, ...change.moves.map((move) => move.clip)]);
  for (const deck of engine.decks) {
    const staying = deck.clips.filter((c) => playing.has(c.id) && !leaving.has(c.id));
    for (const arriving of landed.get(deck.id) ?? []) {
      for (const clip of losesVoice(staying, arriving)) stopped.add(clip.id);
    }
  }
  return [...stopped];
}

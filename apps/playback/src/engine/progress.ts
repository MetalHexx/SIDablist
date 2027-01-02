import type { ClipId, ClipProgress, DeckId, EngineClip, EngineProgress } from '@live-sid/core';
import type { Heard, MixDj, MixPicture } from '@sidablist/dj';

/** Where each playing clip is as heard at `nowMs`, where each paused one is held, and a stopped one at its start. */
export function progressOf(
  nowMs: number,
  picture: MixPicture | null,
  /** In the order to report them. */
  decks: readonly {
    readonly id: DeckId;
    /** The tag of a paused clip sent back to its start, which is held there whatever was heard. */
    readonly restarted: string | null;
    /** The clip it played last. */
    readonly held: ClipId | null;
  }[],
  clipOf: (tag: string) => EngineClip | undefined,
  dj: Pick<MixDj, 'heardAt'>,
): EngineProgress {
  const pictured = new Map(picture?.decks.map((deck) => [deck.deck, deck]));
  const heard: Heard = { tag: '', frame: 0, lap: 0, framesPerMs: 0 };
  const clips: ClipProgress[] = [];
  for (const { id, restarted, held: last } of decks) {
    const deck = pictured.get(id);
    if (deck?.state === 'playing') {
      if (!dj.heardAt(id, nowMs, heard)) continue;
      const clip = clipOf(heard.tag);
      if (clip === undefined) continue;
      const { frame: position, lap, framesPerMs } = heard;
      clips.push({ deck: id, clip: clip.id, position, lap, framesPerMs });
    } else if (deck?.state === 'paused' && deck.tag !== null) {
      const clip = clipOf(deck.tag);
      if (clip === undefined) continue;
      const held = restarted === deck.tag ? null : deck.held;
      clips.push({
        deck: id,
        clip: clip.id,
        position: held?.frame ?? 0,
        lap: held?.lap ?? 0,
        framesPerMs: 0,
      });
    } else if (last !== null) {
      clips.push({ deck: id, clip: last, position: 0, lap: 0, framesPerMs: 0 });
    }
  }
  return { clips };
}

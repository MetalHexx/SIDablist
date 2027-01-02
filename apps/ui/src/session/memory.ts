/**
 * What Session View keeps between two snapshots. None of it is reactive: it is read while a new
 * snapshot is worked out, and written there too.
 */
import { tuneId, type TuneFacts } from '@live-sid/core';
import { deckFace, type SessionSnapshot } from '@live-sid/core/session';
import type { ClipId } from '@live-sid/core/set';

/** Plain data compared field by field; anything else, functions among them, by identity. */
function same(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const keys = Object.keys(a);
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => same(a[key as keyof typeof a], b[key as keyof typeof b]))
  );
}

/** Remembers what was last answered under each key, and answers with it again while it is equal. */
export function keeper<K, V>(): (key: K, next: V) => V {
  const last = new Map<K, V>();
  return (key, next) => {
    const was = last.get(key);
    if (was !== undefined && same(was, next)) return was;
    last.set(key, next);
    return next;
  };
}

/** When each waiting clip was first seen to wait, as `performance.now()`: playback reports no times. */
export function waitClock() {
  const began = new Map<ClipId, number>();
  return {
    note({ engine }: SessionSnapshot): void {
      const now = performance.now();
      const waiting = new Set(engine.decks.flatMap((deck) => deck.waiting.map((clip) => clip.id)));
      for (const id of began.keys()) if (!waiting.has(id)) began.delete(id);
      for (const id of waiting) if (!began.has(id)) began.set(id, now);
    },
    /** Null for a clip that does not wait. */
    since: (clip: ClipId): number | null => began.get(clip) ?? null,
  };
}

/**
 * Every clip a deck plays, is paused on or holds stopped, whose tune's facts are known, with the tempo of that deck.
 */
export function loadedClips(
  snapshot: SessionSnapshot,
): ReadonlyMap<ClipId, { facts: TuneFacts; bpm: number | null }> {
  return new Map(
    snapshot.set.arranged.decks.flatMap((deck) => {
      const { clips, bpm } = deckFace(snapshot, deck);
      return clips.flatMap((clip) => {
        const tune = snapshot.tunes[tuneId(clip.tune)];
        if (tune?.status !== 'ready') return [];
        return [[clip.id, { facts: tune.facts, bpm }] as const];
      });
    }),
  );
}

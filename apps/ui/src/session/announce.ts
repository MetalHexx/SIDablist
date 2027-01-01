import type { SessionSnapshot } from '@live-sid/core/session';
import { placedClips, type ClipId } from '@live-sid/core/set';

function playing({ engine }: SessionSnapshot): ReadonlySet<ClipId> {
  const clips = engine.decks.flatMap((deck) => deck.clips);
  return new Set(clips.flatMap((clip) => (clip.status === 'playing' ? [clip.id] : [])));
}

/**
 * What to say of the change from one snapshot to the next: each clip of the set that started or
 * stopped, and who took the lead. Empty when there is nothing of that.
 */
export function announce(before: SessionSnapshot, after: SessionSnapshot): string {
  if (!before.ready) return '';
  const was = playing(before);
  const is = playing(after);

  // A clip just deleted is named by the set it was in; what is in neither is not of the set.
  function sentences(clips: ReadonlySet<ClipId>, but: ReadonlySet<ClipId>, did: string) {
    return [...clips].flatMap((id) => {
      if (but.has(id)) return [];
      const placed =
        placedClips(after.set.arranged).get(id) ?? placedClips(before.set.arranged).get(id);
      return placed ? [`${placed.clip.name} ${did}.`] : [];
    });
  }

  const said = [...sentences(is, was, 'started'), ...sentences(was, is, 'stopped')];
  const { lead } = after.engine;
  if (lead !== before.engine.lead) {
    const deck = after.set.arranged.decks.find((candidate) => candidate.id === lead);
    if (lead === null) said.push('The mixer leads.');
    else if (deck) said.push(`Deck ${deck.number} leads.`);
  }
  return said.join(' ');
}

import {
  IDLE_ENGINE,
  type ClipId,
  type DeckId,
  type DeviceId,
  type EngineClip,
  type EngineDeckState,
  type EngineState,
} from '@live-sid/core';
import type { MixDeckPicture, MixPicture } from '@sidablist/dj';

/** What the engine itself holds of a deck. */
export interface DeckFacts {
  readonly id: DeckId;
  readonly device: DeviceId | null;
  readonly borrows: boolean;
  readonly output: EngineDeckState['output'];
  /** A clip whose tune is not ready yet. */
  readonly unready: EngineClip | null;
  readonly failure: EngineDeckState['failure'];
  /** The clip it played last. */
  readonly held: ClipId | null;
}

/** A clip that played when anything last did, and where. */
export interface PlayedClip {
  readonly deck: DeckId;
  readonly clip: ClipId;
}

const IDLE_CONTROLS: EngineDeckState['can'] = {
  sync: true,
  lead: false,
  halve: false,
  double: false,
};

type ClipOf = (tag: string) => EngineClip | undefined;

function deckState(
  facts: DeckFacts,
  picture: MixDeckPicture | undefined,
  clipOf: ClipOf,
): EngineDeckState {
  const { id, device, borrows, output, unready, failure, held } = facts;
  const status = picture?.state;
  const playing = status === 'playing' || status === 'paused' ? status : null;
  const clip = picture?.tag != null ? clipOf(picture.tag) : undefined;
  const heard = playing !== null && clip !== undefined ? picture : undefined;
  const coming = picture?.waiting;
  const comingClip = coming ? clipOf(coming.tag) : undefined;
  return {
    id,
    device,
    borrows,
    output,
    clips:
      heard && clip && playing
        ? [{ ...clip, status: playing, playsAt: heard.ratio ?? 'normal' }]
        : [],
    held: heard ? null : held,
    waiting: unready
      ? [{ ...unready, until: 'ready' }]
      : coming && comingClip
        ? [{ ...comingClip, until: coming.lineAtMs === null ? 'ready' : 'line' }]
        : [],
    bpm: heard ? heard.bpm : null,
    onBeat: heard ? heard.onBeat : true,
    can: heard
      ? {
          sync: heard.canFollow,
          lead: heard.state === 'playing' && heard.canLead,
          halve: heard.canHalve,
          double: heard.canDouble,
        }
      : IDLE_CONTROLS,
    failure,
  };
}

/** The mix as last heard, with what only the engine knows of each deck, as an `EngineState`. */
export function engineStateOf(
  picture: MixPicture | null,
  decks: readonly DeckFacts[],
  clipOf: ClipOf,
  lastPlayed: readonly PlayedClip[],
): EngineState {
  const pictured = new Map(picture?.decks.map((deck) => [deck.deck, deck]));
  const held = ({ deck, clip }: PlayedClip): boolean => {
    const tag = pictured.get(deck)?.tag;
    return tag != null && clipOf(tag)?.id === clip;
  };
  return {
    bpm: picture?.bpm ?? IDLE_ENGINE.bpm,
    bpmReach: picture?.reach ?? IDLE_ENGINE.bpmReach,
    lead: picture?.leader ?? null,
    decks: decks.map((facts) => deckState(facts, pictured.get(facts.id), clipOf)),
    again: picture?.playing ? [] : lastPlayed.filter(held),
  };
}

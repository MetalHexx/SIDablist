import type { DeviceId } from '../model/index.js';
import {
  BPM_MAX,
  BPM_MIN,
  type EngineState,
  type TuneFacts,
  type TuneKey,
  type Voice,
} from './types.js';

/** A tune as a string key, `<hash>:<subtune>`: what `EngineTunes` is keyed by. */
export function tuneId(tune: TuneKey): string {
  return `${tune.sidHash}:${tune.subtune}`;
}

/** What every clip uses today: the whole chip, so a deck plays one clip at a time. */
export const ALL_VOICES: readonly Voice[] = [0, 1, 2];

/** Nothing known and nothing playing: what an interface shows before playback answers, and after it restarts. */
export const IDLE_ENGINE: EngineState = {
  bpm: 120,
  bpmReach: { min: BPM_MIN, max: BPM_MAX },
  lead: null,
  decks: [],
  again: [],
};

/** `repeats`: `repeatFrame` is set. `ends`: only `lengthFrames` is. `unknown`: neither. */
export function turnOf(facts: TuneFacts): 'repeats' | 'ends' | 'unknown' {
  if (facts.repeatFrame !== null) return 'repeats';
  return facts.lengthFrames !== null ? 'ends' : 'unknown';
}

/** The one taking-over rule: which of `playing` lose a voice, and so stop, when `incoming` starts. */
export function losesVoice<T extends { readonly voices: readonly Voice[] }>(
  playing: readonly T[],
  incoming: { readonly voices: readonly Voice[] },
): readonly T[] {
  return playing.filter((clip) => clip.voices.some((voice) => incoming.voices.includes(voice)));
}

/** Whether a deck of the mix plays something now: what the main transport shows. Decks that borrow do not count. */
export function isPlaying(state: EngineState): boolean {
  return state.decks.some(
    (deck) => !deck.borrows && deck.clips.some((clip) => clip.status === 'playing'),
  );
}

/** Whether there is anything for the main Play: nothing plays, and something is paused or `again` is not empty. */
export function canPlay(state: EngineState): boolean {
  if (isPlaying(state)) return false;
  return (
    state.again.length > 0 ||
    state.decks.some((deck) => !deck.borrows && deck.clips.some((clip) => clip.status === 'paused'))
  );
}

/** Whether the mixer's Master can be pressed: Auto is off, or no deck plays something that can lead. */
export function canMixerLead(state: EngineState, auto: boolean): boolean {
  return (
    !auto ||
    !state.decks.some(
      (deck) =>
        !deck.borrows && deck.can.lead && deck.clips.some((clip) => clip.status === 'playing'),
    )
  );
}

/** The devices whose own deck plays, is paused or waits: neither the player nor the device test may take them. */
export function busyDevices(state: EngineState): readonly DeviceId[] {
  return state.decks.flatMap((deck) => {
    const busy = !deck.borrows && (deck.clips.length > 0 || deck.waiting.length > 0);
    return busy && deck.device !== null ? [deck.device] : [];
  });
}

/** Why a tune cannot play when no one holds its file any more. */
export const TUNE_NOT_FOUND =
  'The file could not be found. Its folder may be offline or removed.' as const;

/** Why a deck that borrows starts nothing while its device's own deck plays, is paused or waits. */
export const DEVICE_BUSY = 'Its device is in use by a deck.' as const;

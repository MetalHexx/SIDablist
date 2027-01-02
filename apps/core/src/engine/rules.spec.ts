import { describe, expect, it } from 'vitest';
import {
  ALL_VOICES,
  IDLE_ENGINE,
  busyDevices,
  canMixerLead,
  canPlay,
  isPlaying,
  losesVoice,
  turnOf,
} from './rules.js';
import type { EngineClipState, EngineDeckState, EngineState, Voice } from './types.js';

function clip(id: string, status: EngineClipState['status'] = 'playing'): EngineClipState {
  return {
    id,
    tune: { sidHash: 'abc', subtune: 1 },
    voices: ALL_VOICES,
    ratio: null,
    status,
    playsAt: 'normal',
  };
}

function deck(id: string, overrides: Partial<EngineDeckState> = {}): EngineDeckState {
  return {
    id,
    device: `device-${id}`,
    borrows: false,
    output: 'ready',
    clips: [],
    waiting: [],
    bpm: null,
    onBeat: true,
    can: { sync: true, lead: true, halve: false, double: false },
    failure: null,
    held: null,
    ...overrides,
  };
}

function engine(decks: readonly EngineDeckState[], again: EngineState['again'] = []): EngineState {
  return { ...IDLE_ENGINE, decks, again };
}

describe('losesVoice', () => {
  it('stops every whole-chip clip a whole-chip clip takes over', () => {
    const playing = [clip('a'), clip('b')];
    expect(losesVoice(playing, { voices: ALL_VOICES })).toEqual(playing);
  });

  it('leaves the clips that share no voice, and answers the same objects in order', () => {
    const voices = (...list: Voice[]) => ({ voices: list });
    const first = voices(0);
    const apart = voices(1);
    const last = voices(1, 2);

    const lost = losesVoice([first, apart, last], voices(0, 2));

    expect(lost).toHaveLength(2);
    expect(lost[0]).toBe(first);
    expect(lost[1]).toBe(last);
    expect(losesVoice([first], voices(1))).toEqual([]);
  });
});

describe('turnOf', () => {
  it('reads what is known about the end of a turn', () => {
    const facts = { lengthFrames: 100, repeatFrame: 0, frameMs: 20, bpm: null };
    expect(turnOf(facts)).toBe('repeats');
    expect(turnOf({ ...facts, repeatFrame: null })).toBe('ends');
    expect(turnOf({ ...facts, repeatFrame: null, lengthFrames: null })).toBe('unknown');
  });
});

describe('the main transport', () => {
  const again = [{ deck: 'd1', clip: 'a' }];

  it('offers Play for paused decks and for what stopped, not while a deck plays', () => {
    const paused = deck('d1', { clips: [clip('a', 'paused')] });
    expect(canPlay(engine([paused]))).toBe(true);
    expect(canPlay(engine([deck('d1')], again))).toBe(true);
    expect(canPlay(engine([deck('d1')]))).toBe(false);
    expect(canPlay(engine([paused, deck('d2', { clips: [clip('b')] })]))).toBe(false);
  });

  it('does not count a deck that borrows', () => {
    const playing = deck('p', { borrows: true, clips: [clip('a')] });
    const paused = deck('p', { borrows: true, clips: [clip('a', 'paused')] });

    expect(isPlaying(engine([playing]))).toBe(false);
    expect(canPlay(engine([paused]))).toBe(false);
    expect(canPlay(engine([playing], again))).toBe(true);
    expect(canMixerLead(engine([playing]), true)).toBe(true);
  });

  it('lets the mixer lead unless Auto is on and a playing deck can lead', () => {
    const playing = deck('d1', { clips: [clip('a')] });
    const noBeat = deck('d1', {
      clips: [clip('a')],
      can: { sync: false, lead: false, halve: false, double: false },
    });

    expect(canMixerLead(engine([playing]), true)).toBe(false);
    expect(canMixerLead(engine([playing]), false)).toBe(true);
    expect(canMixerLead(engine([noBeat]), true)).toBe(true);
    expect(canMixerLead(engine([deck('d1', { clips: [clip('a', 'paused')] })]), true)).toBe(true);
  });
});

describe('busyDevices', () => {
  it('names the devices of the mix decks that play, are paused or wait', () => {
    const decks = [
      deck('playing', { clips: [clip('a')] }),
      deck('paused', { clips: [clip('b', 'paused')] }),
      deck('waiting', { waiting: [{ ...clip('c'), until: 'line' }] }),
      deck('idle'),
      deck('unassigned', { device: null, clips: [clip('d')] }),
      deck('player', { borrows: true, clips: [clip('e')] }),
    ];

    expect(busyDevices(engine(decks))).toEqual([
      'device-playing',
      'device-paused',
      'device-waiting',
    ]);
  });
});

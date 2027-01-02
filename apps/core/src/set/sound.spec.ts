import { describe, expect, it } from 'vitest';
import {
  ALL_VOICES,
  IDLE_ENGINE,
  type EngineClipState,
  type EngineState,
} from '../engine/index.js';
import type { Device } from '../model/index.js';
import {
  addTrack,
  foldTrack,
  keepRatio,
  landClips,
  moveTrack,
  removeClips,
  setDevice,
} from './edits.js';
import { allTracks } from './find.js';
import { noteEdit, undoStep } from './history.js';
import { startsOfClips, startsOfRow, type CanStart } from './launch.js';
import { soundChange, stoppedBy, type SoundChange } from './sound.js';
import { newSet } from './start.js';
import type { Arrangement, SetClip } from './types.js';

let ids = 0;
const newId = (): string => `id${(ids += 1)}`;

const device = (id: string): Device => ({
  id,
  output: `Out ${id}`,
  name: id.toUpperCase(),
  type: null,
  clock: 'pal',
  chips: ['6581'],
  on: true,
});

const clip = (id: string): SetClip => ({
  id,
  tune: { sidHash: 'hash', subtune: 1 },
  voices: ALL_VOICES,
  ratio: null,
  name: id,
  color: 0,
});

/** A deck with no device plays nothing, and the device `deaf` nothing either. */
const canStart: CanStart = (deck, c) =>
  deck.device !== null && deck.device.id !== 'deaf' && c.id !== 'mute';

/** Deck 1 with tracks A and B, deck 2 with C, deck 3 with D and no device; x in A, y in C. */
function mix() {
  let a = newSet([device('a'), device('b'), device('c')], newId).arranged;
  const [d1, d2, d3] = a.decks.map((d) => d.id);
  a = setDevice(addTrack(a, d1, newId), d3, null);
  const [A, B, C, D] = allTracks(a).map((t) => t.id);
  a = landClips(a, [
    { clip: clip('x'), at: { track: A, row: 0 } },
    { clip: clip('y'), at: { track: C, row: 0 } },
  ]);
  return { a, d1, d2, d3, A, B, C, D };
}

const engine = (
  a: Arrangement,
  playing: Readonly<Record<string, readonly string[]>>,
  status: EngineClipState['status'] = 'playing',
): EngineState => ({
  ...IDLE_ENGINE,
  decks: a.decks.map(({ id }) => ({
    id,
    device: null,
    borrows: false,
    output: 'ready',
    clips: (playing[id] ?? []).map((name) => ({ ...clip(name), status, playsAt: 'normal' })),
    waiting: [],
    bpm: null,
    onBeat: true,
    can: { sync: true, lead: true, halve: true, double: true },
    failure: null,
    held: null,
  })),
});

const NOTHING: SoundChange = { moves: [], gone: [], ratios: [] };

describe('soundChange', () => {
  it('carries two playing clips that change places in one edit', () => {
    const { a, d1, d2, A, C } = mix();
    const after = landClips(a, [
      { clip: clip('x'), at: { track: C, row: 0 } },
      { clip: clip('y'), at: { track: A, row: 0 } },
    ]);
    const change = soundChange(a, after, canStart);
    expect(change).toEqual({
      ...NOTHING,
      moves: [
        { clip: 'y', to: d1 },
        { clip: 'x', to: d2 },
      ],
    });
    expect(stoppedBy(change, engine(a, { [d1]: ['x'], [d2]: ['y'] }))).toEqual([]);
  });

  it('stops all but the first of two dragged into one deck, and what played there', () => {
    const { a, d2, d1, B, C } = mix();
    const full = landClips(a, [{ clip: clip('z'), at: { track: B, row: 0 } }]);
    const after = landClips(full, [
      { clip: clip('x'), at: { track: C, row: 1 } },
      { clip: clip('z'), at: { track: C, row: 2 } },
    ]);
    const change = soundChange(full, after, canStart);
    expect(change.moves).toEqual([
      { clip: 'x', to: d2 },
      { clip: 'z', to: d2 },
    ]);
    // The engine's decks here each play one of them, as if x and z were on two decks.
    const heard = engine(full, { [d1]: ['x', 'z'], [d2]: ['y'] });
    expect(stoppedBy(change, heard)).toEqual(['z', 'y']);
    expect(stoppedBy(change, engine(full, { [d1]: ['x', 'z'], [d2]: ['y'] }, 'paused'))).toEqual(
      [],
    );
    expect(stoppedBy(change, engine(full, { [d2]: ['y'] }))).toEqual([]);
  });

  it('lets go of a clip dragged onto a deck with no device', () => {
    const { a, d1, d3, D } = mix();
    const after = landClips(a, [{ clip: clip('x'), at: { track: D, row: 0 } }]);
    const change = soundChange(a, after, canStart);
    expect(change).toEqual({ ...NOTHING, gone: ['x'] });
    expect(stoppedBy(change, engine(a, { [d1]: ['x'], [d3]: [] }))).toEqual(['x']);
  });

  it('judges a deck’s new device as it judges a move', () => {
    const { a, d1 } = mix();
    const able = setDevice(a, d1, { id: 'other', name: 'Other' });
    expect(soundChange(a, able, canStart)).toEqual(NOTHING);
    const unable = setDevice(a, d1, { id: 'deaf', name: 'Deaf' });
    expect(soundChange(a, unable, canStart)).toEqual({ ...NOTHING, gone: ['x'] });
  });

  it('lists a cut clip, and a track moved with its clip, but no move within a deck', () => {
    const { a, d1, d2, B } = mix();
    expect(soundChange(a, removeClips(a, ['x']), canStart)).toEqual({ ...NOTHING, gone: ['x'] });
    const track = a.decks[0].tracks[0].id;
    const moved = moveTrack(a, track, { deck: d2, before: null });
    const change = soundChange(a, moved, canStart);
    expect(change).toEqual({ ...NOTHING, moves: [{ clip: 'x', to: d2 }] });
    expect(stoppedBy(change, engine(a, { [d1]: ['x'], [d2]: ['y'] }))).toEqual(['y']);
    const within = landClips(a, [{ clip: clip('x'), at: { track: B, row: 4 } }]);
    expect(soundChange(a, within, canStart)).toEqual(NOTHING);
  });

  it('gives a changed half or double time there and back', () => {
    const { a } = mix();
    const halved = keepRatio(a, 'x', 'half');
    expect(soundChange(a, halved, canStart).ratios).toEqual([{ clip: 'x', ratio: 'half' }]);
    expect(soundChange(halved, a, canStart).ratios).toEqual([{ clip: 'x', ratio: null }]);
  });

  it('is reversed by an undo, and never starts a clip', () => {
    const { a, d1, d2, C } = mix();
    const after = landClips(a, [{ clip: clip('x'), at: { track: C, row: 1 } }]);
    const step = undoStep(noteEdit({ past: [], future: [] }, a), after);
    const back = step?.arranged ?? after;
    expect(soundChange(a, after, canStart)).toEqual({
      ...NOTHING,
      moves: [{ clip: 'x', to: d2 }],
    });
    expect(soundChange(after, back, canStart)).toEqual({
      ...NOTHING,
      moves: [{ clip: 'x', to: d1 }],
    });
    const cut = removeClips(a, ['x']);
    expect(soundChange(cut, a, canStart)).toEqual(NOTHING);
  });
});

describe('launching', () => {
  it('takes in each deck the first clip of a row that can start, folded tracks too', () => {
    const { a, d1, d2, A, B, D } = mix();
    const filled = foldTrack(
      landClips(a, [
        { clip: clip('mute'), at: { track: A, row: 1 } },
        { clip: clip('z'), at: { track: B, row: 1 } },
        { clip: clip('silent'), at: { track: D, row: 1 } },
      ]),
      B,
      true,
    );
    expect(startsOfRow(filled, 1, canStart)).toEqual([{ deck: d1, clip: clip('z') }]);
    const both = landClips(filled, [{ clip: clip('w'), at: { track: A, row: 0 } }]);
    const two = landClips(both, [{ clip: clip('v'), at: { track: B, row: 0 } }]);
    expect(startsOfRow(two, 0, canStart).map((s) => [s.deck, s.clip.id])).toEqual([
      [d1, 'w'],
      [d2, 'y'],
    ]);
  });

  it('takes one of the selected clips for each deck, leftmost then topmost', () => {
    const { a, d1, d2, A, B } = mix();
    const filled = landClips(a, [
      { clip: clip('low'), at: { track: A, row: 5 } },
      { clip: clip('right'), at: { track: B, row: 0 } },
    ]);
    const starts = (chosen: string[]) =>
      startsOfClips(filled, chosen, canStart).map((s) => [s.deck, s.clip.id]);
    expect(starts(['y', 'right', 'low'])).toEqual([
      [d1, 'low'],
      [d2, 'y'],
    ]);
    expect(starts(['right', 'low', 'x'])).toEqual([[d1, 'x']]);
  });
});

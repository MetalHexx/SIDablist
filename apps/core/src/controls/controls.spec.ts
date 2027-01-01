import { describe, expect, it } from 'vitest';
import { ALL_VOICES } from '../engine/index.js';
import {
  addDeck,
  addTrack,
  allTracks,
  landClips,
  moveDeck,
  removeDeck,
  type Arrangement,
} from '../set/index.js';
import { controlInfo, controlName, controlsOf, readControl, type ControlRef } from './controls.js';

let ids = 0;
const newId = (): string => `id${(ids += 1)}`;

function filled(): Arrangement {
  let a = addDeck(addDeck({ decks: [], colorsTaken: 0 }, null, newId), null, newId);
  a = addTrack(a, a.decks[0].id, newId);
  const [first, , last] = allTracks(a);
  const clip = (id: string) => ({
    id,
    tune: { sidHash: 'hash', subtune: 1 },
    voices: ALL_VOICES,
    ratio: null,
    name: `Clip ${id}`,
    color: 0,
  });
  return landClips(a, [
    { clip: clip('x'), at: { track: first.id, row: 0 } },
    { clip: clip('y'), at: { track: last.id, row: 2 } },
  ]);
}

describe('control names', () => {
  it('reads back every control there is, each under its own name', () => {
    const controls = controlsOf(filled());
    for (const { name, ref } of controls) expect(readControl(name)).toEqual(ref);
    expect(new Set(controls.map((c) => c.name)).size).toBe(controls.length);
    const row: ControlRef = { of: 'row', row: 12, control: 'launch-now' };
    expect(readControl(controlName(row))).toEqual(row);
  });

  it('reads nothing from a name the app never gave', () => {
    const never = [
      '',
      'mixer',
      'mixer/volume',
      'mixer/toString',
      'app/play/now',
      'deck//mute',
      'deck/id1/fold',
      'track/id1/mute',
      'slot/id1/play',
      'slot/id1/-1/play',
      'slot/id1/01/play',
      'row/1.5/launch',
      'row//launch',
      'clip/x/play',
    ];
    for (const name of never) expect(readControl(name), name).toBeNull();
  });
});

describe('controlInfo', () => {
  it('describes one control of each owner', () => {
    const a = filled();
    const [, deck] = a.decks;
    const [track] = allTracks(a);
    const seen = (ref: ControlRef) => {
      const info = controlInfo(a, ref);
      return info && [info.name, info.kind, info.belongsTo, info.position, info.label];
    };
    expect(seen({ of: 'app', control: 'launch-wait' })).toEqual([
      'app/launch-wait',
      'value',
      'app',
      null,
      'Launch wait',
    ]);
    expect(seen({ of: 'mixer', control: 'auto' })).toEqual([
      'mixer/auto',
      'toggle',
      'mixer',
      null,
      'Auto',
    ]);
    expect(seen({ of: 'deck', deck: deck.id, control: 'mute' })).toEqual([
      `deck/${deck.id}/mute`,
      'toggle',
      'deck',
      2,
      'Deck 2 mute',
    ]);
    expect(seen({ of: 'track', track: track.id, control: 'fold' })).toEqual([
      `track/${track.id}/fold`,
      'toggle',
      'track',
      1,
      `${track.name} fold`,
    ]);
    expect(seen({ of: 'slot', track: track.id, row: 0, control: 'play' })).toEqual([
      `slot/${track.id}/0/play`,
      'button',
      'slot',
      1,
      'Clip x play',
    ]);
    expect(seen({ of: 'row', row: 2, control: 'launch' })).toEqual([
      'row/2/launch',
      'button',
      'app',
      null,
      'Row 3 launch',
    ]);
  });

  it('keeps a name and follows the place, and is null once its deck is gone', () => {
    const a = filled();
    const [first, second] = a.decks;
    const mute: ControlRef = { of: 'deck', deck: second.id, control: 'mute' };
    const moved = controlInfo(moveDeck(a, second.id, first.id), mute);
    expect([moved?.position, moved?.label]).toEqual([1, 'Deck 2 mute']);
    const gone = removeDeck(a, second.id);
    expect(controlInfo(gone, mute)).toBeNull();
    const fold: ControlRef = { of: 'track', track: second.tracks[0].id, control: 'fold' };
    expect(controlInfo(gone, fold)).toBeNull();
  });
});

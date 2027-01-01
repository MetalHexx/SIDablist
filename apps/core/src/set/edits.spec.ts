import { describe, expect, it } from 'vitest';
import { ALL_VOICES } from '../engine/index.js';
import type { Device } from '../model/index.js';
import { DECK_MIN_WIDTH, FACTORY_COLORS, TRACK_NAME_MAX, TRACK_WIDTH } from './defaults.js';
import {
  addDeck,
  addTrack,
  colorClips,
  colorTrack,
  duplicateTrack,
  foldTrack,
  freeDevice,
  keepRatio,
  landClips,
  moveDeck,
  moveTrack,
  removeClips,
  removeDeck,
  removeTrack,
  renameTrack,
  resizeEveryTrack,
  resizeTrack,
  setDevice,
} from './edits.js';
import { allTracks, clipAt, lastFilledRow, placedClips } from './find.js';
import { newSet } from './start.js';
import type { Arrangement, SetClip } from './types.js';

// Core's tsconfig has no DOM lib and no Node types.
declare const structuredClone: <T>(value: T) => T;

let ids = 0;
const newId = (): string => `id${(ids += 1)}`;

const device = (id: string, over: Partial<Device> = {}): Device => ({
  id,
  output: `Out ${id}`,
  name: id.toUpperCase(),
  type: null,
  clock: 'pal',
  chips: ['6581'],
  on: true,
  ...over,
});

const clip = (id: string): SetClip => ({
  id,
  tune: { sidHash: 'hash', subtune: 1 },
  voices: ALL_VOICES,
  ratio: null,
  name: id,
  color: 0,
});

const names = (a: Arrangement): string[][] => a.decks.map((d) => d.tracks.map((t) => t.name));
const trackIds = (a: Arrangement): string[] => allTracks(a).map((t) => t.id);
const widths = (a: Arrangement): number[] => allTracks(a).map((t) => t.width);
const two = (): Arrangement => newSet([device('a'), device('b')], newId).arranged;

describe('newSet', () => {
  it('gives each device a deck with one track, and no devices one deck with none', () => {
    const set = newSet([device('a'), device('b')], newId);
    expect(set.arranged.decks.map((d) => [d.number, d.device])).toEqual([
      [1, { id: 'a', name: 'A' }],
      [2, { id: 'b', name: 'B' }],
    ]);
    expect(names(set.arranged)).toEqual([['Track 1'], ['Track 2']]);
    expect(newSet([], newId).arranged.decks.map((d) => [d.device, d.tracks.length])).toEqual([
      [null, 1],
    ]);
  });

  it('stays plain data with clips in it', () => {
    const set = newSet([device('a')], newId);
    const [track] = trackIds(set.arranged);
    const filled = {
      ...set,
      arranged: landClips(set.arranged, [{ clip: clip('x'), at: { track, row: 3 } }]),
    };
    expect(structuredClone(filled)).toEqual(filled);
  });
});

describe('decks', () => {
  it('takes the lowest free number and keeps numbers through a move', () => {
    const start = addDeck(two(), null, newId);
    const [first, second, third] = start.decks.map((d) => d.id);
    const again = addDeck(removeDeck(start, second), null, newId);
    expect(again.decks.map((d) => d.number)).toEqual([1, 3, 2]);
    const moved = moveDeck(start, third, first);
    expect(moved.decks.map((d) => d.number)).toEqual([3, 1, 2]);
    expect(moveDeck(moved, third, null).decks.map((d) => d.number)).toEqual([1, 2, 3]);
    expect(moveDeck(start, first, second)).toBe(start);
    expect(moveDeck(start, third, null)).toBe(start);
    expect(moveDeck(start, first, 'gone')).toBe(start);
  });

  it('lets the last deck be removed', () => {
    const a = newSet([], newId).arranged;
    expect(removeDeck(a, a.decks[0].id).decks).toEqual([]);
    expect(removeDeck(a, 'gone')).toBe(a);
  });

  it('refuses a device another deck holds', () => {
    const a = two();
    const [first, second] = a.decks.map((d) => d.id);
    expect(setDevice(a, second, { id: 'a', name: 'A' })).toBe(a);
    expect(addDeck(a, { id: 'a', name: 'A' }, newId)).toBe(a);
    expect(setDevice(a, first, { id: 'a', name: 'A' })).toBe(a);
    const freed = setDevice(a, first, null);
    expect(setDevice(freed, second, { id: 'a', name: 'A' }).decks[1].device?.id).toBe('a');
  });

  it('finds the first switched-on, available device no deck holds', () => {
    const a = newSet([device('a')], newId).arranged;
    const devices = [device('a'), device('b', { on: false }), device('c'), device('d')];
    expect(freeDevice(a, devices, ['a', 'b', 'd'])).toEqual({ id: 'd', name: 'D' });
    expect(freeDevice(a, devices, ['a', 'c', 'd'])).toEqual({ id: 'c', name: 'C' });
    expect(freeDevice(a, devices, ['a'])).toBeNull();
  });
});

describe('tracks', () => {
  it('names and colors new tracks, after deletions too', () => {
    let a = two();
    a = addTrack(a, a.decks[0].id, newId);
    expect(names(a)).toEqual([['Track 1', 'Track 3'], ['Track 2']]);
    expect(allTracks(a).map((t) => t.color)).toEqual([
      FACTORY_COLORS[0],
      FACTORY_COLORS[2],
      FACTORY_COLORS[1],
    ]);
    a = removeTrack(a, a.decks[0].tracks[0].id);
    a = addTrack(a, a.decks[1].id, newId);
    expect(names(a)).toEqual([['Track 3'], ['Track 2', 'Track 4']]);
    expect(a.decks[1].tracks[1].color).toBe(FACTORY_COLORS[3]);
  });

  it('goes round the run of colors again', () => {
    let a = newSet([], newId).arranged;
    a = FACTORY_COLORS.reduce((next) => addTrack(next, next.decks[0].id, newId), a);
    expect(allTracks(a).at(-1)?.color).toBe(FACTORY_COLORS[0]);
  });

  it('duplicates a track just after it, with new ids and no color from the run', () => {
    let a = two();
    const [source] = trackIds(a);
    a = landClips(a, [{ clip: clip('x'), at: { track: source, row: 2 } }]);
    a = addTrack(a, a.decks[0].id, newId);
    const next = duplicateTrack(a, source, newId);
    const [original, copy] = next.decks[0].tracks;
    expect(next.decks[0].tracks).toHaveLength(3);
    expect(copy).toMatchObject({ name: original.name, color: original.color });
    expect(copy.id).not.toBe(original.id);
    expect(copy.clips[2]).toEqual({ ...clip('x'), id: copy.clips[2].id });
    expect(copy.clips[2].id).not.toBe('x');
    expect(next.colorsTaken).toBe(a.colorsTaken);
  });

  it('moves a track within a deck, into another and into an empty one', () => {
    let a = two();
    a = addTrack(a, a.decks[0].id, newId);
    const [left, right] = a.decks.map((d) => d.id);
    const [one, three, second] = trackIds(a);

    const within = moveTrack(a, three, { deck: left, before: one });
    expect(names(within)).toEqual([['Track 3', 'Track 1'], ['Track 2']]);

    const across = moveTrack(a, one, { deck: right, before: second });
    expect(names(across)).toEqual([['Track 3'], ['Track 1', 'Track 2']]);

    const emptied = removeTrack(a, second);
    expect(emptied.decks[1].tracks).toEqual([]);
    const into = moveTrack(emptied, one, { deck: right, before: null });
    expect(names(into)).toEqual([['Track 3'], ['Track 1']]);

    expect(moveTrack(a, one, { deck: left, before: three })).toBe(a);
    expect(moveTrack(a, one, { deck: left, before: one })).toBe(a);
    expect(moveTrack(a, one, { deck: right, before: three })).toBe(a);
  });

  it('trims and cuts a name, and ignores an empty one', () => {
    const a = two();
    const [track] = trackIds(a);
    const long = `  ${'n'.repeat(TRACK_NAME_MAX + 5)}  `;
    expect(allTracks(renameTrack(a, track, long))[0].name).toBe('n'.repeat(TRACK_NAME_MAX));
    expect(renameTrack(a, track, '   ')).toBe(a);
    expect(renameTrack(a, track, ' Track 1 ')).toBe(a);
  });
});

describe('widths', () => {
  it('holds a lone track to the deck minimum, and rounds', () => {
    const a = newSet([], newId).arranged;
    const [track] = trackIds(a);
    expect(widths(resizeTrack(a, track, 10))).toEqual([DECK_MIN_WIDTH]);
    expect(widths(resizeTrack(a, track, 300.6))).toEqual([301]);
    expect(resizeTrack(a, track, Number.NaN)).toBe(a);
  });

  it('holds a track by what its neighbors show', () => {
    let a = newSet([], newId).arranged;
    a = addTrack(a, a.decks[0].id, newId);
    const [first, second] = trackIds(a);
    expect(widths(resizeTrack(a, first, 10))[0]).toBe(TRACK_WIDTH.min);
    const folded = foldTrack(a, second, true);
    expect(widths(resizeTrack(folded, first, 10))[0]).toBe(DECK_MIN_WIDTH - TRACK_WIDTH.folded);
  });

  it('holds every track of each deck together', () => {
    let a = two();
    a = addTrack(a, a.decks[0].id, newId);
    expect(widths(resizeEveryTrack(a, 10))).toEqual([
      TRACK_WIDTH.min,
      TRACK_WIDTH.min,
      DECK_MIN_WIDTH,
    ]);
    const folded = foldTrack(a, trackIds(a)[1], true);
    expect(widths(resizeEveryTrack(folded, 10))[0]).toBe(DECK_MIN_WIDTH - TRACK_WIDTH.folded);
    expect(widths(resizeEveryTrack(a, 400))).toEqual([400, 400, 400]);
    expect(resizeEveryTrack(a, TRACK_WIDTH.start)).toBe(a);
  });
});

describe('clips', () => {
  const filled = (): { a: Arrangement; left: string; right: string } => {
    const empty = two();
    const [left, right] = trackIds(empty);
    const a = landClips(empty, [
      { clip: clip('x'), at: { track: left, row: 0 } },
      { clip: clip('y'), at: { track: left, row: 4 } },
    ]);
    return { a, left, right };
  };

  it('moves a clip out of where it was, replacing what the slot held', () => {
    const { a, left } = filled();
    const x = clipAt(a, { track: left, row: 0 })!;
    const next = landClips(a, [{ clip: x, at: { track: left, row: 4 } }]);
    expect([...placedClips(next).values()].map((p) => [p.clip.id, p.row])).toEqual([['x', 4]]);
    expect(lastFilledRow(next)).toBe(4);
  });

  it('lets clips of a group land on slots others of it are leaving', () => {
    const { a, left } = filled();
    const x = clipAt(a, { track: left, row: 0 })!;
    const y = clipAt(a, { track: left, row: 4 })!;
    const swapped = landClips(a, [
      { clip: x, at: { track: left, row: 4 } },
      { clip: y, at: { track: left, row: 0 } },
    ]);
    expect(clipAt(swapped, { track: left, row: 0 })).toBe(y);
    expect(clipAt(swapped, { track: left, row: 4 })).toBe(x);
  });

  it('lands none of a group when one slot is off the grid', () => {
    const { a, left, right } = filled();
    for (const at of [
      { track: 'gone', row: 0 },
      { track: right, row: -1 },
    ]) {
      expect(
        landClips(a, [
          { clip: clip('z'), at: { track: left, row: 1 } },
          { clip: clip('w'), at },
        ]),
      ).toBe(a);
    }
  });

  it('says an empty set has no filled row', () => {
    expect(lastFilledRow(two())).toBe(-1);
  });

  it('keeps every deck, track and clip an edit did not touch', () => {
    const { a, left } = filled();
    for (const next of [
      colorClips(a, ['x'], 5),
      keepRatio(a, 'x', 'half'),
      removeClips(a, ['x']),
      renameTrack(a, left, 'Bass'),
      colorTrack(a, left, 3),
    ]) {
      expect(next).not.toBe(a);
      expect(next.decks[1]).toBe(a.decks[1]);
      expect(next.decks[0].tracks[0].clips[4]).toBe(a.decks[0].tracks[0].clips[4]);
    }
    expect(colorTrack(a, left, 3).decks[0].tracks[0].clips).toBe(a.decks[0].tracks[0].clips);
  });

  it('returns the same arrangement when nothing changes', () => {
    const { a, left } = filled();
    const x = clipAt(a, { track: left, row: 0 })!;
    for (const next of [
      landClips(a, []),
      landClips(a, [{ clip: x, at: { track: left, row: 0 } }]),
      removeClips(a, ['gone']),
      colorClips(a, ['x'], 0),
      colorClips(a, ['x'], 70),
      colorClips(a, ['x'], -1),
      keepRatio(a, 'x', null),
      colorTrack(a, left, 70),
      foldTrack(a, left, false),
      removeTrack(a, 'gone'),
      addTrack(a, 'gone', newId),
      duplicateTrack(a, 'gone', newId),
    ]) {
      expect(next).toBe(a);
    }
  });
});

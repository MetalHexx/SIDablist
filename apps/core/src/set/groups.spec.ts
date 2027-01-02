import { describe, expect, it } from 'vitest';
import { ALL_VOICES } from '../engine/index.js';
import { addTrack, foldTrack, landClips } from './edits.js';
import { allTracks, placedClips } from './find.js';
import {
  asCopies,
  clipboardOf,
  duplicateLandings,
  moveLandings,
  pasteLandings,
  type Landing,
} from './groups.js';
import { newSet } from './start.js';
import type { Arrangement } from './types.js';

let ids = 0;
const newId = (): string => `id${(ids += 1)}`;

/** Two decks of two tracks, and the tracks' ids left to right. */
function grid(): { a: Arrangement; t: string[] } {
  const device = (id: string) =>
    ({ id, output: id, name: id, type: null, clock: 'pal', chips: ['6581'], on: true }) as const;
  let a = newSet([device('a'), device('b')], newId).arranged;
  for (const deck of a.decks) a = addTrack(a, deck.id, newId);
  return { a, t: allTracks(a).map((track) => track.id) };
}

/** Clips named by the caller, each at a track and row. */
function place(a: Arrangement, clips: readonly [string, string, number][]): Arrangement {
  return landClips(
    a,
    clips.map(([id, track, row]) => ({
      clip: {
        id,
        tune: { sidHash: 'hash', subtune: 1 },
        voices: ALL_VOICES,
        ratio: null,
        name: id,
        color: 0,
      },
      at: { track, row },
    })),
  );
}

const where = (landings: readonly Landing[] | null) =>
  landings?.map(({ clip, at }) => [clip.id, at.track, at.row]) ?? null;

const contents = (a: Arrangement) =>
  [...placedClips(a).values()].map((p) => [p.clip.id, p.track, p.row]);

/** A group two columns wide and two rows high in the first two tracks, from row 1. */
function group(): { a: Arrangement; t: string[] } {
  const { a, t } = grid();
  return {
    a: place(a, [
      ['x', t[0], 1],
      ['y', t[0], 2],
      ['z', t[1], 2],
    ]),
    t,
  };
}
const ALL = ['x', 'y', 'z'];

describe('moveLandings', () => {
  const drop = (a: Arrangement, from: string, track: string, row: number) =>
    moveLandings(a, ALL, { track: from, row: 1 }, { track, row });

  it('moves a group one row onto itself', () => {
    const { a, t } = group();
    expect(contents(landClips(a, drop(a, t[0], t[0], 2)!))).toEqual([
      ['x', t[0], 2],
      ['y', t[0], 3],
      ['z', t[1], 3],
    ]);
  });

  it('keeps its arrangement across decks and over a folded track', () => {
    const { a, t } = group();
    expect(where(drop(a, t[0], t[1], 1))).toEqual([
      ['x', t[1], 1],
      ['y', t[1], 2],
      ['z', t[2], 2],
    ]);
    expect(where(drop(foldTrack(a, t[2], true), t[0], t[1], 1))).toEqual([
      ['x', t[1], 1],
      ['y', t[1], 2],
      ['z', t[3], 2],
    ]);
  });

  it('replaces what filled slots held', () => {
    const { a, t } = group();
    const filled = place(a, [
      ['old', t[2], 1],
      ['other', t[3], 1],
    ]);
    expect(contents(landClips(filled, drop(filled, t[0], t[2], 1)!))).toEqual([
      ['x', t[2], 1],
      ['y', t[2], 2],
      ['other', t[3], 1],
      ['z', t[3], 2],
    ]);
  });

  it('is refused past each edge', () => {
    const { a, t } = group();
    expect(drop(a, t[0], t[3], 1)).toBeNull();
    expect(drop(a, t[1], t[0], 1)).toBeNull();
    expect(moveLandings(a, ALL, { track: t[0], row: 2 }, { track: t[0], row: 0 })).toBeNull();
  });

  it('is refused when part of the group is in a folded track', () => {
    const { a, t } = group();
    expect(drop(foldTrack(a, t[1], true), t[0], t[2], 1)).toBeNull();
  });
});

describe('paste', () => {
  it('puts the top left corner on the slot, as new clips each time', () => {
    const { a, t } = group();
    const clipboard = clipboardOf(a, ALL);
    const once = asCopies(pasteLandings(a, clipboard, { track: t[2], row: 5 })!, newId);
    const twice = asCopies(pasteLandings(a, clipboard, { track: t[2], row: 8 })!, newId);
    expect(once.map(({ at }) => [at.track, at.row])).toEqual([
      [t[2], 5],
      [t[2], 6],
      [t[3], 6],
    ]);
    const pasted = landClips(landClips(a, once), twice);
    expect(placedClips(pasted).size).toBe(9);
  });

  it('counts columns in open tracks', () => {
    const { a, t } = group();
    const folded = foldTrack(a, t[2], true);
    expect(
      pasteLandings(folded, clipboardOf(folded, ALL), { track: t[1], row: 0 })?.map(
        ({ at }) => at.track,
      ),
    ).toEqual([t[1], t[1], t[3]]);
  });

  it('is refused past the edges, and into a folded track', () => {
    const { a, t } = group();
    const clipboard = clipboardOf(a, ALL);
    expect(pasteLandings(a, clipboard, { track: t[3], row: 0 })).toBeNull();
    expect(pasteLandings(a, clipboard, { track: t[0], row: -1 })).toBeNull();
    const folded = foldTrack(a, t[3], true);
    expect(pasteLandings(folded, clipboard, { track: t[3], row: 0 })).toBeNull();
  });
});

describe('duplicateLandings', () => {
  it('goes one group height below', () => {
    const { a, t } = group();
    expect(where(duplicateLandings(a, ALL))).toEqual([
      ['x', t[0], 3],
      ['y', t[0], 4],
      ['z', t[1], 4],
    ]);
  });

  it('looks further down until every slot is empty', () => {
    const { a, t } = group();
    const blocked = place(a, [
      ['first-in-the-way', t[1], 4],
      ['second-in-the-way', t[1], 5],
    ]);
    expect(where(duplicateLandings(blocked, ALL))).toEqual([
      ['x', t[0], 5],
      ['y', t[0], 6],
      ['z', t[1], 6],
    ]);
  });
});

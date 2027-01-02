import { describe, expect, it } from 'vitest';
import {
  ALL_VOICES,
  IDLE_ENGINE,
  tuneId,
  type EngineClipState,
  type EngineDeckState,
  type EngineState,
  type EngineWaitingClip,
  type TuneFacts,
} from '../engine/index.js';
import type { Device } from '../model/index.js';
import {
  addTrack,
  allTracks,
  clipboardOf,
  foldTrack,
  goTo,
  landClips,
  newSet,
  selectSlot,
  setDevice,
  type Arrangement,
  type SetClip,
  type SetDeck,
  type SetTune,
} from '../set/index.js';
import {
  clipFace,
  controlState,
  deckFace,
  deviceChoices,
  isBusy,
  isRunning,
  problemOf,
  rowFace,
} from './faces.js';
import { menuOf, pasteCorner } from './menus.js';
import type { SessionSnapshot } from './types.js';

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

const clip = (id: string, sidHash = 'hash'): SetClip => ({
  id,
  tune: { sidHash, subtune: 1 },
  voices: ALL_VOICES,
  ratio: null,
  name: id,
  color: 0,
});

const tune = (sidHash: string, over: Partial<SetTune> = {}): SetTune => ({
  sidHash,
  bytes: new Uint8Array(),
  title: sidHash,
  fileName: `${sidHash}.sid`,
  sids: 1,
  fm: false,
  ...over,
});

const facts = (bpm: number | null): TuneFacts => ({
  lengthFrames: 100,
  repeatFrame: null,
  frameMs: 20,
  bpm,
});

const heard = (c: SetClip, status: 'playing' | 'paused' = 'playing'): EngineClipState => ({
  ...c,
  status,
  playsAt: 'normal',
});

const waits = (c: SetClip, until: 'ready' | 'line' = 'line'): EngineWaitingClip => ({
  ...c,
  until,
});

const engineDeck = (deck: SetDeck, over: Partial<EngineDeckState> = {}): EngineDeckState => ({
  id: deck.id,
  device: deck.device?.id ?? null,
  borrows: false,
  output: 'ready',
  clips: [],
  waiting: [],
  bpm: null,
  onBeat: true,
  can: { sync: true, lead: false, halve: false, double: false },
  failure: null,
  held: null,
  ...over,
});

const engine = (
  decks: readonly EngineDeckState[],
  over: Partial<EngineState> = {},
): EngineState => ({ ...IDLE_ENGINE, decks, ...over });

const devices = [device('a'), device('b')];

/** Two decks on two devices; `x` and `y` in the first deck's two tracks, `z` in the second deck. */
function fixture() {
  const set = newSet(devices, newId);
  let a: Arrangement = addTrack(set.arranged, set.arranged.decks[0].id, newId);
  const [left, right, other] = allTracks(a);
  const x = clip('x');
  const y = clip('y', 'other');
  const z = clip('z');
  a = landClips(a, [
    { clip: x, at: { track: left.id, row: 0 } },
    { clip: y, at: { track: right.id, row: 1 } },
    { clip: z, at: { track: other.id, row: 0 } },
  ]);
  const snapshot: SessionSnapshot = {
    ready: true,
    set: { ...set, arranged: a, tunes: { hash: tune('hash'), other: tune('other') } },
    selection: goTo({ at: 'add-deck' }),
    clipboard: null,
    canUndo: false,
    canRedo: false,
    engine: IDLE_ENGINE,
    tunes: {},
    lost: {},
    devices,
    states: { a: 'available', b: 'available' },
  };
  const [first, second] = a.decks;
  return { snapshot, first, second, left, right, other, x, y, z };
}

describe('clipFace', () => {
  it('says what the play button does in each state', () => {
    const { snapshot, first, x } = fixture();
    const face = (over: Partial<EngineDeckState>) =>
      clipFace({ ...snapshot, engine: engine([engineDeck(first, over)]) }, first, x);
    expect(face({})).toMatchObject({ loaded: null, waiting: false, press: 'launch' });
    expect(face({ waiting: [waits(x)] })).toMatchObject({ loaded: null, press: 'cancel' });
    expect(face({ clips: [heard(x)] })).toMatchObject({ loaded: 'playing', press: 'pause' });
    expect(face({ clips: [heard(x, 'paused')] })).toMatchObject({
      loaded: 'paused',
      press: 'resume',
    });
  });

  it('can be pressed without a device only while it plays, is paused or waits', () => {
    const { snapshot, first, x } = fixture();
    const gone: SessionSnapshot = { ...snapshot, states: { a: 'missing' } };
    expect(clipFace(gone, first, x).enabled).toBe(false);
    const playing = { ...gone, engine: engine([engineDeck(first, { clips: [heard(x)] })]) };
    expect(clipFace(playing, first, x).enabled).toBe(true);
  });

  it('plays on in its new slot while the engine still reports it on the old deck', () => {
    const { snapshot, first, second, other, x } = fixture();
    const arranged = landClips(snapshot.set.arranged, [
      { clip: x, at: { track: other.id, row: 3 } },
    ]);
    const moved: SessionSnapshot = {
      ...snapshot,
      set: { ...snapshot.set, arranged },
      engine: engine([engineDeck(first, { clips: [heard(x)] }), engineDeck(second)]),
    };
    expect(clipFace(moved, arranged.decks[1], x).loaded).toBe('playing');
  });

  it('is both playing and waiting when launched again, and not ending', () => {
    const { snapshot, first, x } = fixture();
    const again = {
      ...snapshot,
      engine: engine([engineDeck(first, { clips: [heard(x)], waiting: [waits(x)] })]),
    };
    expect(clipFace(again, first, x)).toMatchObject({
      loaded: 'playing',
      waiting: true,
      ending: false,
      press: 'cancel',
    });
  });

  it('is ending only once the next clip waits for its line', () => {
    const { snapshot, first, x, y } = fixture();
    const ending = (until: 'ready' | 'line') => {
      const state = engineDeck(first, { clips: [heard(x)], waiting: [waits(y, until)] });
      return clipFace({ ...snapshot, engine: engine([state]) }, first, x).ending;
    };
    expect(ending('ready')).toBe(false);
    expect(ending('line')).toBe(true);
  });

  it('is scanning until there is a report, unless its file is lost', () => {
    const { snapshot, first, x } = fixture();
    expect(clipFace(snapshot, first, x)).toMatchObject({ scanning: true, noBeat: false });
    expect(clipFace({ ...snapshot, lost: { hash: 'Gone.' } }, first, x).scanning).toBe(false);
    const scanned: SessionSnapshot = {
      ...snapshot,
      tunes: { [tuneId(x.tune)]: { tune: x.tune, status: 'ready', facts: facts(null) } },
    };
    expect(clipFace(scanned, first, x)).toMatchObject({ scanning: false, noBeat: true });
  });
});

describe('problemOf', () => {
  it('names the lost file, then the device, then the tune, then the deck', () => {
    const { snapshot, first, x } = fixture();
    const failed: SessionSnapshot = {
      ...snapshot,
      engine: engine([engineDeck(first, { failure: { clip: x.id, reason: 'It broke.' } })]),
    };
    expect(problemOf(failed, first, x)).toBe('It broke.');
    const broken: SessionSnapshot = {
      ...failed,
      tunes: { [tuneId(x.tune)]: { tune: x.tune, status: 'failed', reason: 'Bad file.' } },
    };
    expect(problemOf(broken, first, x)).toBe('Bad file.');
    const unplayable: SessionSnapshot = {
      ...broken,
      set: { ...broken.set, tunes: { hash: tune('hash', { sids: 2 }) } },
    };
    expect(problemOf(unplayable, first, x)).toBe('Needs 2 SIDs. A has 1.');
    expect(problemOf({ ...unplayable, lost: { hash: 'Gone.' } }, first, x)).toBe('Gone.');
  });
});

describe('rowFace', () => {
  it('passes over a failed clip, which a press may still retry', () => {
    const { snapshot, first, right, x } = fixture();
    const y = clip('w', 'other');
    const arranged = landClips(snapshot.set.arranged, [
      { clip: y, at: { track: right.id, row: 0 } },
    ]);
    const failed: SessionSnapshot = {
      ...snapshot,
      set: { ...snapshot.set, arranged },
      tunes: { [tuneId(x.tune)]: { tune: x.tune, status: 'failed', reason: 'Bad file.' } },
    };
    const deck = arranged.decks[0];
    expect(rowFace(failed, 0).starts.find((start) => start.deck === first.id)?.clip).toBe(y);
    expect(clipFace(failed, deck, x)).toMatchObject({ problem: 'Bad file.', enabled: true });
  });

  it('waits when a clip of the row does', () => {
    const { snapshot, first, x } = fixture();
    const waiting = {
      ...snapshot,
      engine: engine([engineDeck(first, { waiting: [waits(x)] })]),
    };
    expect(rowFace(waiting, 0).waiting).toBe(true);
    expect(rowFace(waiting, 1).waiting).toBe(false);
  });
});

describe('deckFace', () => {
  it('lists what the engine reports, wherever those clips are now', () => {
    const { snapshot, first, x, y } = fixture();
    const playing = {
      ...snapshot,
      engine: engine([
        engineDeck(first, { clips: [heard(x)], waiting: [waits(y)], onBeat: false }),
      ]),
    };
    expect(deckFace(playing, first)).toMatchObject({
      status: 'playing',
      clips: [x],
      next: [y],
      offBeat: true,
    });
  });

  it('keeps the clip it played last once stopped, while that is still on the deck', () => {
    const { snapshot, first, x, z } = fixture();
    const holding = (held: string) => ({
      ...snapshot,
      engine: engine([engineDeck(first, { held })]),
    });
    expect(deckFace(holding(x.id), first)).toMatchObject({ status: 'stopped', clips: [x] });
    const play = `deck/${first.id}/play`;
    expect(controlState(holding(x.id), play)).toMatchObject({ enabled: true, on: false });
    expect(controlState(holding(x.id), `deck/${first.id}/stop`).enabled).toBe(false);
    expect(controlState({ ...holding(x.id), states: {} }, play).enabled).toBe(false);
    expect(deckFace(holding(z.id), first)).toMatchObject({ status: 'empty', clips: [] });
  });

  it('offers the switched-on devices, marking one taken and its own one missing', () => {
    const { snapshot, first } = fixture();
    const off = { ...snapshot, devices: [device('a', { on: false }), device('b'), device('c')] };
    expect(deviceChoices(off, first)).toEqual([
      { id: 'a', name: 'A', taken: false, missing: true },
      { id: 'b', name: 'B', taken: true, missing: false },
      { id: 'c', name: 'C', taken: false, missing: false },
    ]);
  });

  it('keeps the name the set kept for a device the settings do not have', () => {
    const { snapshot, first } = fixture();
    const arranged = setDevice(snapshot.set.arranged, first.id, { id: 'q', name: 'Old cart' });
    const elsewhere = { ...snapshot, set: { ...snapshot.set, arranged } };
    const deck = arranged.decks[0];
    expect(deviceChoices(elsewhere, deck)[0]).toMatchObject({ name: 'Old cart', missing: true });
    expect(controlState(elsewhere, `deck/${deck.id}/device`)).toMatchObject({
      value: 1,
      range: { min: 0, max: 3 },
    });
  });
});

describe('controlState', () => {
  it('holds the mixer Master while Auto has a deck to lead', () => {
    const { snapshot, first, x } = fixture();
    const can = { sync: true, lead: true, halve: false, double: false };
    const state = engine([engineDeck(first, { clips: [heard(x)], can })], { lead: first.id });
    const led = { ...snapshot, engine: state };
    expect(controlState(led, 'mixer/master')).toMatchObject({ enabled: false, on: false });
    expect(controlState(led, `deck/${first.id}/master`)).toMatchObject({ enabled: true, on: true });
    const auto = { ...led.set.played, auto: false };
    const manual = { ...led, set: { ...led.set, played: auto } };
    expect(controlState(manual, 'mixer/master').enabled).toBe(true);
  });

  it('turns Sync off where there is no beat, and ½ off out of reach', () => {
    const { snapshot, first, x } = fixture();
    const can = { sync: false, lead: false, halve: false, double: true };
    const state = { ...snapshot, engine: engine([engineDeck(first, { clips: [heard(x)], can })]) };
    expect(controlState(state, `deck/${first.id}/sync`)).toMatchObject({
      enabled: false,
      on: false,
    });
    expect(controlState(state, `deck/${first.id}/half`).enabled).toBe(false);
    expect(controlState(state, `deck/${first.id}/double`).enabled).toBe(true);
  });

  it('is disabled for a control whose deck, track or clip is not there', () => {
    const { snapshot, left } = fixture();
    const absent = [
      'deck/nowhere/mute',
      'track/nowhere/fold',
      `slot/${left.id}/7/play`,
      'row/7/launch',
      'nonsense',
    ];
    for (const name of absent) expect(controlState(snapshot, name).enabled, name).toBe(false);
  });

  it('stops a waiting or borrowed clip, and Play comes back only for the mix', () => {
    const { snapshot, first, x } = fixture();
    const borrowed = engineDeck(first, { borrows: true, clips: [heard(x)] });
    const alone = engine([borrowed]);
    expect(isRunning(alone)).toBe(true);
    expect(controlState({ ...snapshot, engine: alone }, 'app/play').enabled).toBe(false);
    const paused = engine([engineDeck(first, { clips: [heard(x, 'paused')] })]);
    expect(isRunning(paused)).toBe(false);
    expect(isBusy(paused)).toBe(true);
    expect(controlState({ ...snapshot, engine: paused }, 'app/play-on').enabled).toBe(true);
  });
});

describe('menuOf', () => {
  it('pastes at the top left corner of the selection, and only where the clips fit', () => {
    const { snapshot, left, right, x, y } = fixture();
    const a = snapshot.set.arranged;
    let selection = selectSlot(a, snapshot.selection, { track: left.id, row: 4 }, 'only');
    selection = selectSlot(a, selection, { track: right.id, row: 2 }, 'toggle');
    expect(pasteCorner({ ...snapshot, selection })).toEqual({ track: left.id, row: 2 });

    const clipboard = clipboardOf(a, [x.id, y.id]);
    const pasteAt = (track: string, arranged: Arrangement = a) => {
      const at = {
        ...snapshot,
        set: { ...snapshot.set, arranged },
        clipboard,
        selection: goTo({ at: 'slot', track, row: 6 }),
      };
      return menuOf(at, 'windows')?.items.find((item) => item.action === 'edit.paste')?.enabled;
    };
    expect(pasteAt(left.id)).toBe(true);
    // Two columns wide: the last open track has no room for the second.
    expect(pasteAt(allTracks(a)[2].id)).toBe(false);
    expect(
      pasteAt(left.id, foldTrack(foldTrack(a, right.id, true), allTracks(a)[2].id, true)),
    ).toBe(false);
  });
});

import { describe, expect, it } from 'vitest';
import { ALL_VOICES, TUNE_NOT_FOUND, type EngineCommand } from '../engine/index.js';
import {
  addTrack,
  allTracks,
  landClips,
  newSet,
  type SetClip,
  type SetDocument,
  type SetTune,
} from '../set/index.js';
import { createHarness, device, drain, tuneSelection } from '../testing/session-harness.js';

type Harness = ReturnType<typeof createHarness>;

const clip = (id: string, sidHash: string): SetClip => ({
  id,
  tune: { sidHash, subtune: 1 },
  voices: ALL_VOICES,
  ratio: null,
  name: id,
  color: 0,
});

const setTune = (sidHash: string): SetTune => ({
  sidHash,
  bytes: new Uint8Array([1]),
  title: sidHash,
  fileName: `${sidHash}.sid`,
  sids: 1,
  fm: false,
});

/** Decks `d1` on `a` and `d2` on `b`, each with one track, `t1` and `t2`: clips `one` and `two`. */
function givenSet(): SetDocument {
  const ids = ['d1', 't1', 'd2', 't2'];
  const set = newSet([device('a'), device('b')], () => ids.shift() ?? 'spare');
  return {
    ...set,
    arranged: landClips(set.arranged, [
      { clip: clip('one', 'h1'), at: { track: 't1', row: 0 } },
      { clip: clip('two', 'h2'), at: { track: 't2', row: 0 } },
    ]),
    played: { ...set.played, bpm: 133 },
    tunes: { h1: setTune('h1'), h2: setTune('h2') },
  };
}

/** The given set, with the clips named already playing. */
async function live(...tracks: readonly ('t1' | 't2')[]): Promise<Harness> {
  const h = createHarness({ startingSet: givenSet() });
  await drain();
  for (const track of tracks) h.session.use(`slot/${track}/0/launch-now`);
  await drain();
  return h;
}

async function fresh(options: Parameters<typeof createHarness>[0] = {}): Promise<Harness> {
  const h = createHarness(options);
  await drain();
  return h;
}

const kinds = (commands: readonly EngineCommand[]) => commands.map((command) => command.kind);

const arranges = (h: Harness, from = 0) =>
  h.commands(from).flatMap((c) => (c.kind === 'arrange' ? [c] : []));

const waiting = (h: Harness) =>
  h.session.getSnapshot().engine.decks.flatMap((d) => d.waiting.map((c) => c.id));

const ready = (h: Harness) =>
  h
    .commands()
    .flatMap((c) => (c.kind === 'ready-tunes' ? [c.tunes] : []))
    .at(-1) ?? [];

describe('starting', () => {
  it('waits for every switched-on device, then gives each available one a deck', async () => {
    const devices = [device('a'), device('b'), device('c', { on: false })];
    const h = createHarness({ devices, states: { a: 'available' } });
    h.session.use('app/add-deck');
    h.session.act('track.add');
    await drain();
    expect(h.session.getSnapshot().ready).toBe(false);
    expect(h.arranged().decks).toEqual([]);
    expect(h.commands()).toEqual([]);

    h.setApp({ states: { a: 'available', b: 'missing' } });
    const { selection } = h.session.getSnapshot();
    expect(h.session.getSnapshot().ready).toBe(true);
    expect(h.arranged().decks.map((d) => d.device?.id)).toEqual(['a']);
    expect(selection.cursor).toEqual({ at: 'slot', ...h.slot(0, 0) });
    await drain();
    expect(kinds(h.commands())).toEqual(['mix', 'tempo', 'arrange', 'ready-tunes']);

    h.setApp({ states: { a: 'available', b: 'available' } });
    expect(h.arranged().decks).toHaveLength(1);
  });

  it('starts with what it knows when playback says nothing for 10 s', () => {
    const h = createHarness({ states: {} });
    h.clock.advance(9999);
    expect(h.session.getSnapshot().ready).toBe(false);
    h.clock.advance(1);
    expect(h.session.getSnapshot().ready).toBe(true);
    expect(h.arranged().decks.map((d) => d.device)).toEqual([null]);
  });

  it('starts at once, with one deck and no device, when none is switched on', () => {
    const h = createHarness({ devices: [device('a', { on: false })] });
    expect(h.session.getSnapshot().ready).toBe(true);
    expect(h.arranged().decks.map((d) => d.device)).toEqual([null]);
  });

  it('starts a given set at once and tells playback all of it', async () => {
    const startingSet = givenSet();
    const h = await fresh({ startingSet, loaded: false });
    expect(h.session.getSnapshot().ready).toBe(true);
    expect(h.commands()).toMatchObject([
      { kind: 'mix', auto: true, hold: 'beat' },
      { kind: 'tempo', bpm: 133 },
      { kind: 'arrange', decks: [{ id: 'd1', device: 'a', sync: true }, { id: 'd2' }] },
      { kind: 'give-tune', sidHash: 'h1' },
      { kind: 'give-tune', sidHash: 'h2' },
      { kind: 'ready-tunes' },
    ]);
    expect(h.session.getSnapshot().set).toBe(startingSet);
  });
});

describe('placing', () => {
  it('shows a dropped tune at once and fetches its bytes once for each file', async () => {
    const h = await fresh();
    const tune = tuneSelection('h1', { startSubtune: 2 });
    expect(h.session.drop({ of: 'tune', tune, onto: h.slot(0, 0) })).toBe(true);
    const color = allTracks(h.arranged())[0].color;
    expect(h.clip(0, 0)).toMatchObject({ name: 'File h1', color, tune: { subtune: 2 } });
    expect(h.session.getSnapshot().set.tunes).toEqual({});
    expect(h.session.getSnapshot().selection.slots).toEqual([h.slot(0, 0)]);

    const picked = tuneSelection('h1', { subtune: 3 });
    h.session.drop({ of: 'tune', tune: picked, onto: h.slot(1, 0) });
    expect(h.clip(1, 0)).toMatchObject({ name: 'File h1 · 3', tune: { subtune: 3 } });
    expect(h.fetches).toEqual(['h1']);

    await drain();
    expect(h.session.getSnapshot().set.tunes['h1']).toMatchObject({
      title: 'File h1',
      fileName: 'h1.sid',
      bytes: new Uint8Array([1]),
    });
    expect(ready(h)).toEqual([
      { sidHash: 'h1', subtune: 2 },
      { sidHash: 'h1', subtune: 3 },
    ]);
  });

  it('has the tune placed last ready first', async () => {
    const h = await fresh();
    h.session.drop({ of: 'tune', tune: tuneSelection('h1'), onto: h.slot(0, 0) });
    h.session.drop({ of: 'tune', tune: tuneSelection('h2'), onto: h.slot(1, 0) });
    await drain();
    expect(ready(h).map((t) => t.sidHash)).toEqual(['h2', 'h1']);
    h.session.drop({ of: 'tune', tune: tuneSelection('h1'), onto: h.slot(0, 1) });
    await drain();
    expect(ready(h).map((t) => t.sidHash)).toEqual(['h1', 'h2']);
  });

  it('places below what the deck has loaded, and the next one below that', async () => {
    const h = await fresh();
    const track = h.slot(0, 0).track;
    h.session.goTo({ at: 'slot', track, row: 2 });
    h.session.place(tuneSelection('h1'));
    h.session.use(`slot/${track}/2/launch-now`);
    await drain();

    h.session.goTo({ at: 'track', track });
    const { selection } = h.session.getSnapshot();
    h.session.place(tuneSelection('h2'));
    h.session.place(tuneSelection('h3'));
    expect(h.clip(0, 3)?.name).toBe('File h2');
    expect(h.clip(0, 4)?.name).toBe('File h3');
    expect(h.session.getSnapshot().selection).toBe(selection);

    h.session.goTo({ at: 'deck', deck: h.arranged().decks[1].id });
    h.session.place(tuneSelection('h4'));
    expect(h.clip(1, 0)?.name).toBe('File h4');

    h.session.goTo({ at: 'row', row: 0 });
    expect(h.session.place(tuneSelection('h5'))).toBe(false);
  });

  it('refuses what cannot be placed', async () => {
    const devices = [device('a'), device('b', { chips: ['6581', '6581'] })];
    const h = await fresh({ devices });
    const drop = (column: number, over: Parameters<typeof tuneSelection>[1]) => {
      const drag = {
        of: 'tune',
        tune: tuneSelection('h1', over),
        onto: h.slot(column, 0),
      } as const;
      return { planned: h.session.planDrop(drag) !== null, dropped: h.session.drop(drag) };
    };
    const refused = { planned: false, dropped: false };

    expect(drop(0, { readable: false })).toEqual(refused);
    expect(drop(0, { sids: 2 })).toEqual(refused);
    expect(drop(1, { fm: true })).toEqual(refused);
    expect(h.fetches).toEqual([]);
    expect(h.session.getSnapshot().canUndo).toBe(false);

    expect(drop(1, { sids: 2 }).dropped).toBe(true);
    h.session.chooseDevice(h.arranged().decks[0].id, null);
    expect(drop(0, { sids: 2 }).dropped).toBe(true);

    h.session.use(`track/${h.slot(0, 0).track}/fold`);
    expect(drop(0, {})).toEqual(refused);
    h.session.goTo({ at: 'track', track: h.slot(0, 0).track });
    expect(h.session.place(tuneSelection('h1'))).toBe(false);
  });

  it('says why a file could not be had, and fetches again when the clip is launched', async () => {
    const answers = [
      () => Promise.resolve(null),
      () => Promise.reject(new Error('disk')),
      () => Promise.resolve(new Uint8Array([7])),
    ];
    const h = await fresh({ fetch: () => (answers.shift() ?? answers[0])() });
    h.session.drop({ of: 'tune', tune: tuneSelection('h1'), onto: h.slot(0, 0) });
    await drain();
    expect(h.session.getSnapshot().lost).toEqual({ h1: TUNE_NOT_FOUND });

    const press = () => h.session.use(`slot/${h.slot(0, 0).track}/0/launch-now`);
    press();
    expect(h.session.getSnapshot().lost).toEqual({});
    await drain();
    expect(h.session.getSnapshot().lost).toEqual({ h1: 'The file could not be read.' });

    press();
    await drain();
    expect(h.session.getSnapshot().lost).toEqual({});
    expect(h.session.getSnapshot().set.tunes['h1'].bytes).toEqual(new Uint8Array([7]));
    expect(h.fetches).toEqual(['h1', 'h1', 'h1']);
  });

  it('keeps bytes that arrive after an undo for the redo', async () => {
    let arrive: (bytes: Uint8Array) => void = () => undefined;
    const h = await fresh({ fetch: () => new Promise((resolve) => (arrive = resolve)) });
    h.session.drop({ of: 'tune', tune: tuneSelection('h1'), onto: h.slot(0, 0) });
    h.session.act('edit.undo');
    arrive(new Uint8Array([1]));
    await drain();
    expect(h.session.getSnapshot().set.tunes).toEqual({});
    expect(ready(h)).toEqual([]);

    h.session.act('edit.redo');
    await drain();
    expect(Object.keys(h.session.getSnapshot().set.tunes)).toEqual(['h1']);
    expect(ready(h)).toEqual([{ sidHash: 'h1', subtune: 1 }]);
    expect(h.fetches).toEqual(['h1']);
  });
});

describe('launching', () => {
  it('waits for the line, cancels on a second launch and goes at once when instant', async () => {
    const h = await live('t1');
    h.session.use('slot/t2/0/play');
    await drain();
    expect(h.commands().at(-1)).toMatchObject({
      kind: 'launch',
      wait: 4,
      starts: [{ deck: 'd2', clip: { id: 'two', ratio: null } }],
    });
    expect(h.commands().at(-1)).not.toHaveProperty('starts.0.clip.name');
    expect(waiting(h)).toEqual(['two']);

    h.session.use('slot/t2/0/play');
    await drain();
    expect(waiting(h)).toEqual([]);

    h.session.use('slot/t2/0/play');
    await drain();
    h.session.use('slot/t2/0/launch-now');
    await drain();
    expect(h.commands().at(-1)).toMatchObject({ kind: 'launch', wait: 0 });
    expect(h.playback.playing().map((p) => p.clip)).toEqual(['one', 'two']);

    h.session.use('app/launch-wait', 0);
    h.session.use('slot/t2/0/launch-now');
    await drain();
    expect(h.session.getSnapshot().set.played.launchWait).toBe(0);
    expect(h.commands().at(-1)).toMatchObject({ kind: 'launch', wait: 0 });
  });

  it('launches a whole row when part of it waits, and cancels it when all of it does', async () => {
    const set = givenSet();
    const arranged = landClips(set.arranged, [
      { clip: clip('three', 'h1'), at: { track: 't1', row: 1 } },
    ]);
    const h = await fresh({ startingSet: { ...set, arranged } });
    h.session.use('slot/t1/1/launch-now');
    await drain();
    h.session.use('slot/t1/0/play');
    await drain();
    expect(waiting(h)).toEqual(['one']);

    h.session.use('row/0/launch');
    await drain();
    expect(waiting(h)).toEqual(['one', 'two']);
    h.session.use('row/0/launch');
    await drain();
    expect(waiting(h)).toEqual([]);

    h.session.use('row/0/launch');
    await drain();
    h.playback.reachLine();
    await drain();
    expect(h.playback.playing().map((p) => p.clip)).toEqual(['one', 'two']);
  });

  it('launches what is selected, or does what the selected control does', async () => {
    const h = await live();
    h.session.select(h.slot(0, 0));
    h.session.select(h.slot(1, 0), 'range');
    h.session.act('launch.selected');
    await drain();
    expect(h.playback.playing().map((p) => p.clip)).toEqual(['one', 'two']);

    h.session.goTo({ at: 'deck-control', deck: 'd1', control: 'device' });
    h.session.act('launch.selected');
    expect(h.asks).toEqual([{ ask: 'devices', deck: 'd1' }]);
    h.session.goTo({ at: 'deck-control', deck: 'd1', control: 'mute' });
    h.session.act('launch.selected');
    expect(h.session.getSnapshot().set.played.decks['d1']).toEqual({ sync: true, muted: true });

    h.session.act('transport.toggle');
    await drain();
    h.session.goTo({ at: 'row', row: 0 });
    h.session.act('launch.selected-now');
    await drain();
    expect(h.playback.playing()).toHaveLength(2);

    h.session.goTo({ at: 'add-deck' });
    h.session.act('launch.selected');
    expect(h.arranged().decks).toHaveLength(3);
    expect(h.session.getSnapshot().selection.cursor).toEqual({
      at: 'track',
      track: h.slot(2, 0).track,
    });
  });

  it('keeps the ratio a half press makes, and takes it back with undo', async () => {
    const h = await live('t1');
    const from = h.playback.received.length;
    h.session.use('deck/d1/half');
    expect(h.clip(0, 0)?.ratio).toBe('half');
    await drain();
    h.session.use('deck/d1/half');
    h.session.act('edit.undo');
    await drain();
    expect(h.clip(0, 0)?.ratio).toBeNull();
    expect(h.commands(from).filter((c) => c.kind === 'ratio')).toEqual([
      { kind: 'ratio', clip: 'one', ratio: 'half' },
      { kind: 'ratio', clip: 'one', ratio: null },
    ]);
  });

  describe('with playback’s reports held back', () => {
    /** `one` plays at normal, and nothing playback says after that arrives. */
    async function unheard(): Promise<Harness> {
      let held = false;
      const h = createHarness({
        startingSet: givenSet(),
        farEnd: (link) => ({
          ...link,
          send: (message) => {
            if (!held) link.send(message);
          },
        }),
      });
      await drain();
      h.session.use('slot/t1/0/launch-now');
      await drain();
      held = true;
      return h;
    }

    it('steps a second press from the ratio the first asked for', async () => {
      const h = await unheard();
      h.session.use('deck/d1/half');
      await drain();
      h.session.use('deck/d1/double');
      expect(h.clip(0, 0)?.ratio).toBe('normal');
      h.session.use('deck/d1/double');
      expect(h.clip(0, 0)?.ratio).toBe('double');
    });

    it('steps from what plays once the first press is undone', async () => {
      const h = await unheard();
      h.session.use('deck/d1/half');
      h.session.act('edit.undo');
      h.session.use('deck/d1/double');
      expect(h.clip(0, 0)?.ratio).toBe('double');
    });

    it('steps from what plays when the ratio asked for is never heard', async () => {
      const h = await unheard();
      h.session.use('deck/d1/half');
      h.clock.advance(500);
      h.session.use('deck/d1/double');
      expect(h.clip(0, 0)?.ratio).toBe('double');
    });
  });
});

describe('the played part', () => {
  it('is written without an undo step, and undo leaves it alone', async () => {
    const h = await live();
    h.session.renameTrack('t1', 'Opener');
    h.session.use('deck/d1/mute');
    h.session.use('deck/d2/sync', 0);
    h.session.use('mixer/auto');
    h.session.act('wait.beat');
    h.session.use('mixer/bpm', 500);
    await drain();
    const { played } = h.session.getSnapshot().set;
    expect(played).toEqual({
      bpm: 240,
      auto: false,
      launchWait: 1,
      decks: { d1: { sync: true, muted: true }, d2: { sync: false, muted: false } },
    });
    expect(h.commands()).toContainEqual({ kind: 'mix', auto: false, hold: 'beat' });
    expect(arranges(h).at(-1)?.decks).toMatchObject([{ muted: true }, { sync: false }]);

    h.session.act('edit.undo');
    expect(allTracks(h.arranged())[0].name).toBe('Track 1');
    expect(h.session.getSnapshot().set.played).toBe(played);
    expect(h.session.getSnapshot().canUndo).toBe(false);
  });

  it('names its launch wait when a paused clip is played on, from the slot and from the deck', async () => {
    const h = await live('t1');
    h.session.use('app/launch-wait', 4);
    for (const play of ['slot/t1/0/play', 'deck/d1/play'] as const) {
      h.session.use(play);
      await drain();
      const from = h.playback.received.length;
      h.session.use(play);
      await drain();
      expect(h.commands(from)).toEqual([{ kind: 'resume', deck: 'd1', wait: 16 }]);
    }
  });

  it('launches the clip a stopped deck holds, until that clip leaves the deck', async () => {
    const h = await live('t1', 't2');
    h.session.use('app/launch-wait', 4);
    h.session.use('deck/d1/stop');
    await drain();
    const deck = () => h.session.getSnapshot().engine.decks[0];
    expect(deck()).toMatchObject({ clips: [], held: 'one' });

    const from = h.playback.received.length;
    h.session.use('deck/d1/play');
    await drain();
    expect(h.commands(from)).toMatchObject([
      { kind: 'launch', wait: 16, starts: [{ deck: 'd1', clip: { id: 'one' } }] },
    ]);

    h.session.use('deck/d1/stop');
    h.session.select({ track: 't1', row: 0 });
    h.session.act('edit.delete');
    await drain();
    expect(deck().held).toBeNull();
    const after = h.playback.received.length;
    h.session.use('deck/d1/play');
    await drain();
    expect(h.commands(after)).toEqual([]);
  });

  it('takes the BPM playback reports', async () => {
    const h = await live();
    h.playback.say({ bpm: 90 });
    await drain();
    expect(h.session.getSnapshot().set.played.bpm).toBe(90);
    expect(h.session.getSnapshot().canUndo).toBe(false);
  });

  it('tells playback a changed hold', async () => {
    const h = await live();
    h.setApp({ settings: { playback: { sync: 'tempo' } } });
    await drain();
    expect(h.commands().at(-1)).toEqual({ kind: 'mix', auto: true, hold: 'tempo' });
  });

  it('only ever takes the lead with a master', async () => {
    const h = await live('t1');
    const from = h.playback.received.length;
    h.session.use('deck/d1/master', 0);
    h.session.use('deck/d1/master');
    await drain();
    h.session.use('deck/d1/master');
    h.session.use('mixer/auto', 0);
    h.session.use('mixer/master', 0);
    h.session.use('mixer/master');
    await drain();
    expect(h.commands(from).filter((c) => c.kind === 'lead')).toEqual([
      { kind: 'lead', deck: 'd1' },
      { kind: 'lead', deck: null },
    ]);
  });
});

describe('the sound of an edit', () => {
  it('carries a dragged clip over and back, never stopping it', async () => {
    const h = await live('t1');
    const drag = { of: 'clips', from: h.slot(0, 0), onto: h.slot(1, 1), copy: false } as const;
    expect(h.session.drop(drag)).toBe(true);
    await drain();
    expect(h.playback.playing()).toEqual([{ deck: 'd2', clip: 'one' }]);
    h.session.act('edit.undo');
    await drain();
    expect(h.playback.playing()).toEqual([{ deck: 'd1', clip: 'one' }]);

    // Again, with the undo made before playback has answered the drag.
    const from = h.playback.received.length;
    h.session.drop(drag);
    h.session.act('edit.undo');
    await drain();
    expect(h.playback.playing()).toEqual([{ deck: 'd1', clip: 'one' }]);
    expect(arranges(h, from)).toMatchObject([
      { moves: [{ clip: 'one', to: 'd2' }], gone: [] },
      { moves: [{ clip: 'one', to: 'd1' }], gone: [] },
    ]);
  });

  it('stops a replaced clip, and undo brings it back silent', async () => {
    const h = await live('t1');
    const drag = { of: 'tune', tune: tuneSelection('h3'), onto: h.slot(0, 0) } as const;
    expect(h.session.planDrop(drag)?.stops).toEqual(['one']);
    h.session.drop(drag);
    await drain();
    expect(h.playback.playing()).toEqual([]);
    h.session.act('edit.undo');
    await drain();
    expect(h.clip(0, 0)?.id).toBe('one');
    expect(h.playback.playing()).toEqual([]);
  });

  it('leaves nothing playing after a cut, an undo and a redo that no launch started', async () => {
    const h = await live('t1', 't2');
    const from = h.playback.received.length;
    h.session.select(h.slot(0, 0));
    for (const action of ['edit.cut', 'edit.undo', 'edit.redo'] as const) {
      h.session.act(action);
      await drain();
      expect(h.playback.playing()).toEqual([{ deck: 'd2', clip: 'two' }]);
    }
    h.session.goTo({ at: 'slot', ...h.slot(1, 1) });
    h.session.act('edit.paste');
    await drain();
    expect(h.clip(1, 1)).toMatchObject({ name: 'one' });
    expect(h.clip(1, 1)?.id).not.toBe('one');
    expect(h.playback.playing()).toEqual([{ deck: 'd2', clip: 'two' }]);
    expect(kinds(h.commands(from))).not.toContain('launch');
  });

  it('carries the first of two playing clips dragged into one deck, as planned', async () => {
    const devices = [device('a'), device('b'), device('c')];
    const ids = ['d1', 't1', 'd2', 't2', 'd3', 't3'];
    const set = newSet(devices, () => ids.shift() ?? 'spare');
    const arranged = landClips(
      addTrack(set.arranged, 'd3', () => 't4'),
      [
        { clip: clip('one', 'h1'), at: { track: 't1', row: 0 } },
        { clip: clip('two', 'h2'), at: { track: 't2', row: 0 } },
      ],
    );
    const h = await fresh({ devices, startingSet: { ...set, arranged } });
    h.session.use('slot/t1/0/launch-now');
    h.session.use('slot/t2/0/launch-now');
    await drain();
    h.session.select(h.slot(0, 0));
    h.session.select(h.slot(1, 0), 'range');

    const drag = { of: 'clips', from: h.slot(0, 0), onto: h.slot(2, 0), copy: false } as const;
    const fills = [h.slot(2, 0), h.slot(3, 0)];
    expect(h.session.planDrop(drag)).toEqual({ fills, stops: ['two'] });
    h.session.drop(drag);
    await drain();
    expect(h.playback.playing()).toEqual([{ deck: 'd3', clip: 'one' }]);
    expect(h.session.getSnapshot().selection.slots).toEqual(fills);
  });

  it('copies without touching what plays, and does nothing onto the same slot', async () => {
    const h = await live('t1');
    const from = h.slot(0, 0);
    expect(h.session.drop({ of: 'clips', from, onto: from, copy: true })).toBe(false);
    expect(h.session.drop({ of: 'clips', from, onto: from, copy: false })).toBe(false);
    expect(h.session.drop({ of: 'clips', from, onto: h.slot(1, 1), copy: true })).toBe(true);
    await drain();
    expect(h.playback.playing()).toEqual([{ deck: 'd1', clip: 'one' }]);
    expect(h.clip(1, 1)).toMatchObject({ name: 'one' });
  });
});

describe('a held gesture', () => {
  it('is cancelled by undo, redo and leave, and holds off every other edit', async () => {
    const h = await live();
    h.session.renameTrack('t1', 'Opener');
    let cancelled = 0;
    const release = h.session.holdGesture(() => (cancelled += 1));
    const { arranged, selection } = { ...h.session.getSnapshot().set, ...h.session.getSnapshot() };

    h.session.act('edit.undo');
    h.session.act('edit.redo');
    h.session.act('grid.leave');
    expect(cancelled).toBe(3);
    h.session.act('edit.delete');
    h.session.act('grid.move-right');
    h.session.act('track.rename');
    expect(h.arranged()).toBe(arranged);
    expect(h.session.getSnapshot().selection).toBe(selection);
    expect(h.asks).toEqual([]);

    release();
    h.session.act('edit.undo');
    expect(cancelled).toBe(3);
    expect(allTracks(h.arranged())[0].name).toBe('Track 1');
  });
});

describe('playback restarting', () => {
  it('is told the loaded set again and starts nothing', async () => {
    const h = await live('t1');
    const { set } = h.session.getSnapshot();
    h.relink();
    await drain();
    expect(kinds(h.commands())).toEqual([
      'arrange',
      'mix',
      'tempo',
      'give-tune',
      'give-tune',
      'ready-tunes',
    ]);
    expect(h.playback.playing()).toEqual([]);
    const { engine } = h.session.getSnapshot();
    expect(engine.decks.map((d) => [d.id, d.clips.length])).toEqual([
      ['d1', 0],
      ['d2', 0],
    ]);
    // The fresh playback reports its own BPM before it hears the set's, so only the values hold.
    expect(h.session.getSnapshot().set).toEqual(set);
  });
});

describe('keys and menu items', () => {
  it('stops everything, or plays from where it stopped', async () => {
    const h = await live('t1');
    h.session.act('transport.toggle');
    await drain();
    expect(h.playback.playing()).toEqual([]);
    h.session.act('transport.toggle-on');
    await drain();
    expect(h.commands().at(-1)).toEqual({ kind: 'play', from: 'where-it-stopped' });
    expect(h.playback.playing()).toEqual([{ deck: 'd1', clip: 'one' }]);
  });

  it('moves the selected track over a deck edge, and the selected deck', async () => {
    const h = await live();
    const tracks = () => h.arranged().decks.map((d) => d.tracks.map((t) => t.id));
    h.session.goTo({ at: 'track', track: 't1' });
    h.session.act('grid.move-right');
    expect(tracks()).toEqual([[], ['t1', 't2']]);
    h.session.act('grid.move-left');
    expect(tracks()).toEqual([['t1'], ['t2']]);

    h.session.goTo({ at: 'deck', deck: 'd1' });
    h.session.act('grid.move-right');
    expect(h.arranged().decks.map((d) => d.id)).toEqual(['d2', 'd1']);
    h.session.act('deck.mute.1');
    expect(h.session.getSnapshot().set.played.decks).toEqual({ d1: { sync: true, muted: true } });
  });

  it('asks the page for what only it can do, and edits what is selected', async () => {
    const h = await live();
    h.session.use('track/t1/fold');
    h.session.goTo({ at: 'track', track: 't1' });
    h.session.act('track.rename');
    h.session.act('grid.menu');
    expect(allTracks(h.arranged())[0].folded).toBe(false);
    expect(h.asks).toEqual([{ ask: 'rename', track: 't1' }, { ask: 'menu' }]);

    const selected = () => h.session.getSnapshot().selection.cursor;
    h.session.act('track.add');
    expect(h.arranged().decks[0].tracks).toHaveLength(2);
    expect(selected()).toEqual({ at: 'track', track: h.slot(1, 0).track });

    h.session.goTo({ at: 'track', track: 't1' });
    h.session.act('edit.duplicate');
    expect(allTracks(h.arranged())[1].name).toBe('Track 1');
    expect(selected()).toEqual({ at: 'track', track: h.slot(1, 0).track });

    h.session.goTo({ at: 'slot', track: 't1', row: 0 });
    h.session.act('edit.duplicate');
    expect(h.clip(0, 1)).toMatchObject({ name: 'one' });
    expect(selected()).toEqual({ at: 'slot', ...h.slot(0, 1) });
  });
});

describe('the session as a source', () => {
  it('tells every listener, passes progress on, and stops when disposed', async () => {
    const h = await live();
    let told = 0;
    let progressed = 0;
    h.session.subscribe(() => {
      throw new Error('broken');
    });
    h.session.subscribe(() => (told += 1));
    h.session.onProgress(() => (progressed += 1));
    const before = h.session.getSnapshot();
    h.playback.progress({ clips: [] });
    await drain();
    expect([progressed, told]).toEqual([1, 0]);
    expect(h.session.getSnapshot()).toBe(before);

    h.session.act('grid.down');
    expect(told).toBe(1);
    expect(h.problems).toHaveLength(1);

    h.session.dispose();
    h.playback.say({ bpm: 90 });
    h.playback.progress({ clips: [] });
    await drain();
    expect([progressed, told]).toEqual([1, 1]);
  });
});

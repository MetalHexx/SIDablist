import { DEVICE_BUSY, TUNE_NOT_FOUND, playability, tuneId, type ClipMove } from '@live-sid/core';
import { NTSC_PHI2_HZ, PAL_PHI2_HZ, parseSidFile } from '@sidablist/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FOERKLAEDD_GUD_7SID, sidBytes } from '../__fixtures__/sids.js';
import { beatTune, type BeatTune } from '../testing/beat-tune.js';
import { aDevice } from '../testing/doubles.js';
import { aDeck, clipOf, createEngineRig, type EngineRig } from '../testing/engine-rig.js';

const a = beatTune({ mark: 11, beatFrames: 24, firstBeat: 6, beats: 8 });
const b = beatTune({ mark: 22, beatFrames: 25, firstBeat: 3, beats: 8 });
const c = beatTune({ mark: 33, beatFrames: 26, firstBeat: 9, beats: 8 });
const clipA = clipOf('a', a);
const clipB = clipOf('b', b);
const clipC = clipOf('c', c);

/** The longest frame these specs hear: a beat of 24 frames at 120 BPM. */
const FRAME_MS = 20.84;
/** What a take-over may keep between its gate-off and the new tune, past a frame. */
const LET_GO_MS = 10;

const THREE = [aDeck(1), aDeck(2), aDeck(3)];

let rig: EngineRig;

afterEach(async () => {
  expect(rig.errors).toEqual([]);
  expect(rig.refusals()).toEqual([]);
  await rig.dispose();
});

async function aRig(options?: Parameters<typeof createEngineRig>[0]): Promise<EngineRig> {
  rig = await createEngineRig(options);
  await rig.ready(a, b, c);
  rig.send({ kind: 'mix', auto: true, hold: 'beat' });
  rig.arrange(THREE);
  return rig;
}

/** `a` playing on deck 1 and `b` on deck 2, together. */
async function twoPlaying(): Promise<void> {
  rig.launch(0, [1, clipA], [2, clipB]);
  await rig.run(1000);
  expect([rig.playing(1), rig.playing(2)]).toEqual([['a'], ['b']]);
}

const waiting = (deck: number) => rig.deck(deck).waiting.map(({ id, until }) => [id, until]);
const marks = () => [rig.mark(1), rig.mark(2), rig.mark(3)];
const progressOf = (clip: string) =>
  rig.engine.progressAt(rig.time.ms).clips.find((entry) => entry.clip === clip);
const move = (clip: string, deck: number): ClipMove => ({ clip, to: `deck-${deck}` });

/** The longest wait between two frames due from `fromMs` to now. */
function longestGap(deck: number, fromMs: number): number {
  const due = rig
    .chip(deck)
    .frames()
    .filter((atMs) => atMs >= fromMs && atMs <= rig.time.ms);
  expect(due.length).toBeGreaterThan(1);
  return Math.max(...due.slice(1).map((atMs, index) => atMs - due[index]));
}

describe('launching', () => {
  beforeEach(async () => {
    await aRig();
  });

  it('starts several together, their first beats on one line', async () => {
    rig.launch(0, [1, clipA], [2, clipB], [3, clipC]);
    await rig.run(1000);

    expect(marks()).toEqual([11, 22, 33]);
    const firstBeats = [1, 2, 3].map((deck) => rig.chip(deck).onsets()[0].atMs);
    expect(Math.max(...firstBeats) - Math.min(...firstBeats)).toBeLessThan(1);
    expect(rig.starts.map((start) => start.device)).toEqual(['dev-1', 'dev-2', 'dev-3']);
    expect(rig.starts[0].landsAtMs).toBeCloseTo(firstBeats[0], 0);
    expect(rig.starts[0].frameMs).toBeCloseTo(19.95, 2);
    expect(rig.engine.state.bpm).toBe(rig.deck(1).bpm);
  });

  it('starts several on the next line of the beat, with what plays', async () => {
    await twoPlaying();
    rig.launch(4, [3, clipC], [2, clipA]);
    await rig.run(30);
    expect([waiting(2), waiting(3)]).toEqual([[['a', 'line']], [['c', 'line']]]);
    await rig.run(2500);

    const [line] = rig.starts.slice(-2).map((start) => start.lineAtMs);
    expect(line).not.toBeNull();
    for (const deck of [2, 3]) {
      const landed = rig
        .chip(deck)
        .onsets()
        .find((onset) => onset.mark === (deck === 2 ? 11 : 33));
      expect(Math.abs((landed?.atMs ?? 0) - (line ?? 0))).toBeLessThan(FRAME_MS);
    }
  });

  it('takes over with no gap, no stop, no start and nothing of the old tune after', async () => {
    rig.launch(0, [1, clipA]);
    await rig.run(1000);
    const from = rig.time.ms;
    const transport = rig.chip(1).transport();

    rig.launch(4, [1, clipB]);
    await rig.run(30);
    expect(rig.playing(1)).toEqual(['a']);
    await rig.run(3000);

    const line = rig.starts.at(-1)?.lineAtMs ?? 0;
    expect(rig.playing(1)).toEqual(['b']);
    expect(longestGap(1, from)).toBeLessThan(FRAME_MS + LET_GO_MS);
    expect(rig.chip(1).transport()).toEqual(transport);
    const after = rig
      .chip(1)
      .onsets()
      .filter((onset) => onset.atMs > line - 1);
    expect(new Set(after.map((onset) => onset.mark))).toEqual(new Set([22]));
  });

  it('starts the clip a deck plays already again from the top', async () => {
    rig.launch(0, [1, clipA]);
    await rig.run(2000);
    const before = progressOf('a')?.position ?? 0;

    rig.launch(1, [1, clipA]);
    await rig.run(700);

    expect(rig.playing(1)).toEqual(['a']);
    expect(progressOf('a')?.position).toBeLessThan(before);
    expect(rig.mark(1)).toBe(11);
  });

  it('lets a waiting clip go on cancel, and leaves what plays', async () => {
    await twoPlaying();
    rig.launch(8, [1, clipC]);
    await rig.run(30);
    expect(waiting(1)).toEqual([['c', 'line']]);

    rig.send({ kind: 'cancel', deck: 'deck-1' });
    await rig.run(5000);

    expect([rig.playing(1), waiting(1), rig.mark(1)]).toEqual([['a'], [], 11]);
  });

  it('reports a tune its device cannot play and starts the rest', async () => {
    const bytes = sidBytes(FOERKLAEDD_GUD_7SID);
    const many: BeatTune = {
      ...a,
      key: { sidHash: 'seven-sids', subtune: 1 },
      bytes,
      record: { ...a.record, sidHash: 'seven-sids' },
    };
    await rig.ready(many);
    const reason = playability(
      { sids: parseSidFile(bytes).chips.length, fm: parseSidFile(bytes).fm },
      aDevice(),
    );

    rig.launch(0, [1, clipOf('many', many)], [2, clipB]);
    await rig.run(500);

    expect(reason).not.toBeNull();
    expect(rig.deck(1).failure).toEqual({ clip: 'many', reason });
    expect([rig.playing(1), rig.playing(2)]).toEqual([[], ['b']]);

    rig.launch(0, [1, clipA]);
    expect(rig.deck(1).failure).toBeNull();
  });

  it('reports a clip whose tune cannot be fetched and starts the rest', async () => {
    const gone = beatTune({ mark: 44, beatFrames: 24, firstBeat: 0, beats: 4 });
    rig.launch(0, [1, clipOf('gone', gone)], [2, clipB]);
    await rig.run(500);

    expect(rig.deck(1).failure).toEqual({ clip: 'gone', reason: TUNE_NOT_FOUND });
    expect([rig.playing(1), waiting(1), rig.playing(2)]).toEqual([[], [], ['b']]);
    expect(rig.engine.takeTunes(true)).toContainEqual({
      tune: gone.key,
      status: 'failed',
      reason: TUNE_NOT_FOUND,
    });
  });

  it('leaves out a deck with no device ready', async () => {
    await rig.unplug(1);
    rig.launch(0, [1, clipA], [2, clipB]);
    await rig.run(500);

    expect(rig.deck(1).output).toBe('missing');
    expect([rig.playing(1), waiting(1), rig.playing(2)]).toEqual([[], [], ['b']]);
  });
});

describe('a tune still being scanned', () => {
  const scanned = beatTune({ mark: 55, beatFrames: 24, firstBeat: 0, beats: 8 });

  beforeEach(async () => {
    await aRig({ holdScans: true });
    await rig.store.putBytes(scanned.key.sidHash, scanned.bytes);
  });

  async function release(): Promise<void> {
    rig.work.release(scanned.key);
    await vi.waitFor(
      () =>
        expect(rig.engine.takeTunes(true)).toContainEqual(
          expect.objectContaining({ tune: scanned.key, status: 'ready' }),
        ),
      { timeout: 10_000 },
    );
  }

  it('lets the rest start and follows alone', async () => {
    rig.launch(0, [1, clipA], [2, clipOf('s', scanned)]);
    await rig.run(1000);
    expect([rig.playing(1), rig.playing(2), waiting(2)]).toEqual([['a'], [], [['s', 'ready']]]);

    await release();
    await rig.run(1500);

    expect([rig.playing(2), waiting(2), rig.mark(2)]).toEqual([['s'], [], 55]);
  });

  it('keeps nothing else waiting for a tune already being scanned', async () => {
    rig.launch(0, [2, clipOf('s', scanned)]);
    await rig.run(100);

    rig.launch(0, [1, clipA], [3, clipOf('t', scanned)]);
    await rig.run(500);
    expect([rig.playing(1), waiting(2), waiting(3)]).toEqual([
      ['a'],
      [['s', 'ready']],
      [['t', 'ready']],
    ]);

    await release();
    await rig.run(1500);

    expect([rig.playing(2), rig.playing(3)]).toEqual([['s'], ['t']]);
  });

  it('starts nothing once the deck was stopped', async () => {
    rig.launch(0, [1, clipOf('s', scanned)]);
    await rig.run(100);

    rig.send({ kind: 'stop', deck: 'deck-1' });
    expect(waiting(1)).toEqual([]);
    await release();
    await rig.run(1000);

    expect([rig.playing(1), rig.mark(1), rig.deck(1).failure]).toEqual([[], null, null]);
  });

  it('starts nothing once the clip has gone', async () => {
    rig.launch(0, [1, clipOf('s', scanned)]);
    await rig.run(100);

    rig.arrange(THREE, [], ['s']);
    await release();
    await rig.run(1000);

    expect([rig.playing(1), waiting(1), rig.mark(1)]).toEqual([[], [], null]);
  });
});

describe('pause, restart and stop', () => {
  beforeEach(async () => {
    await aRig();
    await twoPlaying();
  });

  it('pauses where it was heard and plays on from there', async () => {
    const before = progressOf('a')?.position ?? 0;
    rig.send({ kind: 'pause', deck: 'deck-1' });
    await rig.run(1000);

    expect(rig.deck(1).clips.map((clip) => clip.status)).toEqual(['paused']);
    expect(rig.mark(1)).toBeNull();
    const held = progressOf('a');
    expect(held).toMatchObject({ framesPerMs: 0 });
    expect(Math.abs((held?.position ?? 0) - before)).toBeLessThan(3);

    rig.send({ kind: 'resume', deck: 'deck-1', wait: 1 });
    await rig.run(1000);

    expect(rig.playing(1)).toEqual(['a']);
    expect(rig.mark(1)).toBe(11);
    expect(progressOf('a')?.position).toBeGreaterThan(held?.position ?? 0);
  });

  it('sends a playing clip back to its start on the next beat', async () => {
    await rig.run(1000);
    const before = progressOf('a')?.position ?? 0;

    rig.send({ kind: 'restart', deck: 'deck-1' });
    await rig.run(30);
    expect(waiting(1)).toEqual([['a', 'line']]);
    expect(rig.playing(1)).toEqual(['a']);
    await rig.run(600);

    expect(progressOf('a')?.position).toBeLessThan(before);
    expect(waiting(1)).toEqual([]);
  });

  it('sends a paused clip back to its start and leaves it paused', async () => {
    rig.send({ kind: 'pause', deck: 'deck-1' });
    await rig.run(200);

    rig.send({ kind: 'restart', deck: 'deck-1' });

    expect(progressOf('a')).toMatchObject({ position: 0, lap: 0, framesPerMs: 0 });
    await rig.run(200);
    expect(rig.deck(1).clips.map((clip) => clip.status)).toEqual(['paused']);

    rig.send({ kind: 'resume', deck: 'deck-1', wait: 1 });
    await rig.run(700);

    expect(rig.playing(1)).toEqual(['a']);
    expect(progressOf('a')?.position).toBeLessThan(36);
  });

  /** Pauses `a` and sends it back to its start, then goes on to `offMs` from a beat of `b`. */
  async function sentBackNear(offMs: number): Promise<{ beatAtMs: number; beatMs: number }> {
    rig.send({ kind: 'pause', deck: 'deck-1' });
    await rig.run(200);
    rig.send({ kind: 'restart', deck: 'deck-1' });
    await rig.run(1000);
    const beats = rig.chip(2).onsets();
    const beatMs = beats[beats.length - 1].atMs - beats[beats.length - 2].atMs;
    const last = beats.filter(({ atMs }) => atMs <= rig.time.ms).at(-1)?.atMs ?? 0;
    const beatAtMs = last + 2 * beatMs;
    while (rig.time.ms + 10 <= beatAtMs + offMs) await rig.run(10);
    return { beatAtMs, beatMs };
  }

  const struckFrom = (fromMs: number): number =>
    rig
      .chip(1)
      .onsets()
      .find(({ atMs }) => atMs >= fromMs)?.atMs ?? Number.NaN;

  it.each([-90, -40])(
    'sent back to its start, comes in with no wait on the beat %d ms off',
    async (offMs) => {
      const { beatAtMs } = await sentBackNear(offMs);
      const pressedMs = rig.time.ms;

      rig.send({ kind: 'resume', deck: 'deck-1', wait: 0 });
      await rig.run(1000);

      expect(Math.abs(struckFrom(pressedMs) - beatAtMs)).toBeLessThan(FRAME_MS);
      expect(rig.playing(1)).toEqual(['a']);
    },
  );

  it('sent back to its start, waits for its line as a launch does', async () => {
    const { beatAtMs, beatMs } = await sentBackNear(-200);
    const pressedMs = rig.time.ms;

    rig.send({ kind: 'resume', deck: 'deck-1', wait: 16 });
    await rig.run(30);
    expect(waiting(1)).toEqual([['a', 'line']]);
    await rig.run(16 * beatMs + 500);

    const struckMs = struckFrom(pressedMs);
    expect(rig.starts.at(-1)?.lineAtMs).toBeCloseTo(struckMs, 0);
    // Both began on beat 0 of the mix.
    const beat = (struckMs - rig.chip(2).onsets()[0].atMs) / beatMs;
    expect(Math.abs(beat - 16 * Math.round(beat / 16))).toBeLessThan(0.05);
    expect(struckMs).toBeGreaterThan(beatAtMs + beatMs);
  });

  it('still starts from the top when a resume after a restart is cancelled', async () => {
    await rig.run(1000);
    rig.send({ kind: 'pause', deck: 'deck-1' });
    rig.send({ kind: 'restart', deck: 'deck-1' });
    rig.send({ kind: 'resume', deck: 'deck-1', wait: 1 });
    rig.send({ kind: 'cancel', deck: 'deck-1' });
    await rig.run(700);
    expect(progressOf('a')).toMatchObject({ position: 0, framesPerMs: 0 });

    rig.send({ kind: 'resume', deck: 'deck-1', wait: 1 });
    await rig.run(700);

    expect(rig.playing(1)).toEqual(['a']);
    expect(progressOf('a')?.position).toBeLessThan(36);
  });

  it('does not bring back a deck paused while its restart still waits', async () => {
    rig.send({ kind: 'restart', deck: 'deck-1' });
    rig.send({ kind: 'pause', deck: 'deck-1' });
    await rig.run(1500);

    expect(rig.deck(1).clips.map((clip) => clip.status)).toEqual(['paused']);
    expect(rig.mark(1)).toBeNull();
  });

  it('holds the clip a stopped deck played last, at its start, until it leaves the deck', async () => {
    expect(rig.deck(1).held).toBeNull();
    rig.send({ kind: 'stop', deck: 'deck-1' });
    await rig.run(500);
    expect(rig.deck(1)).toMatchObject({ clips: [], held: 'a' });
    expect(progressOf('a')).toMatchObject({ position: 0, lap: 0, framesPerMs: 0 });

    rig.launch(0, [1, clipC]);
    await rig.run(1000);
    rig.send({ kind: 'stop', deck: 'deck-1' });
    await rig.run(500);
    expect(rig.deck(1).held).toBe('c');

    rig.arrange(THREE, [move('c', 3), move('b', 3)]);
    await rig.run(500);
    expect([rig.deck(1).held, rig.deck(2).held, rig.playing(3)]).toEqual([null, null, ['b']]);
  });

  it('stops every deck, and what waits starts nothing', async () => {
    rig.launch(8, [1, clipC], [3, clipC]);
    rig.send({ kind: 'pause', deck: 'deck-2' });

    rig.send({ kind: 'stop', deck: null });
    await rig.run(2000);

    expect([1, 2, 3].map((deck) => [rig.playing(deck), waiting(deck)])).toEqual([
      [[], []],
      [[], []],
      [[], []],
    ]);
    expect(marks()).toEqual([null, null, null]);
    const sent = rig.chip(1).packets().length;
    await rig.run(500);
    expect(rig.chip(1).packets()).toHaveLength(sent);
  });
});

describe('what Play brings back', () => {
  beforeEach(async () => {
    await aRig();
    await twoPlaying();
  });

  const again = () => rig.engine.state.again.map(({ deck, clip }) => [deck, clip]);

  async function play(from: 'top' | 'where-it-stopped' = 'top'): Promise<void> {
    rig.send({ kind: 'play', from });
    await rig.run(1000);
  }

  it('is all that stopped at once, from where each stopped', async () => {
    expect(again()).toEqual([]);
    await rig.run(1000);
    const before = progressOf('a')?.position ?? 0;
    rig.send({ kind: 'stop', deck: null });
    await rig.run(200);
    expect(again()).toEqual([
      ['deck-1', 'a'],
      ['deck-2', 'b'],
    ]);

    await play('where-it-stopped');

    expect([rig.playing(1), rig.playing(2)]).toEqual([['a'], ['b']]);
    expect(progressOf('a')?.position).toBeGreaterThan(before);
    expect(again()).toEqual([]);
  });

  it('is only the last of what stopped one at a time', async () => {
    rig.send({ kind: 'stop', deck: 'deck-1' });
    await rig.run(500);
    rig.send({ kind: 'stop', deck: 'deck-2' });
    await rig.run(500);
    expect(again()).toEqual([['deck-2', 'b']]);

    await play();

    expect([rig.playing(1), rig.playing(2)]).toEqual([[], ['b']]);
  });

  it('forgets a restart made while paused once the deck has played on', async () => {
    rig.send({ kind: 'pause', deck: 'deck-1' });
    await rig.run(200);
    rig.send({ kind: 'restart', deck: 'deck-1' });
    rig.send({ kind: 'resume', deck: 'deck-1', wait: 1 });
    await rig.run(2000);
    const before = progressOf('a')?.position ?? 0;
    rig.send({ kind: 'stop', deck: null });
    await rig.run(200);

    rig.send({ kind: 'play', from: 'where-it-stopped' });
    await rig.run(100);

    expect(rig.playing(1)).toEqual(['a']);
    expect(progressOf('a')?.position).toBeGreaterThan(before);
  });

  it('carries on what is only paused, from where it is', async () => {
    await rig.run(1000);
    const before = progressOf('a')?.position ?? 0;
    rig.send({ kind: 'pause', deck: 'deck-1' });
    await rig.run(300);
    rig.send({ kind: 'pause', deck: 'deck-2' });
    await rig.run(300);

    await play('top');

    expect([rig.playing(1), rig.playing(2)]).toEqual([['a'], ['b']]);
    expect(progressOf('a')?.position).toBeGreaterThan(before);
  });

  it('leaves out a clip taken away since', async () => {
    rig.send({ kind: 'stop', deck: null });
    await rig.run(200);

    rig.arrange(THREE, [], ['a']);
    expect(again()).toEqual([['deck-2', 'b']]);
    await play();

    expect([rig.playing(1), rig.playing(2)]).toEqual([[], ['b']]);
  });

  it('leaves out a clip moved since', async () => {
    rig.send({ kind: 'stop', deck: null });
    await rig.run(200);

    rig.arrange(THREE, [move('a', 3)]);
    expect(again()).toEqual([['deck-2', 'b']]);
    await play();

    expect([rig.playing(1), rig.playing(2), rig.playing(3)]).toEqual([[], ['b'], []]);
  });

  it('is ignored while a deck plays', async () => {
    rig.send({ kind: 'pause', deck: 'deck-1' });
    await rig.run(200);

    await play();

    expect(rig.deck(1).clips.map((clip) => clip.status)).toEqual(['paused']);
  });
});

describe('arranging', () => {
  beforeEach(async () => {
    await aRig();
    await twoPlaying();
  });

  it('carries a playing clip on, from the same place, on the deck it moved to', async () => {
    const before = progressOf('a')?.position ?? 0;

    rig.arrange(THREE, [move('a', 3)]);
    await rig.run(500);

    expect([rig.playing(1), rig.playing(3)]).toEqual([[], ['a']]);
    expect(marks()).toEqual([null, 22, 11]);
    expect(progressOf('a')?.position).toBeGreaterThan(before);
    expect(rig.engine.state.lead).toBe('deck-3');
  });

  it('lets two clips change places', async () => {
    rig.arrange(THREE, [move('a', 2), move('b', 1)]);
    await rig.run(500);

    expect([rig.playing(1), rig.playing(2)]).toEqual([['b'], ['a']]);
    expect(marks()).toEqual([22, 11, null]);
  });

  it('carries on the first listed of two moved to one deck', async () => {
    rig.arrange(THREE, [move('a', 3), move('b', 3)]);
    await rig.run(500);

    expect([1, 2, 3].map((deck) => rig.playing(deck))).toEqual([[], [], ['a']]);
    expect(marks()).toEqual([null, null, 11]);
  });

  it('stops a clip moved to a deck with no device', async () => {
    rig.arrange([aDeck(1), aDeck(2), aDeck(3, { device: null })], [move('a', 3)]);
    await rig.run(500);

    expect([rig.playing(1), rig.playing(3), rig.deck(3).output]).toEqual([[], [], 'none']);
    expect(marks()).toEqual([null, 22, null]);
  });

  it('lets a paused and a waiting clip go when they are moved', async () => {
    rig.send({ kind: 'pause', deck: 'deck-1' });
    rig.launch(8, [2, clipC]);
    await rig.run(100);

    rig.arrange(THREE, [move('a', 3), move('c', 3)]);
    await rig.run(5000);

    expect([rig.deck(1).clips, waiting(2), rig.deck(3).clips]).toEqual([[], [], []]);
    expect([rig.playing(2), marks()]).toEqual([['b'], [null, 22, null]]);
  });

  it.each([
    ['playing', [move('a', 3), move('c', 2)]],
    ['waiting', [move('c', 2), move('a', 3)]],
  ])('lets the waiting clip go when both move, the %s one listed first', async (_, moves) => {
    rig.launch(8, [1, clipC]);
    await rig.run(100);
    expect(waiting(1)).toEqual([['c', 'line']]);

    rig.arrange(THREE, moves);
    await rig.run(6000);

    expect([1, 2, 3].map((deck) => [rig.playing(deck), waiting(deck)])).toEqual([
      [[], []],
      [['b'], []],
      [['a'], []],
    ]);
    expect(marks()).toEqual([null, 22, 11]);
  });

  it('lets two playing decks trade devices', async () => {
    rig.arrange([aDeck(1, { device: 'dev-2' }), aDeck(2, { device: 'dev-1' }), aDeck(3)]);
    await rig.run(1000);

    expect([rig.playing(1), rig.playing(2)]).toEqual([['a'], ['b']]);
    expect(marks()).toEqual([22, 11, null]);
  });

  it('gives a shared device to the first deck listed, and stops the other', async () => {
    rig.arrange([aDeck(1), aDeck(2, { device: 'dev-1' }), aDeck(3)]);
    await rig.run(500);

    expect([rig.deck(2).device, rig.deck(2).output]).toEqual([null, 'none']);
    expect([rig.playing(1), rig.playing(2)]).toEqual([['a'], []]);
    expect(marks()).toEqual([11, null, null]);
  });

  it('silences a deck that vanishes under its clip', async () => {
    rig.arrange([aDeck(2), aDeck(3)]);
    await rig.run(200);

    expect(rig.engine.state.decks.map((deck) => deck.id)).toEqual(['deck-2', 'deck-3']);
    expect(marks()).toEqual([null, 22, null]);
    const sent = rig.chip(1).packets().length;
    await rig.run(500);
    expect(rig.chip(1).packets()).toHaveLength(sent);
  });

  it('carries the clip of a vanished deck to one that takes its device', async () => {
    rig.arrange([aDeck(2), aDeck(3, { device: 'dev-1' })], [move('a', 3)]);
    await rig.run(500);

    expect([rig.playing(3), rig.mark(1), rig.mark(2)]).toEqual([['a'], 11, 22]);
  });

  it('keeps a deck muted through a take-over', async () => {
    rig.arrange([aDeck(1, { muted: true }), aDeck(2), aDeck(3)]);
    await rig.run(200);
    expect(rig.mark(1)).toBeNull();

    rig.launch(1, [1, clipC]);
    await rig.run(1500);
    expect([rig.playing(1), rig.mark(1)]).toEqual([['c'], null]);

    rig.arrange(THREE);
    await rig.run(700);
    expect(rig.mark(1)).toBe(33);
  });

  it('keeps a deck synced, or not, through a take-over', async () => {
    rig.arrange([aDeck(1), aDeck(2, { sync: false }), aDeck(3)]);
    await rig.run(200);

    rig.launch(1, [2, clipC], [3, clipC]);
    await rig.run(1500);

    expect(rig.deck(3).bpm).toBeCloseTo(rig.engine.state.bpm, 5);
    // `c` at its own speed: 26 frames a beat at a PAL tune's rate.
    expect(rig.deck(2).bpm).toBeCloseTo(60_000 / (26 * 19.95), 1);
  });
});

describe('the mix', () => {
  beforeEach(async () => {
    await aRig();
    await twoPlaying();
  });

  it('changes the leader tempo and the lead', async () => {
    rig.send({ kind: 'tempo', bpm: 130 });
    await rig.run(500);
    expect(rig.engine.state.bpm).toBeCloseTo(130, 5);
    expect(rig.deck(2).bpm).toBeCloseTo(130, 5);

    rig.send({ kind: 'lead', deck: 'deck-2' });
    await rig.run(200);
    expect(rig.engine.state.lead).toBe('deck-2');

    rig.send({ kind: 'mix', auto: true, hold: 'tempo' });
    rig.send({ kind: 'lead', deck: null });
    rig.send({ kind: 'lead', deck: 'deck-3' });
    await rig.run(200);
    expect(rig.engine.state.lead).toBe('deck-2');
  });

  it('plays a clip at the ratio it is given, now or once it plays', async () => {
    rig.send({ kind: 'ratio', clip: 'b', ratio: 'half' });
    await rig.run(500);
    expect(rig.deck(2).clips[0]).toMatchObject({ ratio: 'half', playsAt: 'half' });

    rig.launch(4, [3, clipC]);
    await rig.run(30);
    rig.send({ kind: 'ratio', clip: 'c', ratio: 'half' });
    expect(rig.deck(3).waiting[0].ratio).toBe('half');
    await rig.run(3000);

    expect(rig.deck(3).clips[0]).toMatchObject({ ratio: 'half', playsAt: 'half' });
  });
});

describe('devices', () => {
  beforeEach(async () => {
    await aRig();
  });

  it('corrects the pitch of a playing deck when its device turns to NTSC', async () => {
    rig.launch(0, [1, clipA]);
    await rig.run(1000);
    const from = rig.time.ms;
    const transport = rig.chip(1).transport();

    await rig.setDevice(1, { clock: 'ntsc' });
    await rig.run(1000);

    const corrected = Math.round(11 * 256 * (PAL_PHI2_HZ / NTSC_PHI2_HZ)) >> 8;
    expect(corrected).not.toBe(11);
    expect(rig.mark(1)).toBe(corrected);
    expect(rig.playing(1)).toEqual(['a']);
    expect(longestGap(1, from)).toBeLessThan(FRAME_MS);
    expect(rig.chip(1).transport()).toEqual(transport);
  });

  it('stops a lost device and starts nothing when it is back', async () => {
    await twoPlaying();

    await rig.unplug(1);
    await rig.run(500);

    expect([rig.playing(1), rig.deck(1).output, rig.playing(2)]).toEqual([[], 'missing', ['b']]);
    expect(rig.mark(1)).toBeNull();

    await rig.plug(1);
    await rig.run(500);
    expect([rig.deck(1).output, rig.playing(1), rig.mark(1)]).toEqual(['ready', [], null]);

    rig.launch(0, [1, clipA]);
    await rig.run(1500);
    expect([rig.playing(1), rig.mark(1)]).toEqual([['a'], 11]);
  });

  it('brings back what played alone on a device that was lost', async () => {
    rig.launch(0, [1, clipA]);
    await rig.run(1000);

    await rig.unplug(1);
    await rig.run(200);
    await rig.plug(1);
    rig.send({ kind: 'play', from: 'top' });
    await rig.run(500);

    expect([rig.playing(1), rig.mark(1)]).toEqual([['a'], 11]);
  });

  it('lends a device only while its deck is idle, and takes it back for a launch', async () => {
    const giveUp = vi.fn();
    rig.launch(0, [1, clipA]);
    expect(rig.engine.lend('dev-1', giveUp)).toBeNull();
    await rig.run(500);
    rig.send({ kind: 'pause', deck: 'deck-1' });
    expect(rig.engine.lend('dev-1', giveUp)).toBeNull();

    rig.send({ kind: 'stop', deck: null });
    const lent = rig.engine.lend('dev-1', giveUp);
    expect(lent?.device.id).toBe('dev-1');
    expect(rig.deck(1).output).toBe('ready');
    expect(giveUp).not.toHaveBeenCalled();

    rig.launch(0, [1, clipA]);
    expect(giveUp).toHaveBeenCalledTimes(1);
    await rig.run(1000);
    expect([rig.playing(1), rig.mark(1)]).toEqual([['a'], 11]);
  });

  it('takes a lent device back for Play, which carries on from where it stopped', async () => {
    const giveUp = vi.fn();
    rig.launch(0, [1, clipA]);
    await rig.run(1000);
    rig.send({ kind: 'stop', deck: null });
    await rig.run(200);
    rig.engine.lend('dev-1', giveUp);
    await rig.run(200);

    rig.send({ kind: 'play', from: 'where-it-stopped' });
    expect(giveUp).toHaveBeenCalledTimes(1);
    await rig.run(100);

    expect([rig.playing(1), rig.mark(1)]).toEqual([['a'], 11]);
    expect(progressOf('a')?.position).toBeGreaterThan(40);
  });

  it('has one borrower at a time, and gives the device back', async () => {
    const first = vi.fn();
    const second = vi.fn(() => rig.engine.giveBack('dev-2'));
    rig.engine.lend('dev-1', first);
    rig.engine.lend('dev-2', second);
    expect(first).toHaveBeenCalledTimes(1);

    rig.engine.giveBack('dev-2');
    rig.launch(0, [2, clipB]);
    await rig.run(500);

    expect(second).not.toHaveBeenCalled();
    expect(rig.playing(2)).toEqual(['b']);
  });

  it('refuses a borrowing deck a device in use, and takes it back from one that has it', async () => {
    const player = aDeck(9, { id: 'deck-9', device: 'dev-1', borrows: true });
    rig.arrange([...THREE, player]);
    rig.launch(0, [1, clipA]);
    await rig.run(500);

    rig.launch(0, [9, clipB]);
    expect(rig.deck(9).failure).toEqual({ clip: 'b', reason: DEVICE_BUSY });
    await rig.run(200);
    expect(rig.mark(1)).toBe(11);

    rig.send({ kind: 'stop', deck: 'deck-1' });
    await rig.run(200);
    rig.launch(0, [9, clipB]);
    await rig.run(500);
    expect([rig.playing(9), rig.mark(1), rig.deck(9).failure]).toEqual([['b'], 22, null]);
    // It alone playing, the others are in silence and it is not what Play brings back.
    expect(rig.engine.state.again).toEqual([{ deck: 'deck-1', clip: 'a' }]);

    rig.launch(0, [1, clipC]);
    await rig.run(1000);
    expect([rig.playing(9), rig.playing(1), rig.mark(1)]).toEqual([[], ['c'], 33]);
  });
});

describe('a tune that breaks', () => {
  const broken = beatTune({
    mark: 66,
    beatFrames: 24,
    firstBeat: 0,
    beats: 3,
    turn: 'unknown',
    breaks: true,
  });

  it('is reported on its deck while the others play on', async () => {
    await aRig();
    await rig.ready(broken);

    rig.launch(0, [1, clipOf('x', broken)], [2, clipB]);
    await rig.run(3000);

    expect(rig.errors.splice(0)).toEqual([expect.stringContaining('did not return')]);
    expect(rig.deck(1).failure?.clip).toBe('x');
    expect([rig.playing(1), rig.mark(1)]).toEqual([[], null]);
    expect([rig.playing(2), rig.mark(2)]).toEqual([['b'], 22]);
    expect(
      rig.engine.takeTunes(true).find((tune) => tuneId(tune.tune) === tuneId(broken.key)),
    ).toMatchObject({
      status: 'failed',
    });
  });
});

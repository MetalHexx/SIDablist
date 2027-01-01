import { describe, expect, it } from 'vitest';
import type { DeckId } from '../messages/commands.js';
import {
  AHEAD_MS,
  LOOKAHEAD_MS,
  MixRig,
  countOf,
  framesOf,
  gateOpen,
  hanging,
  markOf,
  tagOf,
} from '../testing/mix-rig.js';

/** Long enough for whatever was decided to have been heard. */
const HEARD_MS = 150;

/** Play calls `frames` should count from `from`, when none is lost or repeated. */
const calls = (length: number, from: number): number[] =>
  Array.from({ length }, (_, i) => (from + i) % 256);

/** The frames the port has had since it had `sent` of them. */
const since = (rig: MixRig, id: DeckId, sent: number) => framesOf(rig.port(id)).slice(sent);
const sentTo = (rig: MixRig, id: DeckId): number => framesOf(rig.port(id)).length;
const marksOf = (rig: MixRig, id: DeckId, sent: number): (number | undefined)[] => [
  ...new Set(since(rig, id, sent).map(markOf)),
];

/** A rig with deck `a` playing tune 1. */
async function playing(...others: DeckId[]): Promise<MixRig> {
  const rig = new MixRig();
  rig.add('a', ...others);
  await rig.play('a', 1);
  return rig;
}

describe('a mix desk', () => {
  it('sends a picture when it is made and shows its decks in the order added', async () => {
    const rig = new MixRig();
    expect(rig.picture()).toMatchObject({ kind: 'mix', playing: false, decks: [] });

    rig.add('b', 'a');
    await rig.settle();

    expect(rig.picture().decks.map((deck) => deck.deck)).toEqual(['b', 'a']);
    expect(rig.deck('a')).toEqual({
      deck: 'a',
      state: 'empty',
      tag: null,
      error: null,
      held: null,
      next: null,
      waiting: null,
      muted: false,
      apart: false,
      follows: false,
      bpm: null,
      ratio: null,
      onBeat: false,
      canFollow: false,
      canLead: false,
      canHalve: false,
      canDouble: false,
    });
    expect(rig.picture()).toMatchObject({
      bpm: 120,
      reach: { min: 40, max: 240 },
      leader: null,
      autoLead: false,
      hold: 'beat',
    });
    expect(rig.wake.running).toBe(false);
    rig.dispose();
  });

  it('refuses the commands that move a deck, saying why, and answers requests', async () => {
    const rig = await playing();
    const sent = sentTo(rig, 'a');

    rig.dj.send({ kind: 'pause', deck: 'a' });
    rig.dj.send({ kind: 'load', deck: 'a', tune: 'x', subtune: 1 });
    rig.dj.send({ kind: 'speed', deck: 'a', value: 2 });
    rig.dj.send({ kind: 'describe', deck: 'a' });
    await rig.run(100);

    expect(rig.warnings).toEqual(
      ['pause', 'load', 'speed'].map(
        (kind) => `dj: refused ${kind}: the mix owns transport and tempo`,
      ),
    );
    expect(since(rig, 'a', sent).length).toBeGreaterThan(3);
    expect(rig.reports.filter((report) => report.kind === 'picture').pop()).toMatchObject({
      transport: 'playing',
      tune: { tune: 'tune 1' },
    });
    rig.dispose();
  });

  it('refuses a command that cannot act, changing nothing', async () => {
    const rig = await playing('b');
    const pictures = rig.pictures.length;

    rig.start(['a', 'here']);
    rig.start(['b', 'next']);
    rig.start(['a', 'top'], ['b', 'top']);
    rig.mix({ kind: 'cancel', deck: 'a' });
    rig.mix({ kind: 'unready', deck: 'a' });
    rig.mix({ kind: 'pause', deck: 'b' });
    rig.mix({ kind: 'eject', deck: 'nobody' });
    await rig.run(100);

    expect(rig.warnings.length).toBe(7);
    expect(rig.pictures.length).toBe(pictures);
    expect(marksOf(rig, 'a', 0)).toEqual([1]);
    const frames = framesOf(rig.port('a'));
    expect(frames.map(countOf)).toEqual(calls(frames.length, 1));
    rig.dispose();
  });
});

describe('ready', () => {
  it('opens a tune behind the one that plays on, and tells the deck only its own', async () => {
    const rig = await playing();
    const opening = rig.holdOpen(2);
    const sent = sentTo(rig, 'a');
    rig.reports.length = 0;

    rig.ready('a', 2);
    await rig.run(50);
    expect(rig.deck('a').next).toEqual({ tag: tagOf(2), state: 'opening', error: null });
    opening.release();
    await rig.run(50);

    expect(rig.deck('a').next).toEqual({ tag: tagOf(2), state: 'ready', error: null });
    expect(rig.deck('a')).toMatchObject({ state: 'playing', tag: tagOf(1) });
    expect(rig.fetches).toEqual(['tune 1', 'tune 2']);
    expect(marksOf(rig, 'a', sent)).toEqual([1]);
    expect(rig.reports.filter((report) => report.kind === 'picture')).toEqual([]);
    rig.dispose();
  });

  it('drops the answer to a ready that another has replaced', async () => {
    const rig = await playing();
    const first = rig.holdOpen(2);
    rig.ready('a', 2);
    rig.ready('a', 3);
    await rig.settle();
    first.release();
    await rig.run(50);

    expect(rig.deck('a').next).toMatchObject({ tag: tagOf(3), state: 'ready' });
    rig.start(['a', 'next']);
    await rig.run(HEARD_MS);

    expect(rig.deck('a')).toMatchObject({ tag: tagOf(3), next: null });
    expect(markOf(framesOf(rig.port('a')).pop()!)).toBe(3);
    rig.dispose();
  });

  it('forgets the tune on unready, and the start that waited for it', async () => {
    const rig = await playing();
    const opening = rig.holdOpen(2);
    rig.ready('a', 2);
    rig.start(['a', 'next']);
    rig.mix({ kind: 'unready', deck: 'a' });
    opening.release();
    await rig.run(HEARD_MS);

    expect(rig.deck('a')).toMatchObject({ tag: tagOf(1), next: null, waiting: null });
    expect(markOf(framesOf(rig.port('a')).pop()!)).toBe(1);
    rig.dispose();
  });

  it('shows a tune that failed to open, and leaves the start that waited for it alone', async () => {
    const rig = await playing();
    const opening = rig.holdOpen(2);
    rig.ready('a', 2);
    rig.start(['a', 'next']);
    await rig.run(50);
    expect(rig.deck('a').waiting).toEqual({ from: 'next', tag: tagOf(2), lineAtMs: null });

    opening.fail();
    await rig.run(50);

    expect(rig.deck('a')).toMatchObject({
      state: 'playing',
      tag: tagOf(1),
      waiting: null,
      next: { tag: tagOf(2), state: 'failed', error: 'no tune 2' },
    });
    expect(marksOf(rig, 'a', 0)).toEqual([1]);
    rig.dispose();
  });

  it('that fails in a group is left out of it, and the rest start together', async () => {
    const rig = new MixRig();
    rig.add('a', 'b', 'c');
    const opening = rig.holdOpen(2);
    rig.ready('a', 1);
    rig.ready('b', 2);
    rig.ready('c', 3);
    await rig.settle();
    rig.start(['a', 'next'], ['b', 'next'], ['c', 'next']);
    await rig.run(100);
    expect([sentTo(rig, 'a'), sentTo(rig, 'c')]).toEqual([0, 0]);
    expect(rig.wake.running).toBe(true);

    opening.fail();
    await rig.run(HEARD_MS);

    const [onA, onC] = [framesOf(rig.port('a')), framesOf(rig.port('c'))];
    expect(onA[0].stampMs).toBe(onC[0].stampMs);
    expect(sentTo(rig, 'b')).toBe(0);
    expect(rig.picture().decks.map((deck) => deck.state)).toEqual(['playing', 'empty', 'playing']);
    expect(rig.deck('b').next?.state).toBe('failed');
    rig.dispose();
  });
});

describe('start', () => {
  it('of next takes over, and shows the outgoing tune until the new one is heard', async () => {
    const rig = await playing();
    rig.ready('a', 2);
    await rig.settle();
    const at = rig.time.ms;

    rig.start(['a', 'next']);
    await rig.settle();
    await rig.run(5);

    expect(rig.deck('a')).toMatchObject({
      state: 'playing',
      tag: tagOf(1),
      next: { tag: tagOf(2), state: 'ready' },
      waiting: { from: 'next', tag: tagOf(2), lineAtMs: null },
    });
    await rig.run(AHEAD_MS);
    expect(rig.deck('a')).toMatchObject({ tag: tagOf(2), next: null, waiting: null });
    expect(rig.picture().atMs).toBe(at + AHEAD_MS);
    const first = framesOf(rig.port('a')).find((frame) => markOf(frame) === 2)!;
    expect(first.stampMs).toBe(at + AHEAD_MS);
    expect(first.registers.size).toBe(25);
    expect(
      rig
        .port('a')
        .wire()
        .filter((p) => p.kind === 'start').length,
    ).toBe(1);
    rig.dispose();
  });

  it('of top plays the tune in the deck again and keeps the readied one', async () => {
    const rig = await playing();
    rig.ready('a', 2);
    await rig.settle();
    const sent = sentTo(rig, 'a');

    rig.start(['a', 'top']);
    await rig.run(HEARD_MS);

    const again = since(rig, 'a', sent).filter((frame) => countOf(frame) === 1);
    expect(again.map(markOf)).toEqual([1]);
    expect(rig.deck('a')).toMatchObject({ tag: tagOf(1), next: { tag: tagOf(2), state: 'ready' } });
    rig.start(['a', 'next']);
    await rig.run(HEARD_MS);
    expect(rig.deck('a').tag).toBe(tagOf(2));
    rig.dispose();
  });

  it('of here carries a held tune on from where it is', async () => {
    const rig = await playing();
    rig.mix({ kind: 'pause', deck: 'a' });
    await rig.run(100);
    const held = rig.deck('a');
    expect(held.state).toBe('paused');
    expect(rig.picture().playing).toBe(false);
    expect(gateOpen(rig.port('a'))).toBe(false);
    expect(rig.wake.running).toBe(false);
    expect(rig.heard('a')).toBeNull();
    const sent = sentTo(rig, 'a');
    const last = countOf(framesOf(rig.port('a')).pop()!)!;

    rig.start(['a', 'here']);
    await rig.run(HEARD_MS);

    const resumed = since(rig, 'a', sent);
    expect(resumed[0].registers.size).toBe(25);
    expect(resumed.map(countOf)).toEqual(calls(resumed.length, last + 1));
    expect(held.held).toEqual({ frame: last, lap: 0 });
    expect(rig.deck('a')).toMatchObject({ state: 'playing', held: null });
    rig.dispose();
  });

  it('pressed twice starts once', async () => {
    const rig = await playing();
    rig.ready('a', 2);
    await rig.settle();
    const sent = sentTo(rig, 'a');

    rig.start(['a', 'next']);
    rig.start(['a', 'next']);
    await rig.run(HEARD_MS);

    expect(rig.warnings).toEqual(['dj: refused start: deck a has no tune readied']);
    const incoming = since(rig, 'a', sent).filter((frame) => markOf(frame) === 2);
    expect(incoming.map(countOf)).toEqual(calls(incoming.length, 1));
    rig.dispose();
  });

  it('pressed again during the wait leaves the first start for the new one', async () => {
    const rig = await playing('b');
    const opening = rig.holdOpen(2);
    rig.ready('b', 2);
    rig.start(['a', 'top'], ['b', 'next']);
    await rig.run(50);
    expect(rig.deck('a').waiting).toEqual({ from: 'top', tag: tagOf(1), lineAtMs: null });
    const sent = sentTo(rig, 'a');

    rig.start(['b', 'next']);
    await rig.run(HEARD_MS);

    // `a` is all that was left of the first start, so it went; `b` still waits.
    expect(since(rig, 'a', sent).some((frame) => countOf(frame) === 1)).toBe(true);
    expect(rig.deck('b')).toMatchObject({ state: 'empty', waiting: { from: 'next' } });
    opening.release();
    await rig.run(HEARD_MS);
    expect(rig.deck('b')).toMatchObject({ state: 'playing', tag: tagOf(2), waiting: null });
    rig.dispose();
  });

  it('is cancelled while it waits, and not once it is under way', async () => {
    const rig = await playing();
    const opening = rig.holdOpen(2);
    rig.ready('a', 2);
    rig.start(['a', 'next']);
    rig.mix({ kind: 'cancel', deck: 'a' });
    opening.release();
    await rig.run(HEARD_MS);
    expect(rig.deck('a')).toMatchObject({ tag: tagOf(1), next: { state: 'ready' }, waiting: null });

    rig.start(['a', 'next']);
    rig.mix({ kind: 'cancel', deck: 'a' });
    await rig.run(HEARD_MS);

    expect(rig.warnings).toEqual(['dj: refused cancel: no start is waiting on deck a']);
    expect(rig.deck('a').tag).toBe(tagOf(2));
    rig.dispose();
  });

  it('stopped during the wait is cancelled, and the deck held', async () => {
    const rig = await playing();
    const opening = rig.holdOpen(2);
    rig.ready('a', 2);
    rig.start(['a', 'next']);
    rig.mix({ kind: 'stop', deck: 'a' });
    opening.release();
    await rig.run(HEARD_MS);

    expect(rig.deck('a')).toMatchObject({ state: 'stopped', tag: tagOf(1), waiting: null });
    expect(rig.deck('a').next?.state).toBe('ready');
    expect(marksOf(rig, 'a', 0)).toEqual([1]);
    rig.dispose();
  });

  it('is refused on a deck with no output', async () => {
    const rig = new MixRig();
    rig.dj.send({ kind: 'add-deck', deck: 'a' });
    rig.ready('a', 1);
    await rig.settle();

    rig.start(['a', 'next']);
    await rig.run(100);

    expect(rig.warnings).toEqual(['dj: refused start: deck a has no output']);
    expect(rig.deck('a')).toMatchObject({ state: 'empty', next: { state: 'ready' } });
    rig.dispose();
  });
});

describe('what is heard', () => {
  it('a pause sent before a take-over sounds holds the new tune, never shown playing', async () => {
    const rig = await playing();
    rig.ready('a', 2);
    await rig.settle();
    rig.pictures.length = 0;

    rig.start(['a', 'next']);
    rig.mix({ kind: 'pause', deck: 'a' });
    await rig.run(HEARD_MS);

    expect(rig.pictures.map((picture) => picture.decks[0])).toEqual([
      expect.objectContaining({ state: 'paused', tag: tagOf(2), held: { frame: 0, lap: 0 } }),
    ]);
    expect(framesOf(rig.port('a')).some((frame) => markOf(frame) === 2)).toBe(false);
    expect(gateOpen(rig.port('a'))).toBe(false);
    rig.start(['a', 'here']);
    await rig.run(HEARD_MS);
    const resumed = framesOf(rig.port('a')).filter((frame) => markOf(frame) === 2);
    expect(resumed.map(countOf)).toEqual(calls(resumed.length, 1));
    rig.dispose();
  });

  it('a start, a pause and a resume in one turn leave the new tune playing', async () => {
    const rig = await playing();
    rig.ready('a', 2);
    await rig.settle();

    rig.start(['a', 'next']);
    rig.mix({ kind: 'pause', deck: 'a' });
    rig.start(['a', 'here']);
    await rig.run(HEARD_MS);
    const sent = sentTo(rig, 'a');
    await rig.run(HEARD_MS);

    expect(rig.deck('a')).toMatchObject({ state: 'playing', tag: tagOf(2) });
    expect(marksOf(rig, 'a', sent)).toEqual([2]);
    rig.dispose();
  });

  it('answers where the tune is on either side of a take-over', async () => {
    const rig = await playing();
    rig.ready('a', 2);
    await rig.settle();
    const at = rig.time.ms;
    rig.start(['a', 'next']);
    await rig.run(60);

    const before = rig.heard('a', at + AHEAD_MS - 40)!;
    const after = rig.heard('a', at + AHEAD_MS + 40)!;

    expect([before.tag, after.tag]).toEqual([tagOf(1), tagOf(2)]);
    const wire = framesOf(rig.port('a'));
    for (const [heard, atMs, mark] of [
      [before, at + AHEAD_MS - 40, 1],
      [after, at + AHEAD_MS + 40, 2],
    ] as const) {
      const frame = wire.filter((p) => markOf(p) === mark && p.stampMs <= atMs).pop()!;
      expect(Math.floor(heard.frame)).toBe(countOf(frame));
      expect(heard.lap).toBe(0);
      expect(heard.framesPerMs).toBeCloseTo(1 / 19.95, 3);
    }
    expect(rig.heard('a', at + AHEAD_MS - 0.1)!.tag).toBe(tagOf(1));
    expect(rig.heard('a', at + AHEAD_MS)!.tag).toBe(tagOf(2));
    rig.dispose();
  });

  it('answers nothing before the first frame or for a silent deck', async () => {
    const rig = new MixRig();
    rig.add('a');
    rig.ready('a', 1);
    await rig.settle();
    expect(rig.heard('a')).toBeNull();
    const at = rig.time.ms;

    rig.start(['a', 'next']);
    await rig.settle();

    expect(rig.heard('a', at + AHEAD_MS - 1)).toBeNull();
    await rig.run(100);
    expect(rig.heard('a')?.tag).toBe(tagOf(1));
    rig.mix({ kind: 'eject', deck: 'a' });
    expect(rig.heard('a')).toBeNull();
    expect(rig.heard('nobody')).toBeNull();
    rig.dispose();
  });

  it('counts the laps of a tune that loops', async () => {
    const rig = new MixRig();
    rig.add('a');
    rig.ready('a', 1, {
      trackLoop: { loopStartFrame: 10, loopPeriodFrames: 20, endedAtFrame: null },
    });
    await rig.settle();
    rig.start(['a', 'next']);
    await rig.run(1500);

    const heard = rig.heard('a')!;
    expect(heard.lap).toBeGreaterThanOrEqual(2);
    expect(heard.frame).toBeLessThan(31);
    rig.mix({ kind: 'pause', deck: 'a' });
    await rig.run(50);
    expect(rig.deck('a').held?.lap).toBe(heard.lap);
    rig.dispose();
  });

  it('shows a tune ended once its last frame has been heard, and silences the device', async () => {
    const rig = new MixRig();
    rig.add('a');
    const END = 10;
    rig.ready('a', 1, {
      trackLoop: { loopStartFrame: null, loopPeriodFrames: null, endedAtFrame: END },
    });
    await rig.settle();
    const at = rig.time.ms;
    rig.start(['a', 'next']);
    const step = 19.95;
    const lastHeard = at + (END - 1) * step + AHEAD_MS;

    await rig.run(lastHeard - at);
    expect(rig.deck('a').state).toBe('playing');
    await rig.run(40);

    expect(rig.deck('a')).toMatchObject({ state: 'ended', held: { frame: END, lap: 0 } });
    expect(framesOf(rig.port('a')).map(countOf)).toContain(END);
    expect(rig.port('a').wire().slice(-2)[1].kind).toBe('stop');
    expect(gateOpen(rig.port('a'))).toBe(false);
    expect(rig.wake.running).toBe(false);
    rig.start(['a', 'here']);
    expect(rig.warnings).toEqual(['dj: refused start: deck a is ended, not held']);
    rig.start(['a', 'top']);
    await rig.run(100);
    expect(rig.deck('a').state).toBe('playing');
    rig.dispose();
  });

  it('is told on a silent desk with no wake fired', async () => {
    const rig = new MixRig();
    rig.add('a');
    await rig.settle();

    rig.mix({ kind: 'mute', deck: 'a', on: true });
    await rig.settle();
    expect(rig.deck('a').muted).toBe(true);

    rig.mix({ kind: 'apart', deck: 'a', on: true });
    await rig.settle();
    expect(rig.deck('a').apart).toBe(true);

    const opening = rig.holdOpen(2);
    rig.ready('a', 2);
    await rig.settle();
    opening.fail();
    await rig.settle();

    expect(rig.deck('a').next?.state).toBe('failed');
    expect(rig.wake.running).toBe(false);
    rig.dispose();
  });

  it('shows a mute once the muted frames sound, and keeps it on the next tune', async () => {
    const rig = await playing();

    rig.mix({ kind: 'mute', deck: 'a', on: true });
    await rig.run(LOOKAHEAD_MS);
    expect(rig.deck('a').muted).toBe(false);
    await rig.run(HEARD_MS - LOOKAHEAD_MS);
    expect(rig.deck('a').muted).toBe(true);

    rig.ready('a', 2);
    await rig.settle();
    rig.start(['a', 'next']);
    const sent = sentTo(rig, 'a');
    await rig.run(HEARD_MS);

    const incoming = since(rig, 'a', sent).filter((frame) => markOf(frame) === 2);
    expect(incoming.length).toBeGreaterThan(0);
    expect(incoming.every((frame) => (frame.registers.get(24) ?? 0) === 0)).toBe(true);
    rig.dispose();
  });
});

describe('what is heard of a tune that gives way', () => {
  it('is still answered once another tune has been readied over its deck', async () => {
    const rig = await playing();
    rig.ready('a', 2);
    await rig.settle();
    const at = rig.time.ms;
    rig.start(['a', 'next']);
    await rig.settle();

    rig.ready('a', 3);
    await rig.settle();

    expect(rig.heard('a', at + AHEAD_MS - 40)?.tag).toBe(tagOf(1));
    await rig.run(HEARD_MS);
    expect(rig.heard('a', at + AHEAD_MS - 40)?.tag).toBe(tagOf(1));
    rig.dispose();
  });

  it('is never shown ended when it is taken over before its last frame is heard', async () => {
    const rig = new MixRig();
    rig.add('a');
    rig.ready('a', 1, {
      trackLoop: { loopStartFrame: null, loopPeriodFrames: null, endedAtFrame: 10 },
    });
    await rig.settle();
    rig.start(['a', 'next']);
    rig.ready('a', 2);
    // The last frame is rendered a lookahead before it is due, some 180 ms in.
    await rig.run(140);
    rig.start(['a', 'next']);
    await rig.run(HEARD_MS);

    expect(rig.picture().decks[0]).toMatchObject({ state: 'playing', tag: tagOf(2) });
    expect(rig.pictures.map((picture) => picture.decks[0]?.state)).not.toContain('ended');
    rig.dispose();
  });

  it('is held on the wire its deck is moved to, and carries on there', async () => {
    const rig = await playing();
    rig.mix({ kind: 'pause', deck: 'a' });
    await rig.run(50);
    const held = rig.deck('a').held!;
    const wire = rig.wire();

    rig.dj.setOutput('a', wire.output);
    rig.start(['a', 'here']);
    await rig.run(HEARD_MS);

    const moved = framesOf(wire.port);
    expect([countOf(moved[0]), moved[0].registers.size]).toEqual([held.frame + 1, 25]);
    expect(rig.deck('a').state).toBe('playing');
    expect(rig.warnings).toEqual([]);
    rig.dispose();
  });

  it('of a deck whose sink throws as it starts leaves the rest of the start', async () => {
    const rig = new MixRig();
    rig.add('a', 'b');
    rig.ready('a', 1);
    rig.ready('b', 2);
    await rig.settle();
    rig.port('a').broken = true;

    rig.start(['a', 'next'], ['b', 'next']);
    await rig.run(HEARD_MS);

    expect(rig.picture().decks.map((deck) => deck.state)).toEqual(['failed', 'playing']);
    expect(rig.deck('a').error).toBe('the port is gone');
    const frames = framesOf(rig.port('b'));
    expect(frames.map(countOf)).toEqual(calls(frames.length, 1));
    rig.dispose();
  });
});

describe('eject', () => {
  it.each([
    ['playing', []],
    ['paused', ['pause']],
    ['stopped', ['stop']],
  ] as const)('lets go of a %s tune and keeps the next one', async (_, before) => {
    const rig = await playing();
    rig.ready('a', 2);
    await rig.settle();
    for (const kind of before) rig.mix({ kind, deck: 'a' });

    rig.mix({ kind: 'eject', deck: 'a' });
    await rig.run(HEARD_MS);

    expect(rig.deck('a')).toMatchObject({
      state: 'empty',
      tag: null,
      held: null,
      next: { tag: tagOf(2), state: 'ready' },
    });
    expect(gateOpen(rig.port('a'))).toBe(false);
    const sent = sentTo(rig, 'a');
    await rig.run(100);
    expect(since(rig, 'a', sent)).toEqual([]);
    rig.start(['a', 'next']);
    await rig.run(HEARD_MS);
    expect(rig.deck('a')).toMatchObject({ state: 'playing', tag: tagOf(2) });
    rig.dispose();
  });
});

describe('hand-over', () => {
  it('moves a playing tune to another deck, where it carries on', async () => {
    const rig = await playing('b');
    const sent = sentTo(rig, 'a');

    rig.mix({ kind: 'hand-over', moves: [{ from: 'a', to: 'b' }] });
    await rig.run(HEARD_MS);

    expect(rig.deck('a')).toMatchObject({ state: 'empty', tag: null });
    expect(rig.deck('b')).toMatchObject({ state: 'playing', tag: tagOf(1) });
    expect(since(rig, 'a', sent)).toEqual([]);
    const moved = framesOf(rig.port('b'));
    expect(moved[0].registers.size).toBe(25);
    const heard = countOf(framesOf(rig.port('a')).pop()!)!;
    expect(moved.map(countOf)).toEqual(calls(moved.length, heard + 1));
    expect(gateOpen(rig.port('a'))).toBe(false);
    expect(rig.heard('b')?.tag).toBe(tagOf(1));
    expect(rig.heard('a')).toBeNull();
    rig.dispose();
  });

  it('swaps two decks, and each takes the mute of its new deck', async () => {
    const rig = await playing('b');
    await rig.play('b', 2);
    rig.mix({ kind: 'mute', deck: 'b', on: true });
    await rig.run(HEARD_MS);
    const sent = [sentTo(rig, 'a'), sentTo(rig, 'b')];

    rig.mix({
      kind: 'hand-over',
      moves: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'a' },
      ],
    });
    await rig.run(HEARD_MS);

    expect([marksOf(rig, 'a', sent[0]), marksOf(rig, 'b', sent[1])]).toEqual([[2], [1]]);
    expect(since(rig, 'a', sent[0])[0].registers.size).toBe(25);
    expect(since(rig, 'b', sent[1])[0].registers.size).toBe(25);
    expect(rig.picture().decks.map((deck) => [deck.tag, deck.muted])).toEqual([
      [tagOf(2), false],
      [tagOf(1), true],
    ]);
    expect(since(rig, 'b', sent[1]).every((frame) => (frame.registers.get(24) ?? 0) === 0)).toBe(
      true,
    );
    rig.dispose();
  });

  it('onto a busy deck lets that deck’s own tune go', async () => {
    const rig = await playing('b');
    await rig.play('b', 2);
    const sent = [sentTo(rig, 'a'), sentTo(rig, 'b')];

    rig.mix({ kind: 'hand-over', moves: [{ from: 'a', to: 'b' }] });
    await rig.run(HEARD_MS);

    expect(since(rig, 'a', sent[0])).toEqual([]);
    expect(marksOf(rig, 'b', sent[1])).toEqual([1]);
    expect(rig.deck('b')).toMatchObject({ state: 'playing', tag: tagOf(1) });
    rig.dispose();
  });

  const move = [{ from: 'a', to: 'b' }];
  const swap = [...move, { from: 'b', to: 'a' }];

  it('tells a tune that has moved from the first frame on its new wire', async () => {
    const rig = await playing('b');
    await rig.play('b', 2);
    const sent = [sentTo(rig, 'a'), sentTo(rig, 'b')];

    rig.mix({ kind: 'hand-over', moves: swap });
    await rig.run(AHEAD_MS + 5);

    for (const [id, mark, from] of [
      ['a', 2, sent[0]],
      ['b', 1, sent[1]],
    ] as const) {
      const first = since(rig, id, from)[0];
      const heard = rig.heard(id, first.stampMs);
      expect(heard).toMatchObject({ tag: tagOf(mark) });
      expect(Math.floor(heard!.frame)).toBe(countOf(first));
      expect(rig.deck(id)).toMatchObject({ state: 'playing', tag: tagOf(mark) });
    }
    rig.dispose();
  });

  it.each([
    ['a move', move],
    ['a swap', swap],
  ])('is called off in %s when a sink throws as its tune comes off', async (_, moves) => {
    const rig = await playing('b');
    await rig.play('b', 2);
    rig.port('a').broken = true;
    const sent = sentTo(rig, 'b');
    const last = countOf(framesOf(rig.port('b')).pop()!)!;

    rig.mix({ kind: 'hand-over', moves });
    await rig.run(HEARD_MS);

    expect(rig.deck('a')).toMatchObject({
      state: 'failed',
      tag: tagOf(1),
      error: 'the port is gone',
    });
    expect(rig.deck('b')).toMatchObject({ state: 'playing', tag: tagOf(2) });
    const after = since(rig, 'b', sent);
    expect(after.length).toBeGreaterThan(3);
    expect(marksOf(rig, 'b', sent)).toEqual([2]);
    expect(after.map(countOf)).toEqual(calls(after.length, last + 1));
    expect(rig.heard('b')?.tag).toBe(tagOf(2));
    rig.dispose();
  });

  it('is refused whole when one deck cannot take its tune', async () => {
    const rig = await playing('b');
    await rig.play('b', 2);
    rig.dj.send({ kind: 'add-deck', deck: 'c' });
    const sent = [sentTo(rig, 'a'), sentTo(rig, 'b')];

    rig.mix({
      kind: 'hand-over',
      moves: [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'c' },
      ],
    });
    await rig.run(HEARD_MS);

    expect(rig.warnings).toEqual(['dj: refused hand-over: deck c has no output']);
    expect([marksOf(rig, 'a', sent[0]), marksOf(rig, 'b', sent[1])]).toEqual([[1], [2]]);
    expect(rig.picture().decks.map((deck) => deck.state)).toEqual(['playing', 'playing', 'empty']);
    rig.dispose();
  });
});

describe('outputs', () => {
  it.each([
    ['trading places', false],
    ['each taken off first', true],
  ])('given in one turn, %s, leave both wires playing', async (_, offFirst) => {
    const rig = await playing('b');
    await rig.play('b', 2);
    const sent = [sentTo(rig, 'a'), sentTo(rig, 'b')];
    const last = [
      countOf(framesOf(rig.port('a')).pop()!)!,
      countOf(framesOf(rig.port('b')).pop()!)!,
    ];

    if (offFirst) {
      rig.dj.setOutput('a', null);
      rig.dj.setOutput('b', null);
    }
    rig.dj.setOutput('a', rig.output('b'));
    rig.dj.setOutput('b', rig.output('a'));
    await rig.run(HEARD_MS);

    const [onB, onA] = [since(rig, 'b', sent[1]), since(rig, 'a', sent[0])];
    expect([markOf(onB[0]), onB[0].registers.size]).toEqual([1, 25]);
    expect([markOf(onA[0]), onA[0].registers.size]).toEqual([2, 25]);
    expect([marksOf(rig, 'a', sent[0]), marksOf(rig, 'b', sent[1])]).toEqual([[2], [1]]);
    expect(onB.map(countOf)).toEqual(calls(onB.length, last[0] + 1));
    expect(onA.map(countOf)).toEqual(calls(onA.length, last[1] + 1));
    expect(rig.picture().decks.map((deck) => deck.state)).toEqual(['playing', 'playing']);
    expect(rig.heard('a')?.tag).toBe(tagOf(1));
    expect(rig.warnings).toEqual([]);
    rig.dispose();
  });

  it('of one sink for two decks goes to the deck asked last, and stops the other', async () => {
    const rig = await playing('b');
    await rig.play('b', 2);
    const wire = rig.wire();

    rig.dj.setOutput('a', wire.output);
    rig.dj.setOutput('b', wire.output);
    await rig.run(HEARD_MS);

    expect([...new Set(framesOf(wire.port).map(markOf))]).toEqual([2]);
    expect(rig.deck('a')).toMatchObject({ state: 'stopped', tag: tagOf(1) });
    expect(rig.deck('a').held).not.toBeNull();
    expect(rig.deck('b').state).toBe('playing');
    expect(gateOpen(rig.port('a'))).toBe(false);
    rig.start(['a', 'here']);
    expect(rig.warnings.pop()).toBe('dj: refused start: deck a has no output');

    rig.dj.setOutput('a', rig.output('a'));
    rig.start(['a', 'here']);
    await rig.run(HEARD_MS);
    expect(rig.deck('a').state).toBe('playing');
    rig.dispose();
  });

  it('taken off a playing deck stops it, held', async () => {
    const rig = await playing();

    rig.dj.setOutput('a', null);
    await rig.run(100);

    expect(rig.deck('a')).toMatchObject({ state: 'stopped', tag: tagOf(1) });
    expect(gateOpen(rig.port('a'))).toBe(false);
    expect(rig.wake.running).toBe(false);
    rig.dispose();
  });

  it('with the same sink and another lookahead only retunes it', async () => {
    const rig = await playing();
    const sent = sentTo(rig, 'a');

    rig.dj.setOutput('a', { ...rig.output('a'), lookaheadMs: 45 });
    await rig.run(HEARD_MS);

    expect(
      rig
        .port('a')
        .wire()
        .filter((p) => p.kind !== 'frame').length,
    ).toBe(2);
    expect(marksOf(rig, 'a', sent)).toEqual([1]);
    expect(rig.deck('a').state).toBe('playing');
    rig.dispose();
  });
});

describe('many ways into a busy deck in one turn', () => {
  const turns: readonly (readonly [string, (rig: MixRig) => void, number | null, number | null])[] =
    [
      [
        'next, then top, three times',
        (rig) => {
          rig.start(['a', 'next']);
          rig.start(['a', 'top']);
          rig.start(['a', 'top']);
          rig.start(['a', 'top']);
        },
        3,
        2,
      ],
      [
        'next, then another deck’s tune handed over',
        (rig) => {
          rig.start(['a', 'next']);
          rig.mix({ kind: 'hand-over', moves: [{ from: 'b', to: 'a' }] });
        },
        2,
        null,
      ],
      [
        'a hand-over, then next',
        (rig) => {
          rig.mix({ kind: 'hand-over', moves: [{ from: 'b', to: 'a' }] });
          rig.start(['a', 'next']);
        },
        3,
        null,
      ],
      [
        'next, a swap and top',
        (rig) => {
          rig.start(['a', 'next']);
          rig.mix({
            kind: 'hand-over',
            moves: [
              { from: 'a', to: 'b' },
              { from: 'b', to: 'a' },
            ],
          });
          rig.start(['a', 'top']);
        },
        2,
        3,
      ],
      [
        'next, then its output taken away',
        (rig) => {
          rig.start(['a', 'next']);
          rig.dj.setOutput('a', null);
          rig.mix({ kind: 'mute', deck: 'b', on: false });
        },
        null,
        2,
      ],
      [
        'next, then eject',
        (rig) => {
          rig.start(['a', 'next']);
          rig.mix({ kind: 'eject', deck: 'a' });
        },
        null,
        2,
      ],
      [
        'next, stop and top',
        (rig) => {
          rig.start(['a', 'next']);
          rig.mix({ kind: 'stop', deck: 'a' });
          rig.start(['a', 'top']);
        },
        3,
        2,
      ],
      [
        'next, then the deck removed',
        (rig) => {
          rig.start(['a', 'next']);
          rig.dj.send({ kind: 'remove-deck', deck: 'a' });
        },
        null,
        2,
      ],
    ];

  it.each(turns)('%s leaves one tune on each wire', async (_, turn, onA, onB) => {
    const rig = await playing('b');
    await rig.play('b', 2);
    rig.ready('a', 3);
    await rig.settle();

    turn(rig);
    await rig.run(HEARD_MS);
    const sent = [sentTo(rig, 'a'), sentTo(rig, 'b')];
    await rig.run(HEARD_MS);

    for (const [id, mark, from] of [
      ['a', onA, sent[0]],
      ['b', onB, sent[1]],
    ] as const) {
      expect(marksOf(rig, id, from)).toEqual(mark === null ? [] : [mark]);
      const frames = since(rig, id, from);
      if (mark !== null) {
        expect(frames.map(countOf)).toEqual(calls(frames.length, countOf(frames[0])!));
      } else {
        expect(gateOpen(rig.port(id))).toBe(false);
      }
    }
    rig.dispose();
    expect([gateOpen(rig.port('a')), gateOpen(rig.port('b'))]).toEqual([false, false]);
  });
});

describe('one deck fails alone', () => {
  const IDS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

  async function eight(): Promise<MixRig> {
    const rig = new MixRig();
    rig.add(...IDS);
    rig.give(1, hanging(1, 30));
    for (const [i, id] of IDS.entries()) rig.ready(id, i + 1);
    await rig.settle();
    rig.start(...IDS.map((id) => [id, 'next'] as const));
    await rig.run(100);
    return rig;
  }

  function expectOthersWhole(rig: MixRig, failed: DeckId): void {
    for (const id of IDS.filter((other) => other !== failed)) {
      const frames = framesOf(rig.port(id));
      expect(frames.length).toBeGreaterThan(40);
      expect(frames.map(countOf)).toEqual(calls(frames.length, 1));
      expect(rig.deck(id).state).toBe('playing');
    }
    expect(rig.picture().decks.find((deck) => deck.deck === failed)?.state).toBe('failed');
  }

  it('when its tune stops returning', async () => {
    const rig = await eight();

    await rig.run(1000);

    expectOthersWhole(rig, 'a');
    expect(rig.deck('a').error).toMatch(/did not return/);
    expect(gateOpen(rig.port('a'))).toBe(false);
    expect(rig.port('a').wire().at(-1)?.kind).toBe('stop');
    expect(rig.heard('a')).toBeNull();
    rig.dispose();
  });

  it('when its sink throws', async () => {
    const rig = new MixRig();
    rig.add(...IDS);
    for (const [i, id] of IDS.entries()) rig.ready(id, i + 1);
    await rig.settle();
    rig.start(...IDS.map((id) => [id, 'next'] as const));
    await rig.run(100);

    rig.port('c').broken = true;
    await rig.run(1000);

    expectOthersWhole(rig, 'c');
    expect(rig.deck('c')).toMatchObject({ tag: tagOf(3), error: 'the port is gone', held: null });
    rig.port('c').broken = false;
    rig.ready('c', 9);
    await rig.settle();
    rig.start(['c', 'next']);
    await rig.run(HEARD_MS);
    expect(rig.deck('c')).toMatchObject({ state: 'playing', tag: tagOf(9), error: null });
    rig.dispose();
  });

  it('when its sink throws as it is told something', async () => {
    const rig = await playing('b');
    await rig.play('b', 2);
    rig.port('a').broken = true;

    rig.mix({ kind: 'pause', deck: 'a' });
    await rig.run(100);

    expect(rig.picture().decks.map((deck) => deck.state)).toEqual(['failed', 'playing']);
    rig.mix({ kind: 'eject', deck: 'a' });
    await rig.run(50);
    expect(rig.deck('a')).toMatchObject({ state: 'empty', error: null });
    rig.dispose();
  });
});

describe('a take-over that fails', () => {
  it('keeps the readied tune for the next start', async () => {
    const rig = await playing();
    rig.ready('a', 2);
    await rig.settle();
    rig.port('a').broken = true;
    rig.start(['a', 'next']);
    await rig.run(100);
    expect(rig.deck('a')).toMatchObject({ state: 'failed', next: { tag: tagOf(2) } });
    rig.port('a').broken = false;
    const sent = sentTo(rig, 'a');

    rig.start(['a', 'next']);
    await rig.run(HEARD_MS);

    expect(rig.deck('a')).toMatchObject({ state: 'playing', tag: tagOf(2), next: null });
    expect(marksOf(rig, 'a', sent)).toEqual([2]);
    rig.dispose();
  });
});

describe('a disposed desk', () => {
  it('leaves nothing on a wire to sound after it', async () => {
    const rig = await playing('b');
    await rig.play('b', 2);
    const sent = [sentTo(rig, 'a'), sentTo(rig, 'b')];

    rig.dispose();
    rig.time.ms += 500;

    expect([since(rig, 'a', sent[0]), since(rig, 'b', sent[1])]).toEqual([[], []]);
    expect([gateOpen(rig.port('a')), gateOpen(rig.port('b'))]).toEqual([false, false]);
    expect(rig.wake.running).toBe(false);
  });
});

describe('a desk without loop images', () => {
  it('plays and takes over with the smaller restore points', async () => {
    const rig = new MixRig({ loops: false });
    rig.add('a');
    await rig.play('a', 1);
    rig.dj.send({ kind: 'describe', deck: 'a' });
    rig.ready('a', 2);
    await rig.settle();
    rig.start(['a', 'next']);
    await rig.run(HEARD_MS);

    expect(rig.deck('a')).toMatchObject({ state: 'playing', tag: tagOf(2) });
    expect(rig.warnings).toEqual([]);
    rig.dispose();
  });
});

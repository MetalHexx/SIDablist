import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { EngineLog } from '../ports/log.js';
import { recordFromTune } from '../registers/__fixtures__/record-from-tune.js';
import type { SidFrame } from '../registers/sid-frame.js';
import { SID_REGISTER_COUNT, VOICE_CONTROL_REGISTERS } from '../registers/sid-constants.js';
import type { ReplayRequest, ReplayResponse, ReplayRunner } from '../replay/replay-runner.js';
import { replayToFrame, type ReplayResult } from '../replay/replay-to-frame.js';
import type { SidFile } from '../sid/sid-file.model.js';
import type { ActiveLoop } from '../timeline/active-loop.js';
import { FakeClock } from '../testing/fake-clock.js';
import { FakeSink } from '../testing/fake-sink.js';
import { frames, milliseconds } from '../units.js';
import { createSidPlayer } from './create-sid-player.js';
import { createDeliveryBatch } from './delivery-history.js';
import type { SidPlayer, TuneStart } from './sid-player.js';

const RTS = 0x60;
const INTERVAL_MS = 19.95;

const warn = vi.fn<(message: string) => void>();
const log: EngineLog = { warn, error: () => undefined };

function tune(
  play: readonly number[],
  init: readonly number[] = [RTS],
  { songs = 1, speedFlags = 0 } = {},
): SidFile {
  const data = new Uint8Array(0x10 + play.length);
  data.set(init, 0);
  data.set(play, 0x10);
  return {
    format: 'PSID',
    version: 2,
    loadAddress: 0x1000,
    initAddress: 0x1000,
    playAddress: 0x1010,
    songs,
    startSong: 1,
    speedFlags,
    name: '',
    author: '',
    released: '',
    clock: 'pal',
    chips: [{ address: 0xd400, model: 'unknown' }],
    fm: false,
    panning: { layout: 'standard', mode: 'direct' },
    songLengthsMs: null,
    musPlayer: false,
    data,
  };
}

/** INC $FB; LDA $FB; STA $D400 */
const COUNT_TO_FREQUENCY = [0xe6, 0xfb, 0xa5, 0xfb, 0x8d, 0x00, 0xd4];

/** A counter rides out on frequency, filter and volume while every voice's control is rewritten. */
const chordTune = (): SidFile =>
  tune([
    ...COUNT_TO_FREQUENCY,
    ...[0x8d, 0x01, 0xd4, 0x8d, 0x07, 0xd4, 0x8d, 0x0e, 0xd4],
    ...[0x8d, 0x16, 0xd4, 0x29, 0x0f, 0x8d, 0x18, 0xd4],
    ...[0xa9, 0x41, 0x8d, 0x04, 0xd4, 0x8d, 0x0b, 0xd4, 0x8d, 0x12, 0xd4],
    RTS,
  ]);

/** init programs CIA 1 timer A for two play calls a frame. */
const multispeedTune = (): SidFile =>
  tune(
    [...COUNT_TO_FREQUENCY, RTS],
    [0xa9, 0x63, 0x8d, 0x04, 0xdc, 0xa9, 0x26, 0x8d, 0x05, 0xdc, RTS],
    { speedFlags: 1 },
  );

/** Plays at once a frame until the thirty-second call, which programs CIA 1 timer A for two. */
const rateChangeTune = (): SidFile =>
  tune(
    [
      ...COUNT_TO_FREQUENCY,
      ...[0xc9, 0x20, 0xd0, 0x0a], // CMP #$20; BNE past the four writes below
      ...[0xa9, 0x63, 0x8d, 0x04, 0xdc, 0xa9, 0x26, 0x8d, 0x05, 0xdc],
      RTS,
    ],
    [RTS],
    { speedFlags: 1 },
  );

/** init sets the volume and opens voice 0's gate; play never touches either again. */
const setUpTune = (): SidFile =>
  tune([...COUNT_TO_FREQUENCY, RTS], [0xa9, 0x0f, 0x8d, 0x18, 0xd4, 0x8d, 0x04, 0xd4, RTS]);

/** init keeps the song number, which play writes to the volume register. */
const subtuneTune = (): SidFile =>
  tune([...COUNT_TO_FREQUENCY, 0xa5, 0xfc, 0x8d, 0x18, 0xd4, RTS], [0x85, 0xfc, RTS], {
    songs: 3,
  });

/** init jumps to itself, so running it logs that it ran out of cycles. */
const endlessInitTune = (): SidFile => tune([...COUNT_TO_FREQUENCY, RTS], [0x4c, 0x00, 0x10]);

/** The play routine returns until call number `call`, which never does. */
const runawayFrom = (call: number): SidFile =>
  tune([0xe6, 0xfb, 0xa5, 0xfb, 0xc9, call, 0x90, 0x03, 0x4c, 0x18, 0x10, RTS]);

const imageAt = (file: SidFile, frame = 0, subtune = 1): ReplayResult =>
  replayToFrame(file, subtune, frames(frame), [false, false, false]);

const startFor = (file: SidFile, subtune = 1): TuneStart => ({
  subtune,
  image: imageAt(file, 0, subtune),
});

/** Answers each request against the real replay; `held`, it keeps the answers until `release`. */
class Replayer implements ReplayRunner {
  held = false;
  readonly requests: ReplayRequest[] = [];
  private readonly waiting: (() => void)[] = [];

  run(request: ReplayRequest): Promise<ReplayResponse> {
    this.requests.push(request);
    const answer = (): ReplayResponse => ({
      id: request.id,
      ok: true,
      result: replayToFrame(
        request.file,
        request.subtune,
        request.targetFrame,
        request.mutes,
        request.start,
      ),
    });
    if (!this.held) return Promise.resolve(answer());
    return new Promise((resolve) => this.waiting.push(() => resolve(answer())));
  }

  release(): void {
    for (const resolve of this.waiting.splice(0)) resolve();
  }

  dispose(): void {
    // nothing is held open
  }
}

class Rig {
  readonly sink = new FakeSink();
  readonly clock = new FakeClock();
  readonly replay = new Replayer();
  readonly player: SidPlayer;
  private ticks = 0;

  constructor(file: SidFile, start?: TuneStart) {
    this.player = createSidPlayer({
      sink: this.sink,
      clock: this.clock,
      replayRunner: this.replay,
      time: { now: () => milliseconds(0) },
      log,
    });
    this.player.loadTune(file, start);
  }

  static async playing(file: SidFile, start?: TuneStart): Promise<Rig> {
    const rig = new Rig(file, start);
    await rig.player.play();
    return rig;
  }

  run(count: number): void {
    for (let index = 0; index < count; index++) {
      this.clock.tick(milliseconds(++this.ticks * INTERVAL_MS));
    }
  }

  get sent(): number {
    return this.sink.deliveredFrames.length + this.sink.deliveredNowFrames.length;
  }

  registers(): { readonly written: number[]; readonly sent: number[] } {
    const written = new Uint8Array(SID_REGISTER_COUNT);
    const sent = new Uint8Array(SID_REGISTER_COUNT);
    this.player.readRegisters(written, sent);
    return { written: Array.from(written), sent: Array.from(sent) };
  }
}

const writesOf = (frame: SidFrame): [number, number][] =>
  Array.from({ length: frame.count }, (_, index): [number, number] => [
    frame.registers[index],
    frame.values[index],
  ]);

const delivered = (rig: Rig, from = 0) =>
  rig.sink.deliveredFrames.slice(from).map((entry) => ({
    frameNumber: entry.frameNumber,
    dueAtMs: entry.dueAtMs,
    writes: writesOf(entry.frame),
  }));

/** The chip after each delivery, for a comparison the order of a frame's writes does not enter. */
function chipAfterEach(rig: Rig) {
  const chip = new Array<number>(SID_REGISTER_COUNT).fill(0);
  return delivered(rig).map(({ frameNumber, dueAtMs, writes }) => {
    for (const [register, value] of writes) chip[register] = value;
    return { frameNumber, dueAtMs, chip: chip.slice() };
  });
}

const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Ticks both players on and holds `b` to what `a` does, a tick at a time. The first frame `b` sends
 *  may carry every register, so writes are compared from the one after it. */
function expectSamePlayFrom(a: Rig, b: Rig, ticks = 40): void {
  const fromA = a.sink.deliveredFrames.length;
  const fromB = b.sink.deliveredFrames.length;
  for (let tick = 0; tick < ticks; tick++) {
    a.run(1);
    b.run(1);
    expect(b.player.getPosition()).toBe(a.player.getPosition());
    expect(b.player.getLapPhase()).toBe(a.player.getLapPhase());
    expect(b.registers()).toEqual(a.registers());
  }
  const sentByA = a.sink.deliveredFrames.slice(fromA);
  const sentByB = b.sink.deliveredFrames.slice(fromB);
  expect(sentByB.map((entry) => entry.frameNumber)).toEqual(
    sentByA.map((entry) => entry.frameNumber),
  );
  expect(sentByB.slice(1).map((entry) => writesOf(entry.frame))).toEqual(
    sentByA.slice(1).map((entry) => writesOf(entry.frame)),
  );
}

const LOOP = { startFrame: frames(10), endFrame: frames(26) };
const FRACTIONAL_LOOP = { startFrame: frames(10), endFrame: frames(21.5), lapPhase: 0.25 };
const TRACK = { loopStartFrame: frames(10), loopPeriodFrames: frames(20), endedAtFrame: null };

beforeEach(() => {
  warn.mockClear();
});

describe('loading a tune from an image', () => {
  const playStopPlay = async (rig: Rig): Promise<void> => {
    await rig.player.play();
    rig.run(12);
    rig.player.stop();
    await rig.player.play();
    rig.run(12);
  };

  it.each([
    ['one call a frame', chordTune()],
    ['multispeed', multispeedTune()],
  ])('sends what a player that ran the init sends, %s', async (_, file) => {
    const ran = new Rig(file);
    const loaded = new Rig(file, startFor(file));

    await playStopPlay(ran);
    await playStopPlay(loaded);

    expect(delivered(loaded)).toEqual(delivered(ran));
    expect(loaded.sink.deliveredNowFrames).toEqual(ran.sink.deliveredNowFrames);
    expect(loaded.clock.stats.nominalIntervalUs).toBe(ran.clock.stats.nominalIntervalUs);
    expect(loaded.player.getSnapshot()).toEqual(ran.player.getSnapshot());
  });

  it('puts the same chip state on the wire for an init that writes the chip', async () => {
    const file = setUpTune();
    const ran = new Rig(file);
    const loaded = new Rig(file, startFor(file));

    await playStopPlay(ran);
    await playStopPlay(loaded);

    expect(chipAfterEach(loaded)).toEqual(chipAfterEach(ran));
  });

  it('loads the subtune the start names, running init only for another one', async () => {
    const file = subtuneTune();
    const rig = await Rig.playing(file, startFor(file, 2));
    const volume = (): number => rig.registers().written[0x18];

    expect(rig.player.getSnapshot().tune?.subtune).toBe(2);
    rig.run(1);
    expect(volume()).toBe(1);

    rig.player.selectSubtune(3);
    rig.run(1);
    expect(volume()).toBe(2);

    rig.player.selectSubtune(2);
    expect(rig.player.getPosition()).toBe(0);
    rig.run(1);
    expect(volume()).toBe(1);
  });

  it('never runs that subtune’s init, until a load without a start', async () => {
    const file = endlessInitTune();
    const rig = new Rig(file, startFor(file));

    await rig.player.play();
    rig.run(5);
    rig.player.stop();
    await rig.player.play();
    rig.run(5);
    expect(warn).not.toHaveBeenCalled();

    rig.player.loadTune(file);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/ran out of cycles/));
  });

  describe('with an image held at the track loop’s start', () => {
    const file = chordTune();
    const held = (): TuneStart => ({ ...startFor(file), held: [imageAt(file, 10)] });

    it('laps the track from it, asking the runner for nothing', async () => {
      const replayed = new Rig(file);
      const loaded = new Rig(file, held());
      for (const rig of [replayed, loaded]) {
        rig.player.setTrackStructure(TRACK);
        rig.player.setRepeatTrack(true);
        await settle();
        await rig.player.play();
        rig.run(80);
      }

      expect(replayed.replay.requests.length).toBeGreaterThan(0);
      expect(loaded.replay.requests).toEqual([]);
      expect(delivered(loaded)).toEqual(delivered(replayed));
    });

    it('has it at once, before anything is awaited', () => {
      const rig = new Rig(file, held());
      rig.player.setTrackStructure(TRACK);

      expect(rig.player.holdsImageAt(frames(10))).toBe(true);
    });

    it('serves a loop set at that frame', async () => {
      const rig = new Rig(file, held());
      rig.player.setActiveLoop(LOOP);
      await settle();

      expect(rig.replay.requests).toEqual([]);
    });
  });

  describe('with an image held at a running loop’s start', () => {
    const file = chordTune();
    const held = (): TuneStart => ({ ...startFor(file), held: [imageAt(file, 10)] });
    const OTHER_LOOP = { startFrame: frames(40), endFrame: frames(56) };

    it.each<[string, (player: SidPlayer) => void]>([
      ['set', (player) => player.setActiveLoop(LOOP)],
      [
        'kept through a new track structure',
        (player) => {
          player.setActiveLoop(LOOP);
          player.setTrackStructure({ ...TRACK, loopStartFrame: frames(40) });
        },
      ],
      [
        'named by a loop change',
        (player) => {
          player.setActiveLoop(OTHER_LOOP);
          expect(player.changeLoopAt(frames(56), LOOP)).toBe(true);
        },
      ],
    ])('has it at once for a loop %s', (_, arm) => {
      const rig = new Rig(file, held());

      arm(rig.player);

      expect(rig.player.holdsImageAt(frames(10))).toBe(true);
    });

    it('has it at once for a loop set ahead of the playhead in live play', async () => {
      const rig = await Rig.playing(file, held());

      rig.player.setActiveLoop(LOOP);

      expect(rig.player.holdsImageAt(frames(10))).toBe(true);
    });
  });
});

describe('running silently', () => {
  /** Both play under `loop`; one then plays `count` frames, the other one frame and runs the rest
   *  silently. */
  async function ranAndRanSilently(
    file: SidFile,
    loop: ActiveLoop,
    count: number,
  ): Promise<{ a: Rig; b: Rig }> {
    const a = await Rig.playing(file);
    const b = await Rig.playing(file);
    a.player.setActiveLoop(loop);
    b.player.setActiveLoop(loop);
    a.run(count);
    b.run(1);
    const sent = b.sent;

    expect(b.player.runSilently(count - 1)).toBe(count - 1);
    expect(b.sent).toBe(sent);
    return { a, b };
  }

  it.each([
    ['inside the first lap', LOOP, 8],
    ['ending on a wrap, its gate-off owed', LOOP, 25],
    ['across a lap', LOOP, 40],
    ['across several laps', LOOP, 100],
    ['across laps that are not whole frames', FRACTIONAL_LOOP, 90],
  ])('matches having played the frames: %s', async (_, loop, count) => {
    const { a, b } = await ranAndRanSilently(chordTune(), loop, count);

    expect(b.player.getPosition()).toBe(a.player.getPosition());
    expectSamePlayFrom(a, b);
  });

  it('matches on a multispeed tune', async () => {
    const { a, b } = await ranAndRanSilently(multispeedTune(), LOOP, 60);

    expectSamePlayFrom(a, b);
  });

  it('re-times the clock when the tune changes its rate', async () => {
    const { a, b } = await ranAndRanSilently(rateChangeTune(), null, 40);

    expect(b.clock.stats.nominalIntervalUs).toBe(a.clock.stats.nominalIntervalUs);
    expectSamePlayFrom(a, b);
  });

  it.each(['stopped', 'paused'])('carries on from where it got to on a %s player', async (from) => {
    const file = chordTune();
    const a = await Rig.playing(file);
    const b = new Rig(file);
    a.player.setActiveLoop(LOOP);
    if (from === 'paused') {
      await b.player.play();
      b.player.pause();
    }
    b.player.setActiveLoop(LOOP);
    await settle();
    const sent = b.sent;

    expect(b.player.runSilently(40)).toBe(40);
    expect(b.sent).toBe(sent);
    expect(b.player.getSnapshot().transport).toBe('paused');

    a.run(40);
    await b.player.play();
    expectSamePlayFrom(a, b);
  });

  it('takes a queued hand-off', async () => {
    const file = chordTune();
    const a = await Rig.playing(file);
    const b = await Rig.playing(file);
    for (const rig of [a, b]) {
      rig.player.setActiveLoop(LOOP);
      rig.player.queueJump({ startFrame: frames(60), endFrame: frames(80) });
    }
    await settle();

    a.run(50);
    b.player.runSilently(50);

    expect(b.player.getSnapshot().tune?.handOffs).toBe(1);
    expectSamePlayFrom(a, b);
  });

  it('stops short at the track’s end, ending the track', async () => {
    const rig = await Rig.playing(chordTune());
    rig.player.setTrackStructure({
      loopStartFrame: null,
      loopPeriodFrames: null,
      endedAtFrame: frames(20),
    });

    expect(rig.player.runSilently(100)).toBe(20);
    expect(rig.player.getSnapshot().transport).toBe('ended');
    expect(rig.sink.endCallCount).toBe(1);
    expect(rig.player.runSilently(5)).toBe(0);
  });

  it('puts a lap with no image on the record, as a tick does', async () => {
    const file = chordTune();
    const a = await Rig.playing(file);
    const b = await Rig.playing(file);
    for (const rig of [a, b]) {
      rig.player.setRegisterRecord(recordFromTune(file, 1, 500));
      rig.run(300);
      // No image for a start this far back, and none on its way.
      rig.replay.held = true;
      rig.player.setActiveLoop({ startFrame: frames(100), endFrame: frames(310) });
    }

    a.run(30);
    expect(b.player.runSilently(30)).toBe(30);

    expect(b.player.getSnapshot().tempo.varispeed).toBe(true);
    expectSamePlayFrom(a, b);
  });

  it('sends every register next, with a gate-off ahead of it only when released', async () => {
    const released = await Rig.playing(chordTune());
    const kept = await Rig.playing(chordTune());
    for (const rig of [released, kept]) rig.run(5);
    released.player.runSilently(3, { release: true });
    kept.player.runSilently(3);

    released.run(1);
    kept.run(1);

    const [gateOff] = delivered(released, 5);
    expect(gateOff.writes).toEqual(VOICE_CONTROL_REGISTERS.map((register) => [register, 0]));
    expect(released.player.getPosition()).toBe(8);
    expect(delivered(kept, 5)[0].writes).toHaveLength(SID_REGISTER_COUNT);

    released.run(1);
    expect(delivered(released, 6)[0].writes).toHaveLength(SID_REGISTER_COUNT);
  });

  it('leaves the shadow where it is and restarts the delivery history', async () => {
    const rig = await Rig.playing(chordTune());
    rig.player.keepDeliveries(16);
    rig.run(4);
    rig.player.startShadow(null);
    const batch = createDeliveryBatch(16);
    rig.player.drainDeliveries(batch);

    rig.player.runSilently(10);
    rig.player.drainDeliveries(batch);

    expect(rig.player.getShadowPosition()).toBe(4);
    expect(batch.restarted).toBe(true);
    expect(batch.count).toBe(0);
  });

  it('fails as a tick does when the play routine does not return', async () => {
    const rig = await Rig.playing(runawayFrom(6));

    expect(rig.player.runSilently(20)).toBe(5);

    expect(rig.player.getSnapshot().transport).toBe('error');
    expect(rig.player.getSnapshot().error).toMatch(/did not return/);
    expect(() => rig.run(1)).toThrow();
  });

  it('does nothing while a rate source drives the playhead', async () => {
    const file = chordTune();
    const rig = await Rig.playing(file);
    rig.player.setRegisterRecord(recordFromTune(file, 1, 100));
    rig.run(5);
    const source = vi.fn(() => 1);
    rig.player.enterVarispeed(source);

    expect(rig.player.runSilently(10)).toBe(0);

    expect(rig.player.getPosition()).toBe(5);
    expect(source).not.toHaveBeenCalled();
  });

  it('reports what the last play call cost', () => {
    const file = chordTune();
    const rig = new Rig(file, startFor(file));
    expect(rig.player.lastCallCycles).toBe(0);

    rig.player.runSilently(1);
    expect(rig.player.lastCallCycles).toBeGreaterThan(0);

    rig.player.loadTune(file);
    expect(rig.player.lastCallCycles).toBe(0);
  });
});

describe('placing a player at an image', () => {
  const file = chordTune();

  async function pausedAtFive(): Promise<Rig> {
    const rig = await Rig.playing(file);
    rig.run(5);
    rig.player.pause();
    return rig;
  }

  it('plays on as a seek there does, having sent nothing', async () => {
    const sought = await pausedAtFive();
    const placed = await pausedAtFive();
    await sought.player.seek(frames(60));
    const sent = placed.sent;

    expect(placed.player.placeAt(imageAt(file, 60))).toBe(true);

    expect(placed.sent).toBe(sent);
    expect(placed.player.getPosition()).toBe(60);
    expect(placed.player.getSnapshot().transport).toBe('paused');
    for (const rig of [sought, placed]) {
      await rig.player.play();
      rig.run(10);
    }
    expect(delivered(placed, 5)).toEqual(delivered(sought, 5));
  });

  it('leaves a stopped player paused there', async () => {
    const rig = new Rig(file);
    rig.player.placeAt(imageAt(file, 60));
    await rig.player.play();
    rig.run(1);

    expect(rig.player.getPosition()).toBe(61);
  });

  it('drops a jump still being replayed', async () => {
    const rig = await pausedAtFive();
    rig.replay.held = true;
    const jump = rig.player.seek(frames(80));

    rig.player.placeAt(imageAt(file, 60));
    rig.replay.release();
    await jump;

    expect(rig.player.getPosition()).toBe(60);
  });

  it('refuses while playing or in varispeed, changing nothing', async () => {
    const rig = await Rig.playing(file);
    rig.run(5);
    const registers = rig.registers();

    expect(rig.player.placeAt(imageAt(file, 60))).toBe(false);
    expect(rig.player.getPosition()).toBe(5);
    expect(rig.registers()).toEqual(registers);

    rig.player.setRegisterRecord(recordFromTune(file, 1, 100));
    rig.player.pause();
    rig.player.enterVarispeed(() => 0);
    expect(rig.player.placeAt(imageAt(file, 60))).toBe(false);
    expect(rig.player.getPosition()).toBe(5);
  });
});

describe('resending the registers', () => {
  it('is part of a saved state', async () => {
    const rig = await Rig.playing(chordTune());
    rig.run(5);
    const state = rig.player.createSavedState();
    const nextFrameLength = (): number => {
      rig.player.restoreState(state);
      rig.run(1);
      return rig.sink.deliveredFrames.at(-1)!.frame.count;
    };

    rig.player.saveState(state);
    rig.player.resendRegisters();
    expect(nextFrameLength()).toBeLessThan(SID_REGISTER_COUNT);

    rig.player.resendRegisters();
    rig.player.saveState(state);
    rig.run(1);
    expect(nextFrameLength()).toBe(SID_REGISTER_COUNT);
  });

  it('keeps the gate-off a silent run of a paused player owes, until a jump', async () => {
    const rig = await Rig.playing(chordTune());
    rig.player.setActiveLoop(LOOP);
    rig.run(1);
    rig.player.pause();
    rig.player.runSilently(24);
    const owed = (): number => rig.player.getStats().resync.inFlightDepth;
    expect(owed()).toBe(1);

    const state = rig.player.createSavedState();
    rig.player.saveState(state);
    rig.player.placeAt(imageAt(chordTune(), 3));
    expect(owed()).toBe(0);

    rig.player.restoreState(state);
    expect(owed()).toBe(1);
    await rig.player.seek(frames(3));
    await settle();
    expect(owed()).toBe(0);
  });
});

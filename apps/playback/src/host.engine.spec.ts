import {
  DEVICE_BUSY,
  STOPPED_PLAYER,
  TUNE_NOT_FOUND,
  connectEngineClient,
  createAppCore,
  createEngineClient,
  type AppCore,
  type Device,
  type EngineDeck,
  type EngineProgress,
  type PlaybackInbound,
  type PlaybackOutbound,
  type PlayerState,
  type StorageInbound,
  type StorageOutbound,
  type TuneSelection,
  type TuneStoreReply,
  type TuneStoreRequest,
} from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import { ASID_MSG_SID_DATA, ASID_MSG_STOP } from '@sidablist/asid';
import type { TuneIndexRecord } from '@sidablist/analysis';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DECLINE_FM,
  FOERKLAEDD_GUD_7SID,
  MASTER_AND_SERVANT,
  sidBytes,
} from './__fixtures__/sids.js';
import { createPlaybackHost, type PlaybackHost } from './host.js';
import { REPORT_TICK_MS } from './reports.js';
import { beatTune, type BeatTune } from './testing/beat-tune.js';
import {
  aDevice,
  aWorkPool,
  DoubleMidi,
  FakeTime,
  ManualTimers,
  ManualWake,
  settle,
} from './testing/doubles.js';
import { aDeck, clipOf } from './testing/engine-rig.js';
import { LOOKAHEAD_MS, SCHEDULE_AHEAD_MS } from './timing/ahead.js';

/**
 * The engine behind the host's link: the real decks, ASID sinks and worker threads over a double
 * MIDI system, a fake clock, and a storage end of the link pair that serves the tunes. The Developer
 * player is the app core's own, so that its states come the whole way. A first play waits on a real
 * scan on a worker, so these specs poll in real time.
 */

const WAKE_STEP_MS = 10;
const SCAN_TIMEOUT_MS = 60_000;
const SLOW_MS = 90_000;

const a = beatTune({ mark: 11, beatFrames: 24, firstBeat: 6, beats: 8 });
const b = beatTune({ mark: 22, beatFrames: 25, firstBeat: 3, beats: 8 });

const TUNES: Readonly<Record<string, Uint8Array>> = {
  master: sidBytes(MASTER_AND_SERVANT),
  seven: sidBytes(FOERKLAEDD_GUD_7SID),
  fm: sidBytes(DECLINE_FM),
  [a.key.sidHash]: a.bytes,
  [b.key.sidHash]: b.bytes,
};

const DEVICES: readonly Device[] = [
  aDevice(),
  aDevice({ id: 'dev-2', output: 'Out 2', name: 'Second' }),
];

const selectionOf = (sidHash: string): TuneSelection => ({
  sidHash,
  subtune: 1,
  startSubtune: 1,
  title: sidHash,
  fileTitle: sidHash,
  fileName: `${sidHash}.sid`,
  subtunes: 1,
  sids: 1,
  fm: false,
  readable: true,
});

interface RigOptions {
  readonly devices?: readonly Device[];
  /** The tunes storage has the bytes of. */
  readonly held?: readonly string[];
  /** The scan records storage starts with. */
  readonly records?: readonly TuneIndexRecord[];
}

async function aRig(options: RigOptions = {}) {
  const { devices = DEVICES, held = Object.keys(TUNES) } = options;
  const time = new FakeTime();
  const wake = new ManualWake();
  const engineWake = new ManualWake();
  const timers = new ManualTimers();
  const midi = new DoubleMidi(time, ['TeensyROM', 'Out 2']);
  const warnings: string[] = [];
  const errors: string[] = [];
  const stalls: number[] = [];
  const host: PlaybackHost = createPlaybackHost({
    midi,
    time,
    wake,
    engineWake,
    timers,
    cpuUsage: () => ({ user: 0, system: 0 }),
    log: { warn: (m) => void warnings.push(m), error: (m) => void errors.push(m) },
    work: aWorkPool(),
    stall: (ms) => {
      stalls.push(ms);
      time.ms += ms;
    },
  });

  const [hostEnd, storage] = createLinkPair<TuneStoreReply, TuneStoreRequest>();
  const requests: TuneStoreRequest[] = [];
  const records = new Map<string, TuneIndexRecord>(
    (options.records ?? [a.record, b.record]).map((record) => [
      `${record.sidHash}:${record.subtune}`,
      record,
    ]),
  );
  storage.onMessage((request) => {
    requests.push(request);
    switch (request.kind) {
      case 'get-bytes':
        storage.send({
          kind: 'bytes',
          id: request.id,
          bytes: held.includes(request.sidHash) ? (TUNES[request.sidHash] ?? null) : null,
        });
        break;
      case 'get-index':
        storage.send({
          kind: 'index',
          id: request.id,
          record: records.get(`${request.sidHash}:${request.subtune}`) ?? null,
        });
        break;
      case 'put-index':
        records.set(`${request.record.sidHash}:${request.record.subtune}`, request.record);
        storage.send({ kind: 'stored', id: request.id });
        break;
    }
  });
  host.connectStorage(hostEnd);

  /** A new link to the host: its far end, and what has arrived there. */
  function link() {
    const [playbackEnd, ui] = createLinkPair<PlaybackInbound, PlaybackOutbound>();
    const received: PlaybackOutbound[] = [];
    ui.onMessage((message) => received.push(message));
    host.connect(playbackEnd);
    const seen = <K extends PlaybackOutbound['kind']>(kind: K) =>
      received.filter((m): m is Extract<PlaybackOutbound, { kind: K }> => m.kind === kind);
    return { ui, received, seen };
  }

  /** Moves fake time on, waking both desks and ticking the reports every 10 ms. */
  async function run(ms: number): Promise<void> {
    await settle();
    for (let elapsed = 0; elapsed < ms; elapsed += WAKE_STEP_MS) {
      time.ms += WAKE_STEP_MS;
      engineWake.fire();
      wake.fire();
      timers.fire(REPORT_TICK_MS);
      await new Promise((resolve) => setImmediate(resolve));
    }
    await settle();
  }

  async function until(done: () => boolean, what: string): Promise<void> {
    const deadline = performance.now() + SCAN_TIMEOUT_MS;
    while (!done()) {
      if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
      await run(WAKE_STEP_MS);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  return {
    host,
    time,
    engineWake,
    timers,
    midi,
    warnings,
    errors,
    stalls,
    requests,
    records,
    devices,
    link,
    run,
    until,
    puts: () => requests.filter((m) => m.kind === 'put-index'),
    sidData: (output = 'TeensyROM') =>
      midi.portsOn(output).flatMap((port) => port.packets(ASID_MSG_SID_DATA)).length,
  };
}

type Rig = Awaited<ReturnType<typeof aRig>>;

const rigs: Rig[] = [];

afterEach(async () => {
  for (const rig of rigs.splice(0)) await rig.host.dispose();
});

async function rig(options?: RigOptions): Promise<Rig> {
  const made = await aRig(options);
  rigs.push(made);
  return made;
}

/** The app core over a rig, its devices loaded from its own storage. */
async function withPlayer(options?: RigOptions) {
  const r = await rig(options);
  let ids = 0;
  const core: AppCore = createAppCore({
    newId: () => `id-${++ids}`,
    timers: { setTimeout: () => 0, clearTimeout: () => undefined },
  });
  const [coreEnd, storage] = createLinkPair<StorageOutbound, StorageInbound>();
  storage.onMessage((message) => {
    if (message.kind === 'load') {
      storage.send({ kind: 'loaded', id: message.id, snapshot: { devices: r.devices } });
    } else if (message.kind === 'save') storage.send({ kind: 'saved', id: message.id });
  });
  await core.attachStorage(coreEnd);
  const page = r.link();
  core.attachPlayback(page.ui);
  await r.until(
    () => r.devices.every((device) => core.getSnapshot().states[device.id] === 'available'),
    'the devices',
  );

  /** Every state the player took, oldest first. */
  const states: PlayerState[] = [];
  core.subscribe(() => {
    const { player } = core.getSnapshot();
    if (player !== (states.at(-1) ?? STOPPED_PLAYER)) states.push(player);
  });
  const player = () => core.getSnapshot().player;

  return {
    ...r,
    core,
    page,
    states,
    player,
    play(sidHash: string): void {
      core.select(selectionOf(sidHash));
      core.play();
    },
    async playing(sidHash: string): Promise<void> {
      await r.until(
        () => player().status === 'playing' && player().sidHash === sidHash,
        `${sidHash} to play`,
      );
    },
    async failed(sidHash: string): Promise<PlayerState> {
      await r.until(
        () => player().status === 'failed' && player().sidHash === sidHash,
        `${sidHash} to fail`,
      );
      return player();
    },
  };
}

describe('playback host: the Developer player', () => {
  it(
    'plays a tune never scanned: a scan on a worker, stored over storage, then playing',
    async () => {
      const r = await withPlayer();
      r.play('master');
      await r.playing('master');

      expect(r.states.map((s) => s.status)).toEqual(['starting', 'playing']);
      expect(r.player()).toEqual({
        status: 'playing',
        sidHash: 'master',
        subtune: 1,
        device: 'dev-1',
        reason: null,
      });
      expect(r.puts()).toHaveLength(1);
      expect(r.records.get('master:1')).toMatchObject({ sidHash: 'master', subtune: 1 });
      await r.run(500);
      expect(r.sidData()).toBeGreaterThan(10);
    },
    SLOW_MS,
  );

  it(
    'plays it again with no scan, and so does a playback that finds the record in storage',
    async () => {
      const first = await withPlayer();
      first.play('master');
      await first.playing('master');
      first.core.stopPlayer();
      await first.until(() => first.player().status === 'stopped', 'the stop');
      const sent = first.sidData();

      first.play('master');
      await first.playing('master');
      await first.run(300);
      expect(first.puts()).toHaveLength(1);
      expect(first.sidData()).toBeGreaterThan(sent + 5);

      const next = await withPlayer({ records: [...first.records.values()] });
      next.play('master');
      await next.playing('master');
      expect(next.puts()).toEqual([]);
    },
    SLOW_MS,
  );

  it(
    'stops on request: the device told to stop, and the report tick gone',
    async () => {
      const r = await withPlayer();
      r.play('master');
      await r.playing('master');
      await r.run(300);
      expect(r.page.seen('activity').length).toBeGreaterThan(0);

      r.core.stopPlayer();
      await r.run(1500);
      expect(r.player()).toEqual(STOPPED_PLAYER);
      expect(r.midi.portsOn('TeensyROM')[0].packets(ASID_MSG_STOP).length).toBeGreaterThan(0);
      expect(r.timers.running(REPORT_TICK_MS)).toBe(0);
      expect(r.engineWake.periodUs).toBeNull();
    },
    SLOW_MS,
  );

  it(
    'silences every deck as the host goes',
    async () => {
      const r = await withPlayer();
      r.play('master');
      await r.playing('master');
      await r.run(200);
      const port = r.midi.portsOn('TeensyROM')[0];
      expect(port.packets(ASID_MSG_STOP)).toHaveLength(0);
      await r.host.dispose();
      expect(port.packets(ASID_MSG_STOP).length).toBeGreaterThan(0);
    },
    SLOW_MS,
  );

  it(
    'injects a late frame while it plays, and ignores the request when nothing does',
    async () => {
      const r = await withPlayer();
      r.page.ui.send({ kind: 'inject-late-frame' });
      await r.run(50);
      expect(r.stalls).toEqual([]);

      r.play('master');
      await r.playing('master');
      await r.run(300);
      r.page.ui.send({ kind: 'inject-late-frame' });
      await r.run(50);
      expect(r.stalls).toEqual([LOOKAHEAD_MS + SCHEDULE_AHEAD_MS + 40]);
      expect(r.core.getSnapshot().lateWarning).toBe(true);
    },
    SLOW_MS,
  );

  it(
    'hands on the elapsed time about once a second',
    async () => {
      const r = await withPlayer();
      const elapsed: number[] = [];
      r.core.onPlayerPosition((ms) => elapsed.push(ms));
      r.play('master');
      await r.playing('master');
      await r.run(3500);

      expect(elapsed.length).toBeGreaterThanOrEqual(3);
      expect(elapsed.length).toBeLessThanOrEqual(5);
      expect(elapsed).toEqual([...elapsed].sort((x, y) => x - y));
    },
    SLOW_MS,
  );

  it(
    'refuses a seven-SID tune and an FM tune with the reason, and plays neither',
    async () => {
      const r = await withPlayer();
      // The selection claims each fits one SID, so that playback is the one to refuse it.
      r.play('seven');
      expect(await r.failed('seven')).toMatchObject({ reason: 'Needs 7 SIDs. My C64 has 1.' });
      r.play('fm');
      expect(await r.failed('fm')).toMatchObject({
        reason: 'Needs an FM chip. My C64 has none.',
      });
      await r.run(300);
      expect(r.sidData()).toBe(0);
    },
    SLOW_MS,
  );

  it(
    'says a tune cannot be found, each time, and asks for nothing with no device',
    async () => {
      const r = await withPlayer({ held: [] });
      r.play('gone');
      expect(await r.failed('gone')).toMatchObject({ reason: TUNE_NOT_FOUND });
      r.play('also-gone');
      expect(await r.failed('also-gone')).toMatchObject({ reason: TUNE_NOT_FOUND });

      r.midi.unplug('TeensyROM');
      r.midi.unplug('Out 2');
      await r.run(50);
      const asked = r.requests.length;
      r.play('another');
      await r.run(100);
      expect(r.requests).toHaveLength(asked);
      expect(r.player().sidHash).toBe('also-gone');
    },
    SLOW_MS,
  );

  it(
    'never plays a tune stopped while it was being scanned',
    async () => {
      const r = await withPlayer();
      r.play('master');
      await r.until(() => r.player().status === 'starting', 'the start');
      r.core.stopPlayer();
      await r.until(() => r.puts().length === 1, 'the scan');
      await r.run(300);

      expect(r.player()).toEqual(STOPPED_PLAYER);
      expect(r.states.some((s) => s.status === 'playing')).toBe(false);
      expect(r.sidData()).toBe(0);
    },
    SLOW_MS,
  );

  it(
    'stops when its device goes missing',
    async () => {
      const r = await withPlayer();
      r.play('master');
      await r.playing('master');
      await r.run(100);
      r.midi.unplug('TeensyROM');
      await r.until(() => r.player().status === 'stopped', 'the stop');
      expect(r.errors).toEqual([]);
    },
    SLOW_MS,
  );

  it(
    'gives way to the device test, and the test to it',
    async () => {
      const r = await withPlayer();
      r.play('master');
      await r.playing('master');

      r.core.startTest('dev-1');
      await r.until(() => r.player().status === 'stopped', 'the player to give way');
      expect(r.core.getSnapshot().test).toMatchObject({ device: 'dev-1' });

      r.play('master');
      await r.playing('master');
      expect(r.core.getSnapshot().test).toBeNull();
    },
    SLOW_MS,
  );

  it(
    'greets a link that connects later with what plays',
    async () => {
      const r = await withPlayer();
      r.play('master');
      await r.playing('master');
      await r.run(300);

      const later = r.link();
      await settle();
      expect(later.received.map((m) => m.kind)).toEqual([
        'device-types',
        'outputs',
        'test-state',
        'engine-state',
        'engine-tunes',
        'engine-progress',
      ]);
      // Beside the player's are the decks of the core's own set.
      expect(
        later.seen('engine-state')[0].state.decks.filter((deck) => deck.borrows),
      ).toMatchObject([
        { id: 'player', clips: [{ status: 'playing', tune: { sidHash: 'master' } }] },
      ]);
      expect(later.seen('engine-tunes')[0]).toMatchObject({
        all: true,
        tunes: [{ status: 'ready', tune: { sidHash: 'master', subtune: 1 } }],
      });
      expect(later.seen('engine-progress')[0].progress.clips).toMatchObject([
        { deck: 'player', clip: 'player' },
      ]);
    },
    SLOW_MS,
  );
});

const heldTune = ({ key, bytes }: BeatTune) => ({
  sidHash: key.sidHash,
  bytes,
  subtunes: [key.subtune],
});

const DECKS: readonly EngineDeck[] = [aDeck(1), aDeck(2)];
const clipA = clipOf('a', a);
const clipB = clipOf('b', b);

/** An interface with two decks of its own, linked to a host through an engine client. */
async function withDecks() {
  const r = await rig();
  const page = r.link();
  const client = createEngineClient();
  const progress: EngineProgress[] = [];
  client.onProgress((next) => progress.push(next));
  page.ui.send({ kind: 'devices', devices: r.devices });
  const disconnect = connectEngineClient(client, page.ui);
  client.mix({ auto: true, hold: 'beat' });
  client.arrange(DECKS);

  const deck = (id: string) => client.state.decks.find((entry) => entry.id === id);
  const playing = (id: string): boolean =>
    deck(id)?.clips.some((clip) => clip.status === 'playing') === true;
  await r.until(
    () => DECKS.every((entry) => deck(entry.id)?.output === 'ready'),
    'the decks to have outputs',
  );

  return {
    ...r,
    page,
    client,
    progress,
    disconnect,
    deck,
    playing,
    testing: () => page.seen('test-state').at(-1)?.device ?? null,
    timing: () => page.seen('timing').at(-1)?.timing,
    async launch(wait: number, number: number, clip = clipA): Promise<void> {
      client.send({ kind: 'launch', wait, starts: [{ deck: `deck-${number}`, clip }] });
      await r.until(
        () =>
          deck(`deck-${number}`)?.clips.some(
            (entry) => entry.id === clip.id && entry.status === 'playing',
          ) === true,
        `${clip.id} to play on deck-${number}`,
      );
    },
  };
}

describe('playback host: decks', () => {
  it(
    'plays two decks launched through messages, timing both and each launch on a line',
    async () => {
      const r = await withDecks();
      await r.launch(0, 1);
      await r.run(1000);
      const launchesBefore = r.timing()?.launches ?? 0;
      await r.launch(4, 2, clipB);
      await r.run(1500);

      expect([r.playing('deck-1'), r.playing('deck-2')]).toEqual([true, true]);
      const timing = r.timing();
      expect(timing?.launches).toBe(launchesBefore + 1);
      expect(timing?.worstLaunchMs).toBeLessThan(25);
      expect(timing?.worstLaunchFrames).toBeLessThan(1.25);
      expect(timing?.released).toBeGreaterThan(Math.max(r.sidData(), r.sidData('Out 2')));

      const sent = r.progress.length;
      await r.run(2000);
      expect(r.progress.length - sent).toBeGreaterThanOrEqual(15);
      expect(r.progress.length - sent).toBeLessThanOrEqual(25);

      r.page.ui.send({ kind: 'reset-timing' });
      await r.run(500);
      expect(r.timing()).toMatchObject({ launches: 0, worstLaunchMs: 0 });
    },
    SLOW_MS,
  );

  it(
    'takes a device from the device test and from the player for the deck launched on it',
    async () => {
      const r = await withDecks();
      r.page.ui.send({ kind: 'test', device: 'dev-1', on: true });
      await r.until(() => r.testing() === 'dev-1', 'the test');
      await r.launch(0, 1);
      await r.run(50);
      expect(r.testing()).toBeNull();

      r.client.borrow({ id: 'player', device: 'dev-2' });
      r.client.send({
        kind: 'launch',
        wait: 0,
        starts: [{ deck: 'player', clip: clipOf('player', b) }],
      });
      await r.until(() => r.playing('player'), 'the player on the idle device');
      await r.launch(0, 2, clipB);
      await r.run(50);
      expect(r.playing('player')).toBe(false);
    },
    SLOW_MS,
  );

  it(
    'lets neither the player nor the test take a device whose deck plays, is paused or waits',
    async () => {
      const r = await withDecks();
      r.client.borrow({ id: 'player', device: 'dev-1' });

      async function refused(): Promise<void> {
        const warned = r.warnings.length;
        r.page.ui.send({ kind: 'test', device: 'dev-1', on: true });
        r.client.send({
          kind: 'launch',
          wait: 0,
          starts: [{ deck: 'player', clip: clipOf('player', b) }],
        });
        await r.run(100);
        expect(r.testing()).toBeNull();
        expect(r.warnings.slice(warned)).toEqual(['test: device dev-1 is not free']);
        expect(r.deck('player')?.failure).toEqual({ clip: 'player', reason: DEVICE_BUSY });
        expect(r.playing('player')).toBe(false);
      }

      await r.launch(0, 1);
      await refused();

      r.client.send({ kind: 'pause', deck: 'deck-1' });
      await r.until(() => r.deck('deck-1')?.clips[0]?.status === 'paused', 'the pause');
      await refused();

      r.client.send({ kind: 'stop', deck: 'deck-1' });
      await r.launch(0, 2, clipB);
      r.client.send({
        kind: 'launch',
        wait: 64,
        starts: [{ deck: 'deck-1', clip: clipA }],
      });
      await r.until(() => (r.deck('deck-1')?.waiting.length ?? 0) > 0, 'the wait');
      await refused();

      r.client.send({ kind: 'stop', deck: null });
      r.page.ui.send({ kind: 'test', device: 'dev-1', on: true });
      await r.until(() => r.testing() === 'dev-1', 'the test on the free device');
    },
    SLOW_MS,
  );

  it(
    'has everything stopped, and is told again, once the client is linked to a new host',
    async () => {
      const first = await withDecks();
      first.client.readyTunes([heldTune(a), heldTune(b)]);
      await first.launch(0, 1);
      first.disconnect();

      const next = await rig();
      const page = next.link();
      page.ui.send({ kind: 'devices', devices: next.devices });
      connectEngineClient(first.client, page.ui);
      expect(first.client.state.decks).toEqual([]);

      await next.until(
        () =>
          first.client.state.decks.length === DECKS.length &&
          Object.values(first.client.tunes).filter((tune) => tune.status === 'ready').length === 2,
        'the decks and tunes to be told again',
      );
      await next.run(300);
      expect(first.client.state.decks.flatMap((deck) => [...deck.clips, ...deck.waiting])).toEqual(
        [],
      );
      expect(next.sidData()).toBe(0);
    },
    SLOW_MS,
  );

  it(
    'acts on nothing of a message with a wrong field, and logs it once',
    async () => {
      const r = await withDecks();
      const states = r.page.seen('test-state').length;
      r.page.ui.send({ kind: 'test', device: 'dev-1', on: 'yes' } as unknown as PlaybackInbound);
      await r.run(100);

      expect(r.page.seen('test-state')).toHaveLength(states);
      expect(r.sidData()).toBe(0);
      expect(r.warnings).toEqual(['refused a message of kind "test"']);
    },
    SLOW_MS,
  );
});

import {
  NO_PLAYER_DEVICE,
  type Device,
  type Link,
  type PlaybackInbound,
  type PlaybackOutbound,
  type PlayerState,
  type TuneStoreReply,
  type TuneStoreRequest,
} from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import { ASID_MSG_SID_DATA, ASID_MSG_START, ASID_MSG_STOP } from '@sidablist/asid';
import type { TuneIndexRecord } from '@sidablist/analysis';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DECLINE_FM,
  FOERKLAEDD_GUD_7SID,
  MASTER_AND_SERVANT,
  sidBytes,
} from '../__fixtures__/sids.js';
import { createPlaybackHost, type PlaybackHost } from '../host.js';
import { REPORT_TICK_MS } from '../test/test-runner.js';
import { LOOKAHEAD_MS } from '../timing/ahead.js';
import {
  aDevice,
  aWorkerAnalysis,
  DoubleMidi,
  FakeTime,
  ManualTimers,
  ManualWake,
  settle,
} from '../testing/doubles.js';
import { TUNE_NOT_FOUND } from './player.js';

/**
 * The player through the host: the real deck, ASID sink and analysis worker over a double MIDI
 * port, a fake clock and a storage end of the link pair that serves the fixture tunes. A first
 * play waits on a real scan in the worker, so these specs poll in real time for the states.
 */

const WAKE_STEP_MS = 10;
const SCAN_TIMEOUT_MS = 60_000;

const TUNES: Readonly<Record<string, Uint8Array>> = {
  master: sidBytes(MASTER_AND_SERVANT),
  seven: sidBytes(FOERKLAEDD_GUD_7SID),
  fm: sidBytes(DECLINE_FM),
};

interface Rig {
  readonly time: FakeTime;
  readonly wake: ManualWake;
  readonly playerWake: ManualWake;
  readonly timers: ManualTimers;
  readonly midi: DoubleMidi;
  readonly host: PlaybackHost;
  /** What storage was asked, in order. */
  readonly requests: TuneStoreRequest[];
  readonly records: Map<string, TuneIndexRecord>;
  readonly errors: string[];
  seen<K extends PlaybackOutbound['kind']>(kind: K): Extract<PlaybackOutbound, { kind: K }>[];
  /** Every state the player reported since the rig was set up, oldest first. */
  states(): PlayerState[];
  tell(message: PlaybackInbound): Promise<void>;
  /** Polls in real time until the player's last state satisfies `done`. */
  untilState(done: (state: PlayerState) => boolean, what: string): Promise<PlayerState>;
  /** The player's wake fires every 10 ms of fake time, for `ms`. */
  play(ms: number): Promise<void>;
}

async function rig(
  devices: readonly Device[] = [aDevice()],
  held: readonly string[] = Object.keys(TUNES),
): Promise<Rig> {
  const time = new FakeTime();
  const wake = new ManualWake();
  const playerWake = new ManualWake();
  const timers = new ManualTimers();
  const midi = new DoubleMidi(time, ['TeensyROM']);
  const errors: string[] = [];
  const host = createPlaybackHost({
    midi,
    time,
    wake,
    playerWake,
    timers,
    log: { warn: () => undefined, error: (m) => void errors.push(m) },
    analysis: aWorkerAnalysis(),
    stall: (ms) => {
      time.ms += ms;
    },
  });

  const [playbackEnd, ui] = createLinkPair<PlaybackInbound, PlaybackOutbound>();
  const received: PlaybackOutbound[] = [];
  ui.onMessage((message) => received.push(message));
  host.connect(playbackEnd);

  const [hostEnd, storage]: readonly [
    Link<TuneStoreReply, TuneStoreRequest>,
    Link<TuneStoreRequest, TuneStoreReply>,
  ] = createLinkPair<TuneStoreReply, TuneStoreRequest>();
  const requests: TuneStoreRequest[] = [];
  const records = new Map<string, TuneIndexRecord>();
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

  /** How many messages the new link's greeting was, set once it has landed. */
  let greeted = 0;
  const states = (): PlayerState[] =>
    received
      .slice(greeted)
      .flatMap((message) => (message.kind === 'player-state' ? [message.state] : []));

  const r: Rig = {
    time,
    wake,
    playerWake,
    timers,
    midi,
    host,
    requests,
    records,
    errors,
    seen: (kind) => received.filter((m): m is never => m.kind === kind),
    states,
    async tell(message) {
      ui.send(message);
      await settle();
    },
    async untilState(done, what) {
      const deadline = performance.now() + SCAN_TIMEOUT_MS;
      for (;;) {
        const latest = states().at(-1);
        if (latest !== undefined && done(latest)) return latest;
        if (performance.now() > deadline) throw new Error(`timed out waiting for ${what}`);
        await settle();
      }
    },
    async play(ms) {
      for (let elapsed = 0; elapsed < ms; elapsed += WAKE_STEP_MS) {
        time.ms += WAKE_STEP_MS;
        playerWake.fire();
      }
      await settle();
    },
  };
  await settle();
  greeted = received.length;
  await r.tell({ kind: 'devices', devices });
  return r;
}

const play = (sidHash: string, subtune: number | null = null): PlaybackInbound => ({
  kind: 'play',
  device: 'dev-1',
  sidHash,
  subtune,
});

const sidDataPackets = (r: Rig): number =>
  r.midi
    .portsOn('TeensyROM')[0]
    ?.kinds()
    .filter((kind) => kind === ASID_MSG_SID_DATA).length ?? 0;

const puts = (r: Rig): TuneStoreRequest[] => r.requests.filter((m) => m.kind === 'put-index');

describe('playback host: the player', () => {
  let r: Rig;
  afterEach(async () => {
    await r.host.dispose();
  });

  it('plays a tune not yet scanned: starting, a scan on the worker stored over storage, then playing', async () => {
    r = await rig();
    await r.tell(play('master'));
    await r.untilState((s) => s.status === 'playing', 'playing');

    expect(r.states().map((s) => [s.status, s.subtune])).toEqual([
      ['starting', null],
      ['starting', 1],
      ['playing', 1],
    ]);
    expect(r.states().at(-1)).toMatchObject({ sidHash: 'master', device: 'dev-1', reason: null });
    expect(puts(r)).toHaveLength(1);
    expect(r.records.get('master:1')).toMatchObject({ sidHash: 'master', subtune: 1 });

    await r.play(500);
    const kinds = r.midi.ports[0].kinds();
    expect(kinds).toContain(ASID_MSG_START);
    expect(sidDataPackets(r)).toBeGreaterThan(10);
  }, 90_000);

  it('plays a tune already scanned with no scan: the record comes back from storage', async () => {
    r = await rig();
    await r.tell(play('master', 1));
    await r.untilState((s) => s.status === 'playing', 'the first play');
    expect(puts(r)).toHaveLength(1);
    const reported = r.states().length;

    await r.tell(play('master', 1));
    await r.untilState(
      (s) => s.status === 'playing' && r.states().length > reported,
      'a second play',
    );
    expect(
      r
        .states()
        .slice(reported)
        .map((s) => s.status),
    ).toEqual(['starting', 'playing']);
    expect(puts(r)).toHaveLength(1);
    expect(r.requests.filter((m) => m.kind === 'get-index')).toHaveLength(2);
    await r.play(300);
    expect(sidDataPackets(r)).toBeGreaterThan(5);
  }, 90_000);

  it('stops on request: the device told to stop, the deck and the report tick gone', async () => {
    r = await rig();
    await r.tell(play('master', 1));
    await r.untilState((s) => s.status === 'playing', 'playing');
    await r.play(200);
    r.timers.fire(REPORT_TICK_MS);
    await settle();
    expect(r.seen('activity').length).toBeGreaterThan(0);
    const timings = r.seen('timing').length;

    await r.tell({ kind: 'stop-player' });
    expect(r.states().at(-1)).toMatchObject({ status: 'stopped', sidHash: null });
    expect(r.midi.ports[0].packets(ASID_MSG_STOP).length).toBeGreaterThan(0);
    expect(r.seen('timing').length).toBe(timings + 1);
    expect(r.timers.running(REPORT_TICK_MS)).toBe(0);
    expect(r.playerWake.periodUs).toBeNull();
  }, 90_000);

  it('injects a late frame while a tune plays, and ignores the request when none does', async () => {
    r = await rig();
    const stalled = (): number => r.time.ms;
    const before = stalled();
    await r.tell({ kind: 'inject-late-frame' });
    expect(stalled()).toBe(before);

    await r.tell(play('master', 1));
    await r.untilState((s) => s.status === 'playing', 'playing');
    await r.play(200);
    const playing = stalled();
    await r.tell({ kind: 'inject-late-frame' });
    expect(stalled() - playing).toBeCloseTo(LOOKAHEAD_MS + 15 + 2 * 19.95, 1);
  }, 90_000);

  it('reports the elapsed time about once a second, and never more often', async () => {
    r = await rig();
    await r.tell(play('master', 1));
    await r.untilState((s) => s.status === 'playing', 'playing');
    await r.play(3500);
    const elapsed = r.seen('player-position').map((m) => m.elapsedMs);
    expect(elapsed.length).toBeGreaterThanOrEqual(3);
    expect(elapsed.length).toBeLessThanOrEqual(5);
    expect(elapsed).toEqual([...elapsed].sort((a, b) => a - b));
  }, 90_000);

  it('refuses a seven-SID tune and an FM tune with the reason, and plays neither', async () => {
    r = await rig();
    await r.tell(play('seven', 1));
    const seven = await r.untilState((s) => s.status === 'failed', 'the seven-SID refusal');
    expect(seven).toMatchObject({ sidHash: 'seven', reason: 'Needs 7 SIDs. My C64 has 1.' });

    await r.tell(play('fm', 1));
    const fm = await r.untilState(
      (s) => s.status === 'failed' && s.sidHash === 'fm',
      'the FM refusal',
    );
    expect(fm.reason).toBe('Needs an FM chip. My C64 has none.');
    await r.play(300);
    expect(sidDataPackets(r)).toBe(0);
    expect(r.playerWake.periodUs).toBeNull();
  }, 120_000);

  it('fails when the library no longer holds the tune, and with no device to play on', async () => {
    r = await rig([aDevice()], []);
    await r.tell(play('master'));
    expect(await r.untilState((s) => s.status === 'failed', 'the missing tune')).toMatchObject({
      reason: 'The file could not be found. Its folder may be offline or removed.',
    });
    await r.tell(play('master', 1));
    expect(await r.untilState((s) => s.status === 'failed', 'the missing tune')).toMatchObject({
      reason: TUNE_NOT_FOUND,
    });

    r.midi.unplug('TeensyROM');
    await settle();
    await r.tell(play('master', 1));
    expect(r.states().at(-1)).toMatchObject({ status: 'failed', reason: NO_PLAYER_DEVICE });
  });

  it('is told to stop before the scan ends: it never plays', async () => {
    r = await rig();
    await r.tell(play('master', 1));
    await r.tell({ kind: 'stop-player' });
    const until = performance.now() + SCAN_TIMEOUT_MS;
    while (puts(r).length === 0 && performance.now() < until) await settle();
    await settle();
    await r.play(200);
    expect(puts(r)).toHaveLength(1);
    expect(r.states().at(-1)?.status).toBe('stopped');
    expect(r.states().some((s) => s.status === 'playing')).toBe(false);
    expect(sidDataPackets(r)).toBe(0);
  }, 90_000);

  it('stops when its device goes missing', async () => {
    r = await rig();
    await r.tell(play('master', 1));
    await r.untilState((s) => s.status === 'playing', 'playing');
    await r.play(100);
    r.midi.unplug('TeensyROM');
    await settle();
    expect(r.states().at(-1)).toMatchObject({ status: 'stopped' });
    expect(r.errors).toEqual([]);
  }, 90_000);

  it('gives way to the test tune, and the test tune to it: one sound source', async () => {
    r = await rig();
    await r.tell(play('master', 1));
    await r.untilState((s) => s.status === 'playing', 'playing');
    await r.play(100);

    await r.tell({ kind: 'test', device: 'dev-1', on: true });
    expect(r.states().at(-1)?.status).toBe('stopped');
    expect(r.seen('test-state').at(-1)).toMatchObject({ device: 'dev-1' });
    expect(r.playerWake.periodUs).toBeNull();
    expect(r.wake.periodUs).not.toBeNull();

    await r.tell(play('master', 1));
    expect(r.seen('test-state').at(-1)).toEqual({ kind: 'test-state', device: null, step: null });
    expect(r.wake.periodUs).toBeNull();
    await r.untilState((s) => s.status === 'playing', 'playing again');
  }, 90_000);

  it('tells a link that connects later what the player is doing', async () => {
    r = await rig();
    await r.tell(play('master', 1));
    await r.untilState((s) => s.status === 'playing', 'playing');
    const [later, laterUi] = createLinkPair<PlaybackInbound, PlaybackOutbound>();
    const got: PlaybackOutbound[] = [];
    laterUi.onMessage((m) => got.push(m));
    r.host.connect(later);
    await settle();
    expect(got.find((m) => m.kind === 'player-state')).toMatchObject({
      state: { status: 'playing', sidHash: 'master' },
    });
  }, 90_000);
});

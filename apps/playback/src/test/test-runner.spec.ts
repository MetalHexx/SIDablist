import {
  TEST_STEPS,
  type Device,
  type Link,
  type PlaybackInbound,
  type PlaybackOutbound,
} from '@live-sid/core';
import { createLinkPair } from '@live-sid/core/testing';
import {
  ASID_MSG_SID_DATA,
  ASID_MSG_SID_TYPE,
  ASID_MSG_START,
  ASID_MSG_STOP,
} from '@sidablist/asid';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPlaybackHost, type PlaybackHost } from '../host.js';
import { TEST_TUNE_LOOP_FRAMES } from '../test-tune/test-tune.js';
import {
  aDevice,
  aWorkerAnalysis,
  DoubleMidi,
  FakeTime,
  ManualTimers,
  ManualWake,
  settle,
} from '../testing/doubles.js';
import { REPORT_TICK_MS, TIMING_EVERY_MS } from './test-runner.js';
import { LOOKAHEAD_MS } from '../timing/ahead.js';

const WAKE_STEP_MS = 10;

interface Rig {
  readonly time: FakeTime;
  readonly wake: ManualWake;
  readonly timers: ManualTimers;
  readonly midi: DoubleMidi;
  readonly host: PlaybackHost;
  readonly ui: Link<PlaybackOutbound, PlaybackInbound>;
  readonly received: PlaybackOutbound[];
  readonly stalls: number[];
  readonly errors: string[];
  readonly log: { warn: (m: string) => void; error: (m: string) => void };
  /** What the UI sees, of one kind. */
  seen<K extends PlaybackOutbound['kind']>(kind: K): Extract<PlaybackOutbound, { kind: K }>[];
  /** The UI tells playback something and lets it land. */
  tell(message: PlaybackInbound): Promise<void>;
  /** The report tick fires once and its messages land. */
  tick(): Promise<void>;
  /** The deck's wake, firing every 10 ms, for `ms`. */
  play(ms: number): Promise<void>;
}

async function rig(devices: readonly Device[], outputs: readonly string[]): Promise<Rig> {
  const time = new FakeTime();
  const wake = new ManualWake();
  const timers = new ManualTimers();
  const midi = new DoubleMidi(time, outputs);
  const stalls: number[] = [];
  const errors: string[] = [];
  const log = { warn: () => undefined, error: (m: string) => void errors.push(m) };
  const host = createPlaybackHost({
    midi,
    time,
    wake,
    playerWake: new ManualWake(),
    timers,
    log,
    analysis: aWorkerAnalysis(),
    stall: (ms) => {
      stalls.push(ms);
      time.ms += ms;
    },
  });
  const [playbackEnd, ui] = createLinkPair<PlaybackInbound, PlaybackOutbound>();
  const received: PlaybackOutbound[] = [];
  ui.onMessage((message) => received.push(message));
  host.connect(playbackEnd);
  const r: Rig = {
    time,
    wake,
    timers,
    midi,
    host,
    ui,
    received,
    stalls,
    errors,
    log,
    seen: (kind) => received.filter((m): m is never => m.kind === kind),
    async tell(message) {
      ui.send(message);
      await settle();
    },
    async tick() {
      timers.fire(REPORT_TICK_MS);
      await settle();
    },
    async play(ms) {
      for (let elapsed = 0; elapsed < ms; elapsed += WAKE_STEP_MS) {
        time.ms += WAKE_STEP_MS;
        wake.fire();
      }
      await settle();
    },
  };
  await settle();
  await r.tell({ kind: 'devices', devices });
  return r;
}

const eight = aDevice({ id: 'dev-8580', output: 'Eight', chips: ['8580'], clock: 'ntsc' });

describe('playback host: test runner', () => {
  let r: Rig;
  afterEach(async () => {
    await r.host.dispose();
  });

  describe('with one TeensyROM', () => {
    beforeEach(async () => {
      r = await rig([aDevice()], ['TeensyROM']);
    });

    it('greets a new link with the device types, the outputs with their states, the test state and the player state', async () => {
      expect(r.received.slice(0, 3)).toEqual([
        { kind: 'device-types', types: [{ id: 'teensyrom', label: 'TeensyROM' }] },
        { kind: 'outputs', outputs: ['TeensyROM'], states: [] },
        { kind: 'test-state', device: null, step: null },
      ]);
      expect(r.seen('outputs').at(-1)?.states).toEqual([{ device: 'dev-1', state: 'available' }]);

      const [later, laterUi] = createLinkPair<PlaybackInbound, PlaybackOutbound>();
      const got: PlaybackOutbound[] = [];
      laterUi.onMessage((m) => got.push(m));
      r.host.connect(later);
      await settle();
      expect(got.map((m) => m.kind)).toEqual([
        'device-types',
        'outputs',
        'test-state',
        'player-state',
      ]);
      expect(got[1]).toMatchObject({ states: [{ device: 'dev-1', state: 'available' }] });
    });

    it('plays a SID type packet, then start, then frames, over the device port', async () => {
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      await settle();
      await r.play(500);
      const kinds = r.midi.ports[0].kinds();
      expect(kinds.slice(0, 2)).toEqual([ASID_MSG_SID_TYPE, ASID_MSG_START]);
      expect(r.midi.ports[0].sent[0].bytes).toEqual([0xf0, 0x2d, ASID_MSG_SID_TYPE, 0, 0, 0xf7]);
      expect(kinds.filter((k) => k === ASID_MSG_SID_DATA).length).toBeGreaterThan(10);
      expect(r.seen('test-state').at(-1)).toEqual({ kind: 'test-state', device: 'dev-1', step: 0 });
    });

    it('steps through the four steps and loops', async () => {
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      await settle();
      await r.play(TEST_TUNE_LOOP_FRAMES * 20 * 2 + 400);
      const steps = r.seen('test-state').map((m) => m.step);
      const sounding = steps.filter((step): step is number => step !== null);
      expect(sounding.slice(0, TEST_STEPS.length)).toEqual([0, 1, 2, 3]);
      expect(sounding.slice(TEST_STEPS.length, 2 * TEST_STEPS.length)).toEqual([0, 1, 2, 3]);
      expect(r.midi.ports[0].packets(ASID_MSG_STOP)).toHaveLength(0);
    });

    it('stops on request: a stop packet, the deck gone, and a final timing and test state', async () => {
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      await settle();
      await r.play(200);
      const timings = r.seen('timing').length;
      await r.tell({ kind: 'test', device: 'dev-1', on: false });
      expect(r.midi.ports[0].packets(ASID_MSG_STOP).length).toBeGreaterThan(0);
      expect(r.seen('timing').length).toBe(timings + 1);
      expect(r.received.at(-1)).toEqual({ kind: 'test-state', device: null, step: null });
      expect(r.timers.running(REPORT_TICK_MS)).toBe(0);
      expect(r.wake.periodUs).toBeNull();
    });

    it('does not start on a device that is not available', async () => {
      r.midi.unplug('TeensyROM');
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      expect(r.seen('test-state').filter((m) => m.device !== null)).toEqual([]);
    });

    it('stops when its device goes missing, and when it is switched off', async () => {
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      await settle();
      await r.play(100);
      r.midi.unplug('TeensyROM');
      await settle();
      expect(r.seen('test-state').at(-1)).toEqual({ kind: 'test-state', device: null, step: null });
      expect(r.seen('outputs').at(-1)?.states).toEqual([{ device: 'dev-1', state: 'missing' }]);

      r.midi.plug('TeensyROM');
      await settle();
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      await settle();
      await r.play(100);
      await r.tell({ kind: 'devices', devices: [aDevice({ on: false })] });
      expect(r.seen('test-state').at(-1)).toEqual({ kind: 'test-state', device: null, step: null });
      expect(r.midi.ports[1].closed).toBe(true);
    });

    it('stops and logs when the tune fails to load', async () => {
      const broken = aDevice({ chips: ['6502' as never] });
      await r.tell({ kind: 'devices', devices: [broken] });
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      await settle();
      expect(r.errors.join('\n')).toMatch(/test-tune:6502/);
      expect(r.received.at(-1)).toEqual({ kind: 'test-state', device: null, step: null });
    });

    it('sends activity at most once per tick, and none when nothing was released', async () => {
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      await settle();
      await r.play(300);
      expect(r.seen('activity')).toHaveLength(0);
      await r.tick();
      expect(r.seen('activity')).toHaveLength(1);
      expect(r.seen('activity')[0].frames).toBeGreaterThan(5);
      await r.tick();
      await settle();
      expect(r.seen('activity')).toHaveLength(1);
    });

    it('sends timing every 250 ms of a test, and the meter starts afresh with the next test', async () => {
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      await settle();
      await r.play(100);
      await r.tick();
      expect(r.seen('timing')).toHaveLength(0);
      await r.play(TIMING_EVERY_MS);
      await r.tick();
      const [first] = r.seen('timing');
      expect(first.timing.released).toBeGreaterThan(10);
      expect(first.timing.worstGapMs).toBeGreaterThan(0);
      expect(first.timing.lateFrames).toBe(0);

      await r.tell({ kind: 'inject-late-frame' });
      await r.play(WAKE_STEP_MS);
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      const stopped = r.seen('timing').at(-1)?.timing;
      expect(stopped?.lateFrames).toBeGreaterThan(0);

      await settle();
      await r.play(100);
      await r.tell({ kind: 'test', device: 'dev-1', on: false });
      const restarted = r.seen('timing').at(-1)?.timing;
      expect(restarted?.lateFrames).toBe(0);
      expect(restarted?.released).toBeGreaterThan(0);
      expect(restarted?.released).toBeLessThan(first.timing.released);
    });

    it('measures at least one late frame after an injected stall, and none in a clean run', async () => {
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      await settle();
      await r.play(600);
      await r.tick();
      expect(r.seen('late-frame')).toHaveLength(0);

      await r.tell({ kind: 'inject-late-frame' });
      expect(r.stalls).toEqual([LOOKAHEAD_MS + 15 + 2 * 19.95]);
      await r.play(WAKE_STEP_MS);
      await r.tick();
      const lates = r.seen('late-frame');
      expect(lates.length).toBeGreaterThanOrEqual(1);
      expect(lates[0].latenessMs).toBeGreaterThan(5);
      expect(r.seen('activity').length).toBeGreaterThan(0);
    });

    it('ignores inject-late-frame when no test plays', async () => {
      await r.tell({ kind: 'inject-late-frame' });
      expect(r.stalls).toEqual([]);
    });
  });

  describe('with two devices', () => {
    beforeEach(async () => {
      r = await rig([aDevice(), eight], ['TeensyROM', 'Eight']);
    });

    it('stops the first test when a second starts, and matches the chip model and clock of each', async () => {
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      await settle();
      await r.play(100);
      await r.tell({ kind: 'test', device: 'dev-8580', on: true });
      await settle();
      await r.play(200);
      const first = r.midi.portsOn('TeensyROM')[0];
      const second = r.midi.portsOn('Eight')[0];
      expect(first.packets(ASID_MSG_STOP).length).toBeGreaterThan(0);
      expect(second.sent[0].bytes).toEqual([0xf0, 0x2d, ASID_MSG_SID_TYPE, 0, 1, 0xf7]);
      expect(second.kinds()[1]).toBe(ASID_MSG_START);
      const devices = r.seen('test-state').map((m) => m.device);
      const sequence = devices.filter((device, i) => device !== devices[i - 1]);
      expect(sequence).toEqual([null, 'dev-1', null, 'dev-8580']);
      expect(first.packets(ASID_MSG_SID_DATA).length).toBeGreaterThan(0);
    });

    it('goes to every connected link', async () => {
      const [second, secondUi] = createLinkPair<PlaybackInbound, PlaybackOutbound>();
      const got: PlaybackOutbound[] = [];
      secondUi.onMessage((m) => got.push(m));
      r.host.connect(second);
      await settle();
      await r.tell({ kind: 'test', device: 'dev-1', on: true });
      expect(got.some((m) => m.kind === 'test-state' && m.device === 'dev-1')).toBe(true);
    });
  });
});

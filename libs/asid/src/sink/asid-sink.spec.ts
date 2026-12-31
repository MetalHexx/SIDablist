import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { EngineLog, SidFrame, TimeSource } from '@sidablist/core';
import { frames, microseconds, milliseconds } from '@sidablist/core';
import {
  buildDisplayCharsPacket,
  buildSidDataPacket,
  buildSidTypePacket,
  buildStartPacket,
  buildStopPacket,
} from '../wire/encoder.js';
import {
  createAsidSink,
  UNCANCELLABLE_SCHEDULE_AHEAD_CEILING_MS,
  type AsidSink,
} from './asid-sink.js';
import type { MidiOutputPort } from './midi-output-port.js';

interface SentPacket {
  readonly bytes: Uint8Array;
  readonly timestampMs: number | undefined;
}

/** The `MidiOutputPort` double every test drives — `supportsCancel` and `cancelPendingReturns` are
 *  two separate switches because a real port can report "yes, cancellable" while a given cancel
 *  request still turns up nothing to withdraw. */
class FakeMidiOutputPort implements MidiOutputPort {
  portId: string | null = 'port-1';
  supportsCancel = false;
  cancelPendingReturns = false;
  cancelPendingCallCount = 0;
  readonly sent: SentPacket[] = [];

  send(bytes: Uint8Array, timestampMs?: number): void {
    this.sent.push({ bytes: Uint8Array.from(bytes), timestampMs });
  }

  cancelPending(): boolean {
    this.cancelPendingCallCount++;
    return this.cancelPendingReturns;
  }
}

const ONE_INTERVAL_US = 20_000; // 20 ms, a round PAL-ish frame for arithmetic that reads cleanly

function frame(registers: readonly number[], values: readonly number[]): SidFrame {
  return {
    count: registers.length,
    registers: Uint8Array.from(registers),
    values: Uint8Array.from(values),
    offsetsUs: new Int32Array(registers.length),
  };
}

let nowMs = 10_000;
/** The host's time, held where a test puts it rather than read off a clock. */
const time: TimeSource = { now: () => milliseconds(nowMs) };

let warnings: string[] = [];
const recordingLog: EngineLog = {
  warn: (message) => warnings.push(message),
  error: () => undefined,
};

describe('createAsidSink', () => {
  let port: FakeMidiOutputPort;
  let sink: AsidSink;

  beforeEach(() => {
    nowMs = 10_000;
    warnings = [];
    port = new FakeMidiOutputPort();
    sink = createAsidSink(port, { time, log: recordingLog });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('core control path', () => {
    it('sends the chip-model packet then the start packet on begin, both immediately', () => {
      sink.begin({ chipModel: 'mos8580' });

      expect(port.sent).toEqual([
        { bytes: buildSidTypePacket(0, true), timestampMs: undefined },
        { bytes: buildStartPacket(), timestampMs: undefined },
      ]);
    });

    it('sends the stop packet on end, and drops whatever was still outstanding', () => {
      port.supportsCancel = true;
      sink.setScheduleAhead(milliseconds(200));
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(time.now() + 1000), false);
      expect(sink.readAt().inFlight).toBe(1);

      sink.end();

      expect(port.sent.at(-1)).toEqual({ bytes: buildStopPacket(), timestampMs: undefined });
      expect(sink.readAt().inFlight).toBe(0);
    });

    it('sends a delivered-now frame immediately, with no timestamp, without touching in-flight depth', () => {
      port.supportsCancel = true;
      sink.setScheduleAhead(milliseconds(200));
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(time.now() + 1000), false);
      const inFlightBefore = sink.readAt().inFlight;

      sink.deliverNow(frame([4], [0x20]));

      expect(port.sent.at(-1)).toEqual({
        bytes: buildSidDataPacket(frame([4], [0x20])),
        timestampMs: undefined,
      });
      expect(sink.readAt().inFlight).toBe(inFlightBefore);
    });
  });

  describe('unscheduled sends on a port that cannot cancel', () => {
    beforeEach(() => {
      sink.setScheduleAhead(milliseconds(20));
    });

    function deliverDueNow(): number {
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(time.now()), false);
      return port.sent.at(-1)?.timestampMs ?? Number.NaN;
    }

    it('stamps a delivered-now frame behind the last scheduled send, so the frames the port still holds cannot undo it', () => {
      const scheduledAtMs = deliverDueNow();

      sink.deliverNow(frame([4], [0x20]));

      expect(port.sent.at(-1)?.timestampMs).toBeGreaterThan(scheduledAtMs);
    });

    it('keeps a pause gate-off ahead of the stop packet that follows it', () => {
      deliverDueNow();

      sink.deliverNow(frame([4], [0x20]));
      sink.end();

      const [gateOff, stop] = port.sent.slice(-2);
      expect(stop.bytes).toEqual(buildStopPacket());
      expect(stop.timestampMs).toBeGreaterThan(gateOff.timestampMs ?? Number.POSITIVE_INFINITY);
    });

    it('still stamps behind committed frames after a reset, which withdraws nothing from such a port', () => {
      const scheduledAtMs = deliverDueNow();

      sink.reset();
      sink.deliverNow(frame([4], [0x20]));

      expect(port.sent.at(-1)?.timestampMs).toBeGreaterThan(scheduledAtMs);
    });

    it('sends at once when nothing it stamped is still ahead', () => {
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(time.now() - 1000), false);

      sink.deliverNow(frame([4], [0x20]));
      sink.begin({ chipModel: 'mos6581' });

      expect(port.sent.slice(-3).map((sent) => sent.timestampMs)).toEqual([
        undefined,
        undefined,
        undefined,
      ]);
    });
  });

  describe('showText', () => {
    it('sends a display-chars packet straight through the port, uncounted by the delivery stats', () => {
      const statsBefore = sink.stats;

      sink.showText('TEST');

      expect(port.sent.at(-1)).toEqual({
        bytes: buildDisplayCharsPacket('TEST'),
        timestampMs: undefined,
      });
      expect(sink.stats.packetsSent).toBe(statsBefore.packetsSent);
      expect(sink.stats.bytesSent).toBe(statsBefore.bytesSent);
    });
  });

  describe('capabilities', () => {
    it('reports no per-write offsets and the live cancellation and schedule-ahead state', () => {
      port.supportsCancel = true;
      sink.setScheduleAhead(milliseconds(150));

      expect(sink.capabilities).toEqual({
        perWriteOffsets: false,
        cancellation: true,
        scheduleAheadMs: 150,
        preservesWriteOrder: false,
      });
    });
  });

  describe('setScheduleAhead ceiling', () => {
    it('clamps to the uncancellable ceiling when the port cannot cancel pending sends', () => {
      port.supportsCancel = false;

      sink.setScheduleAhead(milliseconds(500));

      expect(sink.capabilities.scheduleAheadMs).toBe(UNCANCELLABLE_SCHEDULE_AHEAD_CEILING_MS);
    });

    it('does not clamp when the port can cancel pending sends', () => {
      port.supportsCancel = true;

      sink.setScheduleAhead(milliseconds(500));

      expect(sink.capabilities.scheduleAheadMs).toBe(500);
    });

    it('re-clamps the window actually sent on a mid-session loss of cancel support, without a fresh setScheduleAhead() call', () => {
      port.supportsCancel = true;
      sink.setScheduleAhead(milliseconds(200));

      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(1_000_000), false);
      expect(port.sent[0].timestampMs).toBeCloseTo(1_000_000 + 200, 6);

      port.supportsCancel = false; // a port swap or reconnect, with no fresh setScheduleAhead() call
      expect(sink.capabilities.scheduleAheadMs).toBe(UNCANCELLABLE_SCHEDULE_AHEAD_CEILING_MS);

      sink.deliver(frame([1], [0x22]), frames(1), milliseconds(1_001_000), false);
      expect(port.sent[1].timestampMs).toBeCloseTo(
        1_001_000 + UNCANCELLABLE_SCHEDULE_AHEAD_CEILING_MS,
        6,
      );
    });

    it('ignores a negative or non-finite value', () => {
      sink.setScheduleAhead(milliseconds(10));

      sink.setScheduleAhead(milliseconds(-5));
      sink.setScheduleAhead(milliseconds(NaN));

      expect(sink.capabilities.scheduleAheadMs).toBe(10);
      expect(warnings).toEqual([
        'ASID sink: ignoring a schedule-ahead of -5 ms.',
        'ASID sink: ignoring a schedule-ahead of NaN ms.',
      ]);
    });

    it('says why it clamped a window the port cannot honour', () => {
      sink.setScheduleAhead(milliseconds(500));

      expect(warnings).toEqual([
        expect.stringMatching(/^ASID sink: clamped schedule-ahead from 500 ms to 40 ms — /),
      ]);
    });
  });

  describe('the host seams', () => {
    it('reports nothing anywhere when no log was supplied', () => {
      const warn = vi.spyOn(console, 'warn');
      const error = vi.spyOn(console, 'error');
      const quiet = createAsidSink(port, { time });

      quiet.setScheduleAhead(milliseconds(-5));
      quiet.setScheduleAhead(milliseconds(500));

      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    });

    it('reads no clock of its own through delivery, retime, readAt and stats', () => {
      const now = vi.spyOn(performance, 'now');
      port.supportsCancel = true;
      port.cancelPendingReturns = true;
      sink.setScheduleAhead(milliseconds(200));

      sink.begin({ chipModel: 'mos6581' });
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(nowMs + 100), false);
      sink.deliverNow(frame([1], [0x22]));
      sink.retime(microseconds(ONE_INTERVAL_US));
      sink.readAt();
      void sink.stats;

      expect(now).not.toHaveBeenCalled();
    });
  });

  describe('retime on tempo change', () => {
    it('cancels and re-times every still-committed send once, at the new interval, with a port that can cancel', () => {
      port.supportsCancel = true;
      port.cancelPendingReturns = true;
      sink.setScheduleAhead(milliseconds(200));
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(1_000_000), false);
      sink.deliver(frame([1], [0x22]), frames(1), milliseconds(1_000_020), false);
      const committed = port.sent.map((p) => p.bytes);

      sink.retime(microseconds(ONE_INTERVAL_US / 1.2));

      expect(port.cancelPendingCallCount).toBe(1);
      const resent = port.sent.slice(-2);
      expect(resent.map((p) => p.bytes)).toEqual(committed);
      const newIntervalMs = ONE_INTERVAL_US / 1.2 / 1000;
      expect((resent[1].timestampMs ?? 0) - (resent[0].timestampMs ?? 0)).toBeCloseTo(
        newIntervalMs,
        6,
      );
    });

    it('never calls cancelPending with a port that cannot cancel', () => {
      port.supportsCancel = false;
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(1_000_000), false);
      const before = port.sent.length;

      sink.retime(microseconds(ONE_INTERVAL_US));

      expect(port.cancelPendingCallCount).toBe(0);
      expect(port.sent.length).toBe(before);
    });

    it('does not resend when cancelPending() reports it did not actually cancel anything', () => {
      port.supportsCancel = true;
      port.cancelPendingReturns = false;
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(1_000_000), false);
      const before = port.sent.length;

      sink.retime(microseconds(ONE_INTERVAL_US));

      expect(port.cancelPendingCallCount).toBe(1);
      expect(port.sent.length).toBe(before);
    });

    it('re-times only the sends still in the future, never one whose delivery time has already passed', () => {
      port.supportsCancel = true;
      port.cancelPendingReturns = true;
      sink.setScheduleAhead(milliseconds(200));
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(time.now() - 1000), false); // already past due
      sink.deliver(frame([1], [0x22]), frames(1), milliseconds(1_000_000), false);
      const before = port.sent.length;

      sink.retime(microseconds(ONE_INTERVAL_US));

      expect(port.sent.length).toBe(before + 1);
    });

    it('records how far the furthest-out committed send reached past the cancel request', () => {
      port.supportsCancel = true;
      port.cancelPendingReturns = true;
      const nowMs = time.now();
      sink.setScheduleAhead(milliseconds(200));
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(nowMs), false);
      sink.deliver(frame([1], [0x22]), frames(1), milliseconds(nowMs), false);

      sink.retime(microseconds(ONE_INTERVAL_US));

      expect(sink.stats.lastCancelLatencyMs).toBeGreaterThan(100);
      expect(sink.stats.lastCancelLatencyMs).toBeLessThan(300);
    });

    it('counts every re-sent packet toward packetsSent and bytesSent, not only the original sends', () => {
      port.supportsCancel = true;
      port.cancelPendingReturns = true;
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(1_000_000), false);
      sink.deliver(frame([1], [0x22]), frames(1), milliseconds(1_000_020), false);
      const statsBefore = sink.stats;

      sink.retime(microseconds(ONE_INTERVAL_US));

      const resent = port.sent.slice(-2);
      expect(sink.stats.packetsSent).toBe(statsBefore.packetsSent + resent.length);
      expect(sink.stats.bytesSent).toBe(
        statsBefore.bytesSent + resent.reduce((sum, p) => sum + p.bytes.length, 0),
      );
    });

    it('falls back to -1 on a mid-session swap to a port that cannot cancel', () => {
      port.supportsCancel = true;
      port.cancelPendingReturns = true;
      sink.setScheduleAhead(milliseconds(200));
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(time.now()), false);
      sink.retime(microseconds(ONE_INTERVAL_US));
      expect(sink.stats.lastCancelLatencyMs).toBeGreaterThan(-1);

      port.supportsCancel = false;

      expect(sink.stats.lastCancelLatencyMs).toBe(-1);
    });
  });

  describe('a sixteen-times tune, frames 1.25 ms apart', () => {
    const FRAME_MS = 1.25;
    const FRAME_COUNT = 60;

    it.each([15, 30])(
      'tracks every outstanding send, warns of nothing, and re-sends all of them on a tempo change, with %i ms ahead',
      (aheadMs) => {
        port.supportsCancel = true;
        port.cancelPendingReturns = true;
        sink.setScheduleAhead(milliseconds(aheadMs));
        sink.begin({ chipModel: 'mos6581' });
        const startMs = nowMs;
        for (let index = 0; index < FRAME_COUNT; index++) {
          nowMs = startMs + index * FRAME_MS;
          sink.deliver(frame([0], [index & 0xff]), frames(index), milliseconds(nowMs), false);
        }
        const outstanding = port.sent.filter(
          (packet) => packet.timestampMs !== undefined && packet.timestampMs > nowMs,
        ).length;
        expect(outstanding).toBeGreaterThan(8);

        expect(sink.stats.inFlight).toBe(outstanding);
        expect(warnings).toEqual([]);

        const before = port.sent.length;
        sink.retime(microseconds(FRAME_MS * 1000));

        expect(port.sent.length - before).toBe(outstanding);
      },
    );
  });

  describe('reset', () => {
    it('cancels whatever the port still holds, without sending a stop packet or leaving anything for a later retime to catch', () => {
      port.supportsCancel = true;
      port.cancelPendingReturns = true;
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(1_000_000), false);
      const sentBefore = port.sent.length;

      sink.reset();

      expect(port.cancelPendingCallCount).toBe(1);
      expect(sink.readAt().inFlight).toBe(0);
      sink.retime(microseconds(ONE_INTERVAL_US)); // nothing left to retime
      expect(port.cancelPendingCallCount).toBe(1); // retime found nothing outstanding — no second call
      expect(port.sent.length).toBe(sentBefore);
    });

    it('never calls cancelPending on a port that cannot cancel, but still clears local bookkeeping', () => {
      port.supportsCancel = false;
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(1_000_000), false);

      sink.reset();

      expect(port.cancelPendingCallCount).toBe(0);
      expect(sink.readAt().inFlight).toBe(0);
    });
  });

  describe('readAt', () => {
    it('reports unknown consumption with the live outstanding-send depth, pruning what has become due', () => {
      nowMs = 1_000_000;
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(1_000_100), false);
      sink.deliver(frame([1], [0x22]), frames(1), milliseconds(1_000_200), false);

      expect(sink.readAt()).toEqual({ kind: 'unknown', inFlight: 2 });

      nowMs = 1_000_250; // both now due

      expect(sink.readAt()).toEqual({ kind: 'unknown', inFlight: 0 });
    });
  });

  describe('deliver packs immediately', () => {
    it('packs a delivered frame to bytes right away, so mutating the shared buffers afterward cannot change what was already sent', () => {
      const buffer = frame([0], [0x11]);
      const expectedBytesForA = buildSidDataPacket({
        count: buffer.count,
        registers: buffer.registers.slice(),
        values: buffer.values.slice(),
        offsetsUs: buffer.offsetsUs.slice(),
      });

      sink.deliver(buffer, frames(0), milliseconds(1_000_000), false);

      // core reuses the same buffer for the next frame's writes
      buffer.registers.set([1]);
      buffer.values.set([0x22]);

      sink.deliver(buffer, frames(1), milliseconds(1_000_020), false);

      expect(port.sent[0].bytes).toEqual(expectedBytesForA);
      expect(port.sent[0].bytes).not.toEqual(port.sent[1].bytes);
    });
  });

  describe('committed sends own their bytes', () => {
    it('re-sends on a retime exactly the bytes each send carried, even for a port that keeps the reference it was given', () => {
      const kept: Uint8Array[] = [];
      const resentAtRetime: Uint8Array[] = [];
      let retiming = false;
      const keepingPort: MidiOutputPort = {
        portId: 'keeping',
        supportsCancel: true,
        send(bytes) {
          kept.push(bytes);
          if (retiming) resentAtRetime.push(Uint8Array.from(bytes));
        },
        cancelPending: () => true,
      };
      const keepingSink = createAsidSink(keepingPort, { time, scheduleAheadMs: milliseconds(200) });
      const wanted = [
        frame([0], [0x11]),
        frame([1, 4, 4], [0x22, 0x21, 0x20]),
        frame([24], [0x0f]),
        frame([0, 1, 2, 3, 4], [1, 2, 3, 4, 5]),
      ].map((f) => {
        keepingSink.deliver(f, frames(0), milliseconds(1_000_000), false);
        return buildSidDataPacket(f);
      });

      expect(kept.map((bytes) => Uint8Array.from(bytes))).toEqual(wanted);

      retiming = true;
      keepingSink.retime(microseconds(ONE_INTERVAL_US));

      expect(resentAtRetime).toEqual(wanted);
    });
  });

  describe('passedCount and replaceFrom', () => {
    it('count deliveries but not delivered-now frames, and replaceFrom leaves the port untouched', () => {
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(1_000_000), false);
      sink.deliverNow(frame([4], [0x20]));
      sink.deliver(frame([1], [0x22]), frames(1), milliseconds(1_000_020), false);
      const sentBefore = port.sent.length;

      expect(sink.passedCount()).toBe(2);
      expect(sink.replaceFrom(0)).toBe(2);
      expect(port.sent.length).toBe(sentBefore);
    });
  });

  describe('stats', () => {
    it('counts packets and bytes across the control and frame paths, but not showText', () => {
      sink.begin({ chipModel: 'mos6581' }); // chip-type + start: 2
      sink.deliver(frame([0], [0x11]), frames(0), milliseconds(1_000_000), false); // 1
      sink.deliverNow(frame([4], [0x20])); // 1
      sink.showText('HI'); // uncounted

      expect(port.sent.length).toBe(5);
      const stats = sink.stats;
      expect(stats.packetsSent).toBe(4);
      expect(stats.bytesSent).toBe(
        port.sent.slice(0, 4).reduce((sum, p) => sum + p.bytes.length, 0),
      );
    });
  });
});

describe('a holding ASID sink', () => {
  const HOLD_MS = 100;
  const AHEAD_MS = 10;
  const START_MS = 10_000;
  const FRAME_MS = 20;
  const FRAME_COUNT = 5;

  let port: FakeMidiOutputPort;
  let sink: AsidSink;

  beforeEach(() => {
    nowMs = START_MS;
    warnings = [];
    port = new FakeMidiOutputPort();
    port.supportsCancel = true;
    port.cancelPendingReturns = true;
    sink = createHolding();
  });

  function createHolding(holdMs = HOLD_MS): AsidSink {
    return createAsidSink(port, {
      time,
      log: recordingLog,
      scheduleAheadMs: milliseconds(AHEAD_MS),
      holdMs: milliseconds(holdMs),
    });
  }

  const tagged = (tag: number): SidFrame => frame([0], [tag]);

  /** The delivery time of the frame at `position`: its due time plus the schedule-ahead. */
  const stampOf = (position: number): number => START_MS + FRAME_MS * (position + 1) + AHEAD_MS;

  function deliver(position: number, tag = position): void {
    const dueAtMs = milliseconds(stampOf(position) - AHEAD_MS);
    sink.deliver(tagged(tag), frames(position), dueAtMs, false);
  }

  function deliverAll(): void {
    for (let position = 0; position < FRAME_COUNT; position++) deliver(position);
  }

  const packetOf = (position: number, tag = position): SentPacket => ({
    bytes: buildSidDataPacket(tagged(tag)),
    timestampMs: stampOf(position),
  });

  it('counts a frame as passed once its delivery time, not its due time, has come', () => {
    deliverAll();
    expect(sink.passedCount()).toBe(0);

    nowMs = stampOf(1) - 1;
    expect(sink.passedCount()).toBe(1);

    nowMs = stampOf(1);
    expect(sink.passedCount()).toBe(2);
  });

  it.each([
    ['some', 3, 3],
    ['none', 0, 1],
  ])(
    'keeping %s of the held frames, cancels and sends the kept ones again at their own times',
    (_label, fromCount, resume) => {
      deliverAll();
      nowMs = stampOf(0);
      const sentBefore = port.sent.length;
      const statsBefore = sink.stats;

      expect(sink.replaceFrom(fromCount)).toBe(resume);

      expect(port.cancelPendingCallCount).toBe(1);
      const resent = port.sent.slice(sentBefore);
      expect(resent).toEqual([1, 2].slice(0, resume - 1).map((position) => packetOf(position)));
      expect(sink.stats.packetsSent).toBe(statsBefore.packetsSent + resent.length);
      expect(sink.stats.inFlight).toBe(resent.length);
      expect(sink.passedCount()).toBe(1);
      expect(sink.replaceFrom(Number.MAX_SAFE_INTEGER)).toBe(resume);
    },
  );

  it.each([FRAME_COUNT, Number.MAX_SAFE_INTEGER])(
    'keeping all of them (from %i), answers with the delivery count and touches nothing',
    (fromCount) => {
      deliverAll();
      const sentBefore = port.sent.length;

      expect(sink.replaceFrom(fromCount)).toBe(FRAME_COUNT);

      expect(port.cancelPendingCallCount).toBe(0);
      expect(port.sent.length).toBe(sentBefore);
      expect(sink.stats.inFlight).toBe(FRAME_COUNT);
    },
  );

  it('counts the replacements from where they began, and takes them back in turn', () => {
    deliverAll();
    sink.replaceFrom(2);
    deliver(2, 0x42);
    deliver(3, 0x43);
    const sentBefore = port.sent.length;

    expect(sink.replaceFrom(3)).toBe(3);

    expect(port.sent.slice(sentBefore)).toEqual([packetOf(0), packetOf(1), packetOf(2, 0x42)]);
  });

  it('sends nothing again and counts everything as passed when the cancel finds nothing', () => {
    deliverAll();
    port.cancelPendingReturns = false;
    const sentBefore = port.sent.length;

    expect(sink.replaceFrom(1)).toBe(FRAME_COUNT);

    expect(port.sent.length).toBe(sentBefore);
    expect(sink.passedCount()).toBe(FRAME_COUNT);
    expect(sink.stats.inFlight).toBe(0);
  });

  it('behaves as with no hold on a port that cannot cancel', () => {
    port.supportsCancel = false;
    deliverAll();
    const sentBefore = port.sent.length;

    expect(sink.passedCount()).toBe(FRAME_COUNT);
    expect(sink.replaceFrom(0)).toBe(FRAME_COUNT);
    expect(port.cancelPendingCallCount).toBe(0);
    expect(port.sent.length).toBe(sentBefore);
  });

  it('never lets the passed count go back when the port gets cancel support again', () => {
    deliverAll();
    port.supportsCancel = false;
    expect(sink.passedCount()).toBe(FRAME_COUNT);

    port.supportsCancel = true;

    expect(sink.passedCount()).toBe(FRAME_COUNT);
    expect(sink.replaceFrom(0)).toBe(FRAME_COUNT);
  });

  it('keeps sending what an earlier run left in the port, without counting it in the new one', () => {
    deliver(0);
    sink.begin({ chipModel: 'mos6581' });
    expect(sink.passedCount()).toBe(0);
    deliver(1);
    const sentBefore = port.sent.length;

    expect(sink.replaceFrom(0)).toBe(0);

    expect(port.sent.slice(sentBefore)).toEqual([packetOf(0)]);
  });

  it('miscounts none of a stream of frames 1.25 ms apart, delivered 60 ms ahead', () => {
    const intervalMs = 1.25;
    const leadMs = 60;
    const total = 400;
    sink = createHolding(leadMs);
    for (let index = 0; index < total; index++) {
      nowMs = START_MS + index * intervalMs;
      sink.deliver(tagged(index & 0x7f), frames(index), milliseconds(nowMs + leadMs), false);
      const released = Math.max(0, Math.floor(index - (leadMs + AHEAD_MS) / intervalMs) + 1);
      expect(sink.passedCount()).toBe(released);
    }
    expect(warnings).toEqual([]);
  });

  it('cancels nothing while the port may hold a send the full ring gave up', () => {
    sink = createHolding(1);
    const total = 40;
    for (let position = 0; position < total; position++) deliver(position);
    expect(warnings).toHaveLength(1);
    expect(sink.passedCount()).toBeGreaterThan(0);

    expect(sink.replaceFrom(sink.passedCount())).toBe(total);
    expect(port.cancelPendingCallCount).toBe(0);

    nowMs = stampOf(total - sink.stats.inFlight - 1);
    expect(sink.replaceFrom(total - 1)).toBe(total - 1);
    expect(port.cancelPendingCallCount).toBe(1);
  });

  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])(
    'ignores a hold of %s ms and says so',
    (holdMs) => {
      sink = createHolding(holdMs);
      deliverAll();

      expect(sink.passedCount()).toBe(FRAME_COUNT);
      expect(warnings).toEqual([`ASID sink: ignoring a hold of ${holdMs} ms.`]);
    },
  );
});

import { describe, expect, it } from 'vitest';
import {
  createLaneMemory,
  IMMEDIATE_SLOTS,
  LaneConsumer,
  LaneProducer,
  READINGS_CAPACITY,
  SCHEDULED_SLOTS,
  SLOT_BYTES,
} from './lanes.js';

function lanes(): { producer: LaneProducer; consumer: LaneConsumer } {
  const memory = createLaneMemory();
  return { producer: new LaneProducer(memory), consumer: new LaneConsumer(memory) };
}

/** The bytes of the packet the last successful peek found. */
function head(consumer: LaneConsumer): number[] {
  return Array.from(
    consumer.headData.subarray(consumer.headOffset, consumer.headOffset + consumer.headLength),
  );
}

describe('the scheduled lane', () => {
  it('hands packets back oldest first with their bytes and timestamps, across many laps of the ring', () => {
    const { producer, consumer } = lanes();
    const total = SCHEDULED_SLOTS * 3 + 17;
    let read = 0;
    for (let written = 0; written < total; written++) {
      expect(
        producer.writeScheduled(Uint8Array.of(written & 0x7f, (written >> 7) & 0x7f), written),
      ).toBe(true);
      // Keep the lane about half full so the sequences cross the ring's end repeatedly.
      if (written - read >= SCHEDULED_SLOTS / 2) {
        for (let i = 0; i < SCHEDULED_SLOTS / 4; i++, read++) {
          expect(consumer.peekScheduled()).toBe(true);
          expect(head(consumer)).toEqual([read & 0x7f, (read >> 7) & 0x7f]);
          expect(consumer.headTimestampMs).toBe(read);
          consumer.popScheduled();
        }
      }
    }
    while (consumer.peekScheduled()) {
      expect(consumer.headTimestampMs).toBe(read++);
      consumer.popScheduled();
    }
    expect(read).toBe(total);
    expect(producer.pending).toBe(0);
  });

  it('copies the bytes at the send: changing the source afterwards changes nothing', () => {
    const { producer, consumer } = lanes();
    const bytes = Uint8Array.of(1, 2, 3);
    producer.writeScheduled(bytes, 5);
    bytes.fill(0);
    consumer.peekScheduled();
    expect(head(consumer)).toEqual([1, 2, 3]);
  });

  it('drops a send when the lane is full, counts it, and takes sends again once there is room', () => {
    const { producer, consumer } = lanes();
    for (let i = 0; i < SCHEDULED_SLOTS; i++)
      expect(producer.writeScheduled(Uint8Array.of(i & 0x7f), i)).toBe(true);
    expect(producer.writeScheduled(Uint8Array.of(1), 999)).toBe(false);
    expect(producer.writeScheduled(Uint8Array.of(1), 999)).toBe(false);
    expect(producer.dropped).toBe(2);
    expect(producer.pending).toBe(SCHEDULED_SLOTS);

    consumer.peekScheduled();
    consumer.popScheduled();
    expect(producer.writeScheduled(Uint8Array.of(1), 1000)).toBe(true);
    expect(producer.dropped).toBe(2);
  });

  it('throws RangeError for a packet longer than a slot, and takes one exactly a slot long', () => {
    const { producer, consumer } = lanes();
    expect(() => producer.writeScheduled(new Uint8Array(SLOT_BYTES + 1), 0)).toThrow(RangeError);
    expect(() => producer.writeImmediate(new Uint8Array(SLOT_BYTES + 1))).toThrow(RangeError);
    expect(producer.writeScheduled(new Uint8Array(SLOT_BYTES).fill(7), 0)).toBe(true);
    consumer.peekScheduled();
    expect(consumer.headLength).toBe(SLOT_BYTES);
    expect(producer.pending).toBe(1);
  });
});

describe('the immediate lane', () => {
  it('is a lane of its own, in send order, with fewer slots', () => {
    const { producer, consumer } = lanes();
    producer.writeScheduled(Uint8Array.of(9), 0);
    for (let i = 0; i < IMMEDIATE_SLOTS; i++)
      expect(producer.writeImmediate(Uint8Array.of(i))).toBe(true);
    expect(producer.writeImmediate(Uint8Array.of(99))).toBe(false);
    expect(producer.dropped).toBe(1);

    for (let i = 0; i < IMMEDIATE_SLOTS; i++) {
      expect(consumer.peekImmediate()).toBe(true);
      expect(head(consumer)).toEqual([i]);
      consumer.popImmediate();
    }
    expect(consumer.peekImmediate()).toBe(false);
    expect(consumer.peekScheduled()).toBe(true);
  });
});

describe('cancel', () => {
  it('withdraws what was scheduled before it, returns whether there was anything, and spares later sends', () => {
    const { producer, consumer } = lanes();
    expect(producer.cancelScheduled()).toBe(false);

    producer.writeScheduled(Uint8Array.of(1), 10);
    producer.writeScheduled(Uint8Array.of(2), 20);
    expect(producer.cancelScheduled()).toBe(true);
    producer.writeScheduled(Uint8Array.of(3), 30);
    consumer.applyCancel();

    expect(consumer.peekScheduled()).toBe(true);
    expect(head(consumer)).toEqual([3]);
    consumer.popScheduled();
    expect(consumer.peekScheduled()).toBe(false);
    expect(producer.cancelScheduled()).toBe(false);
  });

  it('does not touch the immediate lane, and does not recall what was already released', () => {
    const { producer, consumer } = lanes();
    producer.writeScheduled(Uint8Array.of(1), 10);
    consumer.peekScheduled();
    consumer.popScheduled();
    producer.writeImmediate(Uint8Array.of(7));
    expect(producer.cancelScheduled()).toBe(false);
    consumer.applyCancel();
    expect(consumer.peekImmediate()).toBe(true);
    expect(head(consumer)).toEqual([7]);
  });

  it('is told of to a release thread that is spinning, which then looks at it before releasing', () => {
    const { producer, consumer } = lanes();
    expect(consumer.hasUrgent()).toBe(false);
    producer.writeScheduled(Uint8Array.of(1), 10);
    expect(consumer.hasUrgent()).toBe(false);
    producer.cancelScheduled();
    expect(consumer.hasUrgent()).toBe(true);
    consumer.applyCancel();
    expect(consumer.hasUrgent()).toBe(false);
    producer.writeImmediate(Uint8Array.of(1));
    expect(consumer.hasUrgent()).toBe(true);
  });
});

describe('the readings ring', () => {
  it('hands readings back oldest first, once each', () => {
    const { producer, consumer } = lanes();
    consumer.recordReading(1, 1.5);
    consumer.recordReading(2, 2.5);
    const seen: number[][] = [];
    expect(
      producer.drainReadings((timestampMs, releasedAtMs) => seen.push([timestampMs, releasedAtMs])),
    ).toBe(2);
    expect(seen).toEqual([
      [1, 1.5],
      [2, 2.5],
    ]);
    expect(producer.drainReadings(() => seen.push([]))).toBe(0);
  });

  it('keeps the newest readings, in order, when the writer has lapped the reader', () => {
    const { producer, consumer } = lanes();
    const total = READINGS_CAPACITY + 1500;
    for (let i = 0; i < total; i++) consumer.recordReading(i, i + 0.5);
    const timestamps: number[] = [];
    const count = producer.drainReadings((timestampMs, releasedAtMs) => {
      expect(releasedAtMs).toBe(timestampMs + 0.5);
      timestamps.push(timestampMs);
    });
    expect(count).toBeGreaterThanOrEqual(READINGS_CAPACITY - 1);
    expect(count).toBeLessThanOrEqual(READINGS_CAPACITY);
    expect(timestamps.at(-1)).toBe(total - 1);
    expect(timestamps).toEqual(Array.from({ length: count }, (_, i) => total - count + i));
  });
});

describe('close', () => {
  it('shows the release thread a closing flag it can see while it spins', () => {
    const { producer, consumer } = lanes();
    expect(consumer.isClosing()).toBe(false);
    producer.close();
    expect(consumer.isClosing()).toBe(true);
    expect(consumer.hasUrgent()).toBe(true);
  });
});

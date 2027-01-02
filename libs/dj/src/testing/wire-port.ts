import {
  ASID_MSG_SID_DATA,
  ASID_MSG_SID_TYPE,
  ASID_MSG_START,
  ASID_MSG_STOP,
  ASID_SLOT_TO_REGISTER,
  type MidiOutputPort,
} from '@sidablist/asid';
import type { TimeSource } from '@sidablist/core';

/** Spec-only. One packet as it went on the wire. */
export interface WirePacket {
  readonly kind: 'type' | 'start' | 'stop' | 'frame' | 'other';
  /** When the sender asked for it to go out; the moment it was sent when it asked for none. */
  readonly stampMs: number;
  /** What a frame writes, by register, a doubled control write by its second byte. Empty otherwise. */
  readonly registers: ReadonlyMap<number, number>;
}

interface Sent extends WirePacket {
  readonly atMs: number;
}

const KINDS: Readonly<Record<number, WirePacket['kind']>> = {
  [ASID_MSG_SID_TYPE]: 'type',
  [ASID_MSG_START]: 'start',
  [ASID_MSG_STOP]: 'stop',
  [ASID_MSG_SID_DATA]: 'frame',
};

/** A SID data packet's writes: two four-byte masks, seven slots a byte, then a value per slot set. */
function registersOf(packet: Uint8Array): Map<number, number> {
  const registers = new Map<number, number>();
  let next = 11;
  ASID_SLOT_TO_REGISTER.forEach((register, slot) => {
    const byte = Math.floor(slot / 7);
    const bit = 1 << (slot % 7);
    if ((packet[3 + byte] & bit) === 0) return;
    const high = (packet[7 + byte] & bit) === 0 ? 0 : 0x80;
    registers.set(register, packet[next++] | high);
  });
  return registers;
}

/**
 * Spec-only. A port that can cancel: a packet goes on the wire once its stamp has come, or at once,
 * and a cancel withdraws those still waiting.
 */
export class WirePort implements MidiOutputPort {
  readonly portId = 'wire';
  readonly supportsCancel = true;
  private readonly arrived: Sent[] = [];
  private pending: Sent[] = [];

  constructor(private readonly time: TimeSource) {}

  send(bytes: Uint8Array, timestampMs?: number): void {
    this.release();
    const now = this.time.now();
    const stampMs = timestampMs ?? now;
    const kind = KINDS[bytes[2]] ?? 'other';
    const registers = kind === 'frame' ? registersOf(bytes) : new Map<number, number>();
    const packet = { kind, stampMs, registers, atMs: Math.max(stampMs, now) };
    (stampMs > now ? this.pending : this.arrived).push(packet);
  }

  cancelPending(): boolean {
    this.release();
    const cancelled = this.pending.length > 0;
    this.pending = [];
    return cancelled;
  }

  /** What has reached the wire by now, in order of time. */
  wire(): readonly WirePacket[] {
    this.release();
    // The sort is stable: packets of one moment stay in the order they were sent.
    return [...this.arrived].sort((a, b) => a.atMs - b.atMs);
  }

  private release(): void {
    const now = this.time.now();
    const waiting: Sent[] = [];
    for (const packet of this.pending) (packet.atMs <= now ? this.arrived : waiting).push(packet);
    this.pending = waiting;
  }
}

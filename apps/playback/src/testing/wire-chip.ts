import {
  ASID_MSG_SID_DATA,
  ASID_MSG_START,
  ASID_MSG_STOP,
  ASID_SLOT_TO_REGISTER,
} from '@sidablist/asid';
import type { DoublePort, SentPacket } from './doubles.js';

const REGISTERS = 25;
const GATE_REGISTERS = [4, 11, 18];
const VOLUME_REGISTER = 24;
const PRESENT_AT = 3;
const HIGH_BITS_AT = 7;
const VALUES_AT = 11;

/** Applies one SID data packet to the registers: `writeSidDataPacket` undone. */
function apply(registers: Uint8Array, bytes: readonly number[]): void {
  let value = VALUES_AT;
  for (let slot = 0; slot < ASID_SLOT_TO_REGISTER.length; slot++) {
    const group = (slot / 7) | 0;
    const bit = 1 << (slot % 7);
    if ((bytes[PRESENT_AT + group] & bit) === 0) continue;
    const high = (bytes[HIGH_BITS_AT + group] & bit) === 0 ? 0 : 0x80;
    registers[ASID_SLOT_TO_REGISTER[slot]] = bytes[value++] | high;
  }
}

const gatesOpen = (registers: Uint8Array): boolean =>
  GATE_REGISTERS.some((register) => (registers[register] & 1) !== 0);

/** One packet as it reaches the chip. */
export interface WireStep {
  readonly kind: 'start' | 'stop' | 'frame';
  readonly atMs: number;
  /** Whether any gate is open once it has arrived. */
  readonly gatesOpen: boolean;
}

/** A moment voice 1's gate opened, and the tune that opened it. */
export interface Onset {
  readonly atMs: number;
  readonly mark: number;
}

/** Spec-only. The chip at the far end of a port: its packets replayed in the order they reach it. */
export class WireChip {
  constructor(private readonly ports: () => readonly DoublePort[]) {}

  /** Every packet of every port opened on the device, in the order of their moments. */
  packets(): SentPacket[] {
    return this.ports()
      .flatMap((port) => port.sent)
      .sort((a, b) => a.atMs - b.atMs);
  }

  private registersAt(atMs: number): Uint8Array {
    const registers = new Uint8Array(REGISTERS);
    for (const packet of this.packets()) {
      if (packet.atMs > atMs) break;
      if (packet.bytes[2] === ASID_MSG_SID_DATA) apply(registers, packet.bytes);
    }
    return registers;
  }

  /** The mark of the tune that sounds at this moment; null with every gate closed or no volume. */
  markAt(atMs: number): number | null {
    const registers = this.registersAt(atMs);
    const audible = gatesOpen(registers) && (registers[VOLUME_REGISTER] & 0x0f) > 0;
    return audible ? registers[1] : null;
  }

  /** Whether any voice's gate is open at this moment. */
  gatesOpenAt(atMs: number): boolean {
    return gatesOpen(this.registersAt(atMs));
  }

  /** When frames were due. */
  frames(): number[] {
    return this.packets()
      .filter((packet) => packet.bytes[2] === ASID_MSG_SID_DATA)
      .map((packet) => packet.atMs);
  }

  /** The frames, starts and stops in the order they arrive. */
  steps(): WireStep[] {
    const registers = new Uint8Array(REGISTERS);
    return this.packets().flatMap((packet): WireStep[] => {
      const message = packet.bytes[2];
      if (message === ASID_MSG_SID_DATA) apply(registers, packet.bytes);
      const kind =
        message === ASID_MSG_SID_DATA
          ? 'frame'
          : message === ASID_MSG_START
            ? 'start'
            : message === ASID_MSG_STOP
              ? 'stop'
              : null;
      return kind === null ? [] : [{ kind, atMs: packet.atMs, gatesOpen: gatesOpen(registers) }];
    });
  }

  /** Where starts and stops fell. */
  transport(): WireStep[] {
    return this.steps().filter((step) => step.kind !== 'frame');
  }

  onsets(): Onset[] {
    const registers = new Uint8Array(REGISTERS);
    const onsets: Onset[] = [];
    for (const packet of this.packets()) {
      if (packet.bytes[2] !== ASID_MSG_SID_DATA) continue;
      const was = registers[4] & 1;
      apply(registers, packet.bytes);
      if (was === 0 && (registers[4] & 1) !== 0) {
        onsets.push({ atMs: packet.atMs, mark: registers[1] });
      }
    }
    return onsets;
  }
}

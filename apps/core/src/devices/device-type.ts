import type { Device } from '../model/types.js';

export interface SoundConnection {
  readonly sink: 'asid';
  readonly transport: 'midi';
}

export interface QueryConnection {
  readonly transport: 'serial';
}

/** What a make of hardware is: how sound reaches it, and what it can say about itself. Core names no make. */
export interface DeviceType {
  readonly id: string;
  readonly label: string;
  /** ASID over MIDI is the first. */
  readonly sound: SoundConnection;
  /** Optional connection for questions; none in Bootstrap. */
  readonly query: QueryConnection | null;
  /** What it can report: partial or nothing. */
  readonly reports: {
    readonly clock: boolean;
    readonly chips: boolean;
    readonly name: boolean;
  };
}

/** What the UI may see of a type. */
export interface DeviceTypeInfo {
  readonly id: string;
  readonly label: string;
}

export interface DeviceEntry {
  readonly output: string;
  readonly device: Device | null;
  readonly present: boolean;
}

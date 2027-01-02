import { MAX_DEVICE_NAME } from '../devices/device-rules.js';
import { readEngineCommand } from '../engine/read-command.js';
import type { ChipModel, Device } from '../model/types.js';
import type { PlaybackInbound } from './messages.js';

const MAX_DEVICE_ID = 64;
const MAX_NAME = 200;
const MAX_CHIPS = 3;

/**
 * The door. The message `value` holds, rebuilt from the fields this contract names, or null when any
 * is missing, of the wrong type or out of range. Playback acts on nothing it has not passed.
 */
export function readPlaybackInbound(value: unknown): PlaybackInbound | null {
  try {
    return readMessage(value) ?? null;
  } catch {
    // A getter or a revoked proxy can throw on the way through; that is a refusal too.
    return null;
  }
}

function readMessage(value: unknown): PlaybackInbound | undefined {
  if (!isRecord(value)) return undefined;
  const kind = value['kind'];
  switch (kind) {
    case 'devices': {
      const devices = readDevices(value['devices']);
      return devices ? { kind, devices } : undefined;
    }
    case 'test': {
      const device = readText(value['device'], MAX_DEVICE_ID);
      const { on } = value;
      return device !== undefined && typeof on === 'boolean' ? { kind, device, on } : undefined;
    }
    case 'engine': {
      const command = readEngineCommand(value['command']);
      return command ? { kind, command } : undefined;
    }
    case 'inject-late-frame':
    case 'reset-timing':
      return { kind };
    default:
      return undefined;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readText(value: unknown, max: number): string | undefined {
  return typeof value === 'string' && value.length >= 1 && value.length <= max ? value : undefined;
}

function readChip(value: unknown): ChipModel | undefined {
  return value === '6581' || value === '8580' ? value : undefined;
}

function readChips(value: unknown): ChipModel[] | undefined {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_CHIPS) return undefined;
  const chips: ChipModel[] = [];
  for (const entry of value) {
    const chip = readChip(entry);
    if (chip === undefined) return undefined;
    chips.push(chip);
  }
  return chips;
}

function readDevice(value: unknown): Device | undefined {
  if (!isRecord(value)) return undefined;
  const id = readText(value['id'], MAX_DEVICE_ID);
  const output = readText(value['output'], MAX_NAME);
  const name = readText(value['name'], MAX_DEVICE_NAME);
  const chips = readChips(value['chips']);
  const { type, clock, on } = value;
  if (id === undefined || output === undefined || name === undefined || !chips) return undefined;
  if (type !== null && typeof type !== 'string') return undefined;
  if (clock !== 'pal' && clock !== 'ntsc') return undefined;
  if (typeof on !== 'boolean') return undefined;
  return { id, output, name, type, clock, chips, on };
}

/** Iterates the list rather than mapping it, so a hole is read, and refused, like any bad entry. */
function readDevices(value: unknown): Device[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const devices: Device[] = [];
  for (const entry of value) {
    const device = readDevice(entry);
    if (device === undefined) return undefined;
    devices.push(device);
  }
  return devices;
}

import type {
  ClipMove,
  EngineClip,
  EngineCommand,
  EngineDeck,
  EngineStart,
  TempoRatio,
  TuneKey,
  Voice,
} from './types.js';

const MAX_ID = 64;
const MAX_DEVICE_ID = 200;
const MAX_SUBTUNE = 256;
const MAX_BYTES = 1024 * 1024;
const MAX_WAIT = 64;
const MAX_DECKS = 64;
const MAX_CLIPS = 4096;
const SID_HASH = /^[A-Za-z0-9_-]{1,64}$/;

/** A reader answers `undefined` for what it refuses, since null is a value some fields accept. */
type Reader<T> = (value: unknown) => T | undefined;

/**
 * The door. The command `value` holds, rebuilt from the fields this contract names, or null when any is missing, of the
 * wrong type or out of range. Playback acts on nothing it has not passed.
 */
export function readEngineCommand(value: unknown): EngineCommand | null {
  try {
    return readCommand(value) ?? null;
  } catch {
    // A getter or a revoked proxy can throw on the way through; that is a refusal too.
    return null;
  }
}

function readCommand(value: unknown): EngineCommand | undefined {
  if (!isRecord(value)) return undefined;
  const kind = value['kind'];
  switch (kind) {
    case 'arrange': {
      const decks = readList(value['decks'], MAX_DECKS, readDeck);
      const moves = readList(value['moves'], MAX_CLIPS, readMove);
      const gone = readList(value['gone'], MAX_CLIPS, readId);
      return decks && moves && gone ? { kind, decks, moves, gone } : undefined;
    }
    case 'mix': {
      const { auto, hold } = value;
      return typeof auto === 'boolean' && (hold === 'beat' || hold === 'tempo')
        ? { kind, auto, hold }
        : undefined;
    }
    case 'tempo': {
      const { bpm } = value;
      return typeof bpm === 'number' && Number.isFinite(bpm) && bpm > 0 ? { kind, bpm } : undefined;
    }
    case 'lead':
    case 'stop': {
      const deck = value['deck'] === null ? null : readId(value['deck']);
      return deck !== undefined ? { kind, deck } : undefined;
    }
    case 'give-tune': {
      const sidHash = readSidHash(value['sidHash']);
      const bytes = readBytes(value['bytes']);
      return sidHash !== undefined && bytes ? { kind, sidHash, bytes } : undefined;
    }
    case 'ready-tunes': {
      const tunes = readList(value['tunes'], MAX_CLIPS, readTune);
      return tunes ? { kind, tunes } : undefined;
    }
    case 'launch': {
      const starts = readList(value['starts'], MAX_DECKS, readStart);
      const wait = readWhole(value['wait'], 0, MAX_WAIT);
      return starts && wait !== undefined ? { kind, starts, wait } : undefined;
    }
    case 'cancel':
    case 'pause':
    case 'restart': {
      const deck = readId(value['deck']);
      return deck !== undefined ? { kind, deck } : undefined;
    }
    case 'resume': {
      const deck = readId(value['deck']);
      const wait = readWhole(value['wait'], 0, MAX_WAIT);
      return deck !== undefined && wait !== undefined ? { kind, deck, wait } : undefined;
    }
    case 'play': {
      const { from } = value;
      return from === 'top' || from === 'where-it-stopped' ? { kind, from } : undefined;
    }
    case 'ratio': {
      const clip = readId(value['clip']);
      const ratio = readRatio(value['ratio']);
      return clip !== undefined && ratio !== undefined ? { kind, clip, ratio } : undefined;
    }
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

function readId(value: unknown): string | undefined {
  return readText(value, MAX_ID);
}

function readSidHash(value: unknown): string | undefined {
  return typeof value === 'string' && SID_HASH.test(value) ? value : undefined;
}

function readWhole(value: unknown, min: number, max: number): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max
    ? value
    : undefined;
}

function readBytes(value: unknown): Uint8Array | undefined {
  return value instanceof Uint8Array && value.byteLength >= 1 && value.byteLength <= MAX_BYTES
    ? value
    : undefined;
}

function readRatio(value: unknown): TempoRatio | null | undefined {
  return value === null || value === 'half' || value === 'normal' || value === 'double'
    ? value
    : undefined;
}

function readVoice(value: unknown): Voice | undefined {
  return value === 0 || value === 1 || value === 2 ? value : undefined;
}

/** Iterates the list rather than mapping it, so a hole is read, and refused, like any bad entry. */
function readList<T>(value: unknown, max: number, read: Reader<T>): T[] | undefined {
  if (!Array.isArray(value) || value.length > max) return undefined;
  const list: T[] = [];
  for (const entry of value) {
    const item = read(entry);
    if (item === undefined) return undefined;
    list.push(item);
  }
  return list;
}

function readTune(value: unknown): TuneKey | undefined {
  if (!isRecord(value)) return undefined;
  const sidHash = readSidHash(value['sidHash']);
  const subtune = readWhole(value['subtune'], 1, MAX_SUBTUNE);
  return sidHash !== undefined && subtune !== undefined ? { sidHash, subtune } : undefined;
}

function readDeck(value: unknown): EngineDeck | undefined {
  if (!isRecord(value)) return undefined;
  const id = readId(value['id']);
  const device = value['device'] === null ? null : readText(value['device'], MAX_DEVICE_ID);
  const { sync, muted, borrows } = value;
  if (id === undefined || device === undefined) return undefined;
  if (typeof sync !== 'boolean' || typeof muted !== 'boolean') return undefined;
  if (borrows === undefined) return { id, device, sync, muted };
  return borrows === true ? { id, device, sync, muted, borrows } : undefined;
}

function readMove(value: unknown): ClipMove | undefined {
  if (!isRecord(value)) return undefined;
  const clip = readId(value['clip']);
  const to = readId(value['to']);
  return clip !== undefined && to !== undefined ? { clip, to } : undefined;
}

function readClip(value: unknown): EngineClip | undefined {
  if (!isRecord(value)) return undefined;
  const id = readId(value['id']);
  const tune = readTune(value['tune']);
  const voices = readList(value['voices'], 3, readVoice);
  const ratio = readRatio(value['ratio']);
  if (id === undefined || !tune || ratio === undefined) return undefined;
  if (!voices || voices.length === 0 || new Set(voices).size !== voices.length) return undefined;
  return { id, tune, voices, ratio };
}

function readStart(value: unknown): EngineStart | undefined {
  if (!isRecord(value)) return undefined;
  const deck = readId(value['deck']);
  const clip = readClip(value['clip']);
  return deck !== undefined && clip ? { deck, clip } : undefined;
}

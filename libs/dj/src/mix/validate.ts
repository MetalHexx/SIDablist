import {
  Refusal,
  atLeast,
  bool,
  fail,
  integerAtLeast,
  isRecord,
  nonEmptyString,
  oneOf,
  record,
  trackLoop,
  type Obj,
} from '../messages/validate.js';
import type { MixCommand } from './commands.js';

/** Per-kind rules: whether the kind names one deck, its further fields, and a check of their values. */
interface Spec {
  readonly deck: boolean;
  readonly fields: readonly string[];
  readonly check?: (o: Obj, kind: string) => void;
}

const STARTS_FROM = ['next', 'top', 'here'];
const RATIOS = [null, 'half', 'normal', 'double'];
const HOLDS = ['beat', 'tempo'];

/** A scan's grid, with the span it holds over, or a bare one. */
function heldGrid(kind: string, v: unknown): void {
  if (v === null) return;
  const g = record(kind, 'grid', v, ['beatFrames', 'beatOneFrame', 'startFrame', 'endFrame']);
  atLeast(kind, 'grid.beatFrames', g.beatFrames, 1);
  atLeast(kind, 'grid.beatOneFrame', g.beatOneFrame, 0);
  if (g.startFrame === undefined && g.endFrame === undefined) return;
  atLeast(kind, 'grid.startFrame', g.startFrame, 0);
  if (g.endFrame !== null) atLeast(kind, 'grid.endFrame', g.endFrame, 0);
}

/** A non-empty array of records, each checked by `each`. */
function list(
  kind: string,
  field: string,
  v: unknown,
  allowed: readonly string[],
  each: (entry: Obj, at: string) => void,
): void {
  if (!Array.isArray(v) || v.length === 0) fail(kind, field, 'must be a non-empty array');
  v.forEach((entry: unknown, i) => {
    const at = `${field}[${i}]`;
    each(record(kind, at, entry, allowed), at);
  });
}

/** Refuses a deck named twice under one field. */
function once(kind: string, field: string, deck: unknown, seen: Set<unknown>): void {
  nonEmptyString(kind, field, deck);
  if (seen.has(deck)) fail(kind, field, 'names a deck twice');
  seen.add(deck);
}

const oneDeck: Spec = { deck: true, fields: [] };
const oneSwitch: Spec = { deck: true, fields: ['on'], check: (o, kind) => bool(kind, 'on', o.on) };

const COMMANDS = {
  ready: {
    deck: true,
    fields: ['tag', 'tune', 'subtune', 'trackLoop', 'grid', 'ratio'],
    check(o, kind) {
      nonEmptyString(kind, 'tag', o.tag);
      nonEmptyString(kind, 'tune', o.tune);
      integerAtLeast(kind, 'subtune', o.subtune, 1);
      trackLoop(kind, o.trackLoop);
      heldGrid(kind, o.grid);
      oneOf(kind, 'ratio', o.ratio, RATIOS);
    },
  },
  unready: oneDeck,
  start: {
    deck: false,
    fields: ['starts', 'beats', 'keepTempo'],
    check(o, kind) {
      const seen = new Set<unknown>();
      list(kind, 'starts', o.starts, ['deck', 'from'], (start, at) => {
        once(kind, `${at}.deck`, start.deck, seen);
        oneOf(kind, `${at}.from`, start.from, STARTS_FROM);
      });
      integerAtLeast(kind, 'beats', o.beats, 0);
      if (o.keepTempo !== undefined) bool(kind, 'keepTempo', o.keepTempo);
    },
  },
  cancel: oneDeck,
  pause: oneDeck,
  stop: oneDeck,
  eject: oneDeck,
  'hand-over': {
    deck: false,
    fields: ['moves'],
    check(o, kind) {
      const froms = new Set<unknown>();
      const tos = new Set<unknown>();
      list(kind, 'moves', o.moves, ['from', 'to'], (move, at) => {
        once(kind, `${at}.from`, move.from, froms);
        once(kind, `${at}.to`, move.to, tos);
        if (move.from === move.to) fail(kind, `${at}.to`, 'must be another deck than from');
      });
    },
  },
  mute: oneSwitch,
  apart: oneSwitch,
  follow: oneSwitch,
  hold: {
    deck: false,
    fields: ['what'],
    check: (o, kind) => oneOf(kind, 'what', o.what, HOLDS),
  },
  ratio: {
    deck: true,
    fields: ['ratio'],
    check: (o, kind) => oneOf(kind, 'ratio', o.ratio, RATIOS),
  },
  lead: {
    deck: false,
    fields: ['deck'],
    check(o, kind) {
      if (o.deck !== null) nonEmptyString(kind, 'deck', o.deck);
    },
  },
  'auto-lead': {
    deck: false,
    fields: ['on'],
    check: (o, kind) => bool(kind, 'on', o.on),
  },
  tempo: {
    deck: false,
    fields: ['bpm'],
    check(o, kind) {
      atLeast(kind, 'bpm', o.bpm, 1);
    },
  },
} satisfies Record<MixCommand['kind'], Spec>;

function inspect(command: unknown): void {
  if (!isRecord(command)) fail('mix command', 'must be', 'an object');
  const kind = command.kind;
  if (typeof kind !== 'string' || !Object.hasOwn(COMMANDS, kind)) {
    fail('mix command', 'kind', 'is not known');
  }
  const spec: Spec = COMMANDS[kind as MixCommand['kind']];
  if (spec.deck) nonEmptyString(kind, 'deck', command.deck);
  const allowed = ['kind', ...(spec.deck ? ['deck'] : []), ...spec.fields];
  for (const key of Object.keys(command)) {
    if (!allowed.includes(key)) fail(kind, key, 'is not a known field');
  }
  spec.check?.(command, kind);
}

/**
 * Checks an untrusted mix command's shape and ranges, by kind. Total: it never throws, whatever it
 * is given. A refusal's reason names the kind and the field, and an unknown field is refused.
 */
export function validateMix(command: unknown): {
  readonly ok: boolean;
  readonly reason: string | null;
} {
  try {
    inspect(command);
    return { ok: true, reason: null };
  } catch (error) {
    return {
      ok: false,
      reason: error instanceof Refusal ? error.message : 'mix command: could not be read',
    };
  }
}

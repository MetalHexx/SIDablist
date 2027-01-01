/**
 * What every control on screen is called. A name is made of ids that never change, so it means the
 * same control wherever its deck or track goes, and a MIDI mapping can hold it.
 */
import {
  allTracks,
  clipAt,
  placedClips,
  type Arrangement,
  type DeckControl,
  type DeckId,
  type SlotRef,
  type TrackId,
} from '../set/index.js';

/** `mixer/auto`, `deck/<id>/mute`, `track/<id>/fold`, `slot/<track>/<row>/play`, `row/<row>/launch`. */
export type ControlName = string;

/** `play-on` plays from where it stopped. */
export type AppControl = 'play' | 'play-on' | 'stop' | 'launch-wait' | 'add-deck';
export type MixerControl = 'bpm' | 'master' | 'auto';
export type TrackControl = 'fold';
/** `launch-now` ignores the launch wait. */
export type SlotControl = 'play' | 'launch-now' | 'restart';
export type RowControl = 'launch' | 'launch-now';

export type ControlRef =
  | { readonly of: 'app'; readonly control: AppControl }
  | { readonly of: 'mixer'; readonly control: MixerControl }
  | { readonly of: 'deck'; readonly deck: DeckId; readonly control: DeckControl | 'add-track' }
  | { readonly of: 'track'; readonly track: TrackId; readonly control: TrackControl }
  | ({ readonly of: 'slot'; readonly control: SlotControl } & SlotRef)
  | { readonly of: 'row'; readonly row: number; readonly control: RowControl };

export type ControlKind = 'button' | 'toggle' | 'value';

export interface ControlInfo {
  readonly name: ControlName;
  readonly ref: ControlRef;
  readonly kind: ControlKind;
  /** A row's launch belongs to the app. */
  readonly belongsTo: 'app' | 'mixer' | 'deck' | 'track' | 'slot';
  /** Where its deck or track is now, from 1: what a mapping by position follows. */
  readonly position: number | null;
  readonly label: string;
}

interface Spec {
  readonly kind: ControlKind;
  /** The whole label for the app's and the mixer's; for the others, what follows whose it is. */
  readonly label: string;
}

const APP: Readonly<Record<AppControl, Spec>> = {
  play: { kind: 'button', label: 'Play' },
  'play-on': { kind: 'button', label: 'Play from where it stopped' },
  stop: { kind: 'button', label: 'Stop' },
  'launch-wait': { kind: 'value', label: 'Launch wait' },
  'add-deck': { kind: 'button', label: 'Add deck' },
};

const MIXER: Readonly<Record<MixerControl, Spec>> = {
  bpm: { kind: 'value', label: 'Mix BPM' },
  master: { kind: 'toggle', label: 'Mixer master' },
  auto: { kind: 'toggle', label: 'Auto' },
};

const DECK: Readonly<Record<DeckControl | 'add-track', Spec>> = {
  restart: { kind: 'button', label: 'restart' },
  play: { kind: 'button', label: 'play' },
  stop: { kind: 'button', label: 'stop' },
  mute: { kind: 'toggle', label: 'mute' },
  sync: { kind: 'toggle', label: 'sync' },
  master: { kind: 'toggle', label: 'master' },
  half: { kind: 'button', label: 'half time' },
  double: { kind: 'button', label: 'double time' },
  device: { kind: 'value', label: 'device' },
  'add-track': { kind: 'button', label: 'add track' },
};

const TRACK: Readonly<Record<TrackControl, Spec>> = {
  fold: { kind: 'toggle', label: 'fold' },
};

const SLOT: Readonly<Record<SlotControl, Spec>> = {
  play: { kind: 'button', label: 'play' },
  'launch-now': { kind: 'button', label: 'launch now' },
  restart: { kind: 'button', label: 'restart' },
};

const ROW: Readonly<Record<RowControl, Spec>> = {
  launch: { kind: 'button', label: 'launch' },
  'launch-now': { kind: 'button', label: 'launch now' },
};

export function controlName(ref: ControlRef): ControlName {
  switch (ref.of) {
    case 'app':
    case 'mixer':
      return `${ref.of}/${ref.control}`;
    case 'deck':
      return `deck/${ref.deck}/${ref.control}`;
    case 'track':
      return `track/${ref.track}/${ref.control}`;
    case 'slot':
      return `slot/${ref.track}/${ref.row}/${ref.control}`;
    case 'row':
      return `row/${ref.row}/${ref.control}`;
  }
}

function isIn<T extends string>(table: Readonly<Record<T, Spec>>, word: string): word is T {
  return Object.prototype.hasOwnProperty.call(table, word);
}

/** A row as `controlName` writes it. */
function readRow(word: string): number | null {
  const row = Number(word);
  return Number.isSafeInteger(row) && row >= 0 && String(row) === word ? row : null;
}

/** Null for a name the app never gave. */
export function readControl(name: ControlName): ControlRef | null {
  const [owner, ...path] = name.split('/');
  const control = path.pop();
  if (control === undefined || path.includes('')) return null;
  const [first, second] = path;
  switch (owner) {
    case 'app':
      return path.length === 0 && isIn(APP, control) ? { of: owner, control } : null;
    case 'mixer':
      return path.length === 0 && isIn(MIXER, control) ? { of: owner, control } : null;
    case 'deck':
      return path.length === 1 && isIn(DECK, control) ? { of: owner, deck: first, control } : null;
    case 'track':
      return path.length === 1 && isIn(TRACK, control)
        ? { of: owner, track: first, control }
        : null;
    case 'slot': {
      const row = path.length === 2 ? readRow(second) : null;
      return row !== null && isIn(SLOT, control) ? { of: owner, track: first, row, control } : null;
    }
    case 'row': {
      const row = path.length === 1 ? readRow(first) : null;
      return row !== null && isIn(ROW, control) ? { of: owner, row, control } : null;
    }
    default:
      return null;
  }
}

function describe(
  ref: ControlRef,
  spec: Spec,
  belongsTo: ControlInfo['belongsTo'],
  position: number | null,
  whose: string | null,
): ControlInfo {
  const label = whose === null ? spec.label : `${whose} ${spec.label}`;
  return { name: controlName(ref), ref, kind: spec.kind, belongsTo, position, label };
}

/** Null when its deck or track is gone. An empty slot is still there, named by its track and row. */
export function controlInfo(a: Arrangement, ref: ControlRef): ControlInfo | null {
  switch (ref.of) {
    case 'app':
      return describe(ref, APP[ref.control], 'app', null, null);
    case 'mixer':
      return describe(ref, MIXER[ref.control], 'mixer', null, null);
    case 'deck': {
      const at = a.decks.findIndex((deck) => deck.id === ref.deck);
      if (at === -1) return null;
      return describe(ref, DECK[ref.control], 'deck', at + 1, `Deck ${a.decks[at].number}`);
    }
    case 'track':
    case 'slot': {
      const tracks = allTracks(a);
      const at = tracks.findIndex((track) => track.id === ref.track);
      if (at === -1) return null;
      const { name } = tracks[at];
      if (ref.of === 'track') return describe(ref, TRACK[ref.control], 'track', at + 1, name);
      const whose = clipAt(a, ref)?.name ?? `${name} row ${ref.row + 1}`;
      return describe(ref, SLOT[ref.control], 'slot', at + 1, whose);
    }
    case 'row':
      return describe(ref, ROW[ref.control], 'app', null, `Row ${ref.row + 1}`);
  }
}

function controlsIn<T extends string>(table: Readonly<Record<T, Spec>>): readonly T[] {
  return Object.keys(table) as T[];
}

/** The app's, the mixer's, and each deck's, track's and filled slot's. */
export function controlsOf(a: Arrangement): readonly ControlInfo[] {
  const refs: readonly ControlRef[] = [
    ...controlsIn(APP).map((control) => ({ of: 'app' as const, control })),
    ...controlsIn(MIXER).map((control) => ({ of: 'mixer' as const, control })),
    ...a.decks.flatMap((deck) =>
      controlsIn(DECK).map((control) => ({ of: 'deck' as const, deck: deck.id, control })),
    ),
    ...allTracks(a).flatMap((track) =>
      controlsIn(TRACK).map((control) => ({ of: 'track' as const, track: track.id, control })),
    ),
    ...[...placedClips(a).values()].flatMap(({ track, row }) =>
      controlsIn(SLOT).map((control) => ({ of: 'slot' as const, track, row, control })),
    ),
  ];
  return refs.flatMap((ref) => controlInfo(a, ref) ?? []);
}

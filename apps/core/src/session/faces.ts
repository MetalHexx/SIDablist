/**
 * How a clip, a deck, a row and every control stand, worked out from a snapshot and never stored.
 * What plays and waits is only ever what playback reports.
 */
import { readControl, type ControlName, type ControlRef } from '../controls/index.js';
import {
  canMixerLead,
  canPlay,
  isPlaying,
  losesVoice,
  tuneId,
  type EngineState,
  type TuneFacts,
} from '../engine/index.js';
import type { Device, DeviceId } from '../model/index.js';
import { playability } from '../player/index.js';
import {
  clipAt,
  findDeck,
  findTrack,
  LAUNCH_WAITS,
  NEW_DECK_PLAYED,
  placedClips,
  startsOfRow,
  type SetClip,
  type SetDeck,
  type Start,
} from '../set/index.js';
import type { SessionSnapshot } from './types.js';

export const NO_DEVICE_LABEL = 'No device';

export interface ClipFace {
  readonly loaded: 'playing' | 'paused' | null;
  readonly waiting: boolean;
  /** It plays, and a clip that waits for its line will take a voice from it. */
  readonly ending: boolean;
  readonly scanning: boolean;
  readonly noBeat: boolean;
  readonly problem: string | null;
  readonly facts: TuneFacts | null;
  /** What its play button does now. */
  readonly press: 'launch' | 'pause' | 'resume' | 'cancel';
  readonly enabled: boolean;
}

export interface DeviceChoice {
  readonly id: DeviceId;
  readonly name: string;
  /** Another deck holds it. */
  readonly taken: boolean;
  /** The deck's own, when it is not among the switched-on devices. */
  readonly missing: boolean;
}

export interface DeckFace {
  readonly output: 'none' | 'missing' | 'ready';
  /** What it plays or is paused on, or else the clip it played last, stopped. */
  readonly clips: readonly SetClip[];
  readonly status: 'empty' | 'playing' | 'paused' | 'stopped';
  /** What waits to start. */
  readonly next: readonly SetClip[];
  readonly bpm: number | null;
  readonly offBeat: boolean;
  readonly devices: readonly DeviceChoice[];
}

export interface RowFace {
  /** What launching the row would start. */
  readonly starts: readonly Start[];
  /** A clip of the row waits. */
  readonly waiting: boolean;
}

export interface ControlRange {
  readonly min: number;
  readonly max: number;
  readonly step: number;
}

export interface ControlState {
  readonly enabled: boolean;
  /** Null for a control that is neither on nor off. */
  readonly on: boolean | null;
  readonly value: number | null;
  readonly range: ControlRange | null;
}

function deviceOf(snapshot: SessionSnapshot, deck: SetDeck): Device | null {
  return snapshot.devices.find((device) => device.id === deck.device?.id) ?? null;
}

/** Why the deck's device cannot play the clip; null with no device, or a tune not yet in the set. */
function deviceRefusal(snapshot: SessionSnapshot, deck: SetDeck, clip: SetClip): string | null {
  const tune = snapshot.set.tunes[clip.tune.sidHash];
  return tune === undefined ? null : playability(tune, deviceOf(snapshot, deck));
}

/** Why the clip cannot play on the deck, or did not; null when nothing is known against it. */
export function problemOf(snapshot: SessionSnapshot, deck: SetDeck, clip: SetClip): string | null {
  const lost = snapshot.lost[clip.tune.sidHash];
  if (lost !== undefined) return lost;
  const refusal = deviceRefusal(snapshot, deck, clip);
  if (refusal !== null) return refusal;
  const tune = snapshot.tunes[tuneId(clip.tune)];
  if (tune?.status === 'failed') return tune.reason;
  const failed = snapshot.engine.decks.find((d) => d.failure?.clip === clip.id);
  return failed?.failure?.reason ?? null;
}

/** The deck's device is available and can play the clip: a press may try again what failed before. */
export function mayStart(snapshot: SessionSnapshot, deck: SetDeck, clip: SetClip): boolean {
  const device = deviceOf(snapshot, deck);
  return (
    device !== null &&
    device.on &&
    snapshot.states[device.id] === 'available' &&
    deviceRefusal(snapshot, deck, clip) === null
  );
}

/** What a row or a group starts: `mayStart` with no problem. */
export function canStart(snapshot: SessionSnapshot, deck: SetDeck, clip: SetClip): boolean {
  return mayStart(snapshot, deck, clip) && problemOf(snapshot, deck, clip) === null;
}

export function clipFace(snapshot: SessionSnapshot, deck: SetDeck, clip: SetClip): ClipFace {
  // Any deck the engine reports: a clip just moved plays on while the engine carries it.
  const { decks } = snapshot.engine;
  const holder = decks.find((d) => d.clips.some((c) => c.id === clip.id));
  const heard = holder?.clips.find((c) => c.id === clip.id);
  const loaded = heard?.status ?? null;
  const waiting = decks.some((d) => d.waiting.some((c) => c.id === clip.id));
  const ending =
    holder !== undefined &&
    heard?.status === 'playing' &&
    holder.waiting.some(
      (next) =>
        next.id !== clip.id && next.until === 'line' && losesVoice([heard], next).length > 0,
    );
  const tune = snapshot.tunes[tuneId(clip.tune)];
  const facts = tune?.status === 'ready' ? tune.facts : null;
  const press = waiting
    ? 'cancel'
    : loaded === 'playing'
      ? 'pause'
      : loaded === 'paused'
        ? 'resume'
        : 'launch';
  return {
    loaded,
    waiting,
    ending,
    scanning:
      snapshot.lost[clip.tune.sidHash] === undefined &&
      (tune === undefined || tune.status === 'scanning'),
    noBeat: facts !== null && facts.bpm === null,
    problem: problemOf(snapshot, deck, clip),
    facts,
    press,
    enabled: press !== 'launch' || mayStart(snapshot, deck, clip),
  };
}

/**
 * The switched-on devices in settings order, with the deck's own first when it is not among them,
 * under the settings' name for it or else the name the set kept.
 */
export function deviceChoices(snapshot: SessionSnapshot, deck: SetDeck): readonly DeviceChoice[] {
  const taken = new Set(
    snapshot.set.arranged.decks.flatMap((d) =>
      d.id === deck.id || d.device === null ? [] : [d.device.id],
    ),
  );
  const choice = (id: DeviceId, name: string, missing: boolean): DeviceChoice => ({
    id,
    name,
    taken: taken.has(id),
    missing,
  });
  const on = snapshot.devices
    .filter((device) => device.on)
    .map((device) => choice(device.id, device.name, false));
  const own = deck.device;
  if (own === null || on.some((device) => device.id === own.id)) return on;
  return [choice(own.id, deviceOf(snapshot, deck)?.name ?? own.name, true), ...on];
}

/** The clip the deck played last and still holds, stopped; null while it plays, is paused or holds none. */
export function heldClip(snapshot: SessionSnapshot, deck: SetDeck): SetClip | null {
  const id = snapshot.engine.decks.find((d) => d.id === deck.id)?.held ?? null;
  const placed = id === null ? undefined : placedClips(snapshot.set.arranged).get(id);
  return placed?.deck === deck.id ? placed.clip : null;
}

export function deckFace(snapshot: SessionSnapshot, deck: SetDeck): DeckFace {
  const heard = snapshot.engine.decks.find((d) => d.id === deck.id);
  const placed = placedClips(snapshot.set.arranged);
  // A clip just deleted can still be reported, and has nothing left to show.
  const inSet = (list: readonly { readonly id: string }[]): readonly SetClip[] =>
    list.flatMap(({ id }) => placed.get(id)?.clip ?? []);
  const loaded = heard?.clips ?? [];
  const held = heldClip(snapshot, deck);
  return {
    output: heard?.output ?? 'none',
    clips: held === null ? inSet(loaded) : [held],
    status:
      loaded.length === 0
        ? held === null
          ? 'empty'
          : 'stopped'
        : loaded.some((clip) => clip.status === 'playing')
          ? 'playing'
          : 'paused',
    next: inSet(heard?.waiting ?? []),
    bpm: heard?.bpm ?? null,
    offBeat: heard?.onBeat === false,
    devices: deviceChoices(snapshot, deck),
  };
}

export function rowFace(snapshot: SessionSnapshot, row: number): RowFace {
  const { arranged } = snapshot.set;
  const waiting = new Set(
    snapshot.engine.decks.flatMap((deck) => deck.waiting.map((clip) => clip.id)),
  );
  return {
    starts: startsOfRow(arranged, row, (deck, clip) => canStart(snapshot, deck, clip)),
    waiting: [...placedClips(arranged).values()].some(
      (placed) => placed.row === row && waiting.has(placed.clip.id),
    ),
  };
}

/** Any deck plays or waits, borrowed ones too: what Space stops. */
export function isRunning(engine: EngineState): boolean {
  return engine.decks.some(
    (deck) => deck.waiting.length > 0 || deck.clips.some((clip) => clip.status === 'playing'),
  );
}

/** Any deck plays, waits or is paused: what the Stop button stops. */
export function isBusy(engine: EngineState): boolean {
  return engine.decks.some((deck) => deck.clips.length > 0 || deck.waiting.length > 0);
}

const ABSENT: ControlState = { enabled: false, on: null, value: null, range: null };

function button(enabled: boolean, on: boolean | null = null): ControlState {
  return { enabled, on, value: null, range: null };
}

function valued(value: number, min: number, max: number, step: number): ControlState {
  return { enabled: true, on: null, value, range: { min, max, step } };
}

function appState(
  snapshot: SessionSnapshot,
  ref: Extract<ControlRef, { of: 'app' }>,
): ControlState {
  const { engine, set } = snapshot;
  switch (ref.control) {
    case 'play':
      return button(isPlaying(engine) || canPlay(engine), isPlaying(engine));
    case 'play-on':
      return button(canPlay(engine), isPlaying(engine));
    case 'stop':
      return button(isBusy(engine));
    case 'launch-wait': {
      const place = LAUNCH_WAITS.findIndex((wait) => wait.beats === set.played.launchWait);
      return valued(place, 0, LAUNCH_WAITS.length - 1, 1);
    }
    case 'add-deck':
      return button(true);
  }
}

function mixerState(
  snapshot: SessionSnapshot,
  ref: Extract<ControlRef, { of: 'mixer' }>,
): ControlState {
  const { engine, set } = snapshot;
  const { bpm, auto } = set.played;
  switch (ref.control) {
    case 'bpm':
      return valued(bpm, engine.bpmReach.min, engine.bpmReach.max, 0.1);
    case 'master':
      return button(canMixerLead(engine, auto), engine.lead === null);
    case 'auto':
      return button(true, auto);
  }
}

function deckState(
  snapshot: SessionSnapshot,
  ref: Extract<ControlRef, { of: 'deck' }>,
): ControlState {
  const deck = findDeck(snapshot.set.arranged, ref.deck);
  if (deck === null) return ABSENT;
  const played = snapshot.set.played.decks[deck.id] ?? NEW_DECK_PLAYED;
  const heard = snapshot.engine.decks.find((d) => d.id === deck.id);
  const clips = heard?.clips ?? [];
  switch (ref.control) {
    case 'play': {
      const held = heldClip(snapshot, deck);
      return button(
        clips.length > 0 || (held !== null && mayStart(snapshot, deck, held)),
        clips.some((clip) => clip.status === 'playing'),
      );
    }
    case 'restart':
      return button(clips.length > 0);
    case 'stop':
      return button(clips.length > 0 || (heard?.waiting.length ?? 0) > 0);
    case 'mute':
      return button(true, played.muted);
    case 'sync': {
      const can = heard?.can.sync ?? false;
      return button(can, can && played.sync);
    }
    case 'master':
      return button(heard?.can.lead ?? false, snapshot.engine.lead === deck.id);
    case 'half':
      return button(heard?.can.halve ?? false);
    case 'double':
      return button(heard?.can.double ?? false);
    case 'device': {
      const devices = deviceChoices(snapshot, deck);
      const place = devices.findIndex((device) => device.id === deck.device?.id);
      return valued(place + 1, 0, devices.length, 1);
    }
    case 'add-track':
      return button(true);
  }
}

function slotState(
  snapshot: SessionSnapshot,
  ref: Extract<ControlRef, { of: 'slot' }>,
): ControlState {
  const { arranged } = snapshot.set;
  const deck = findTrack(arranged, ref.track)?.deck;
  const clip = clipAt(arranged, ref);
  if (deck === undefined || clip === null) return ABSENT;
  const face = clipFace(snapshot, deck, clip);
  switch (ref.control) {
    case 'play':
      return button(face.enabled, face.loaded === 'playing');
    case 'launch-now':
      return button(mayStart(snapshot, deck, clip));
    case 'restart':
      return button(face.loaded !== null);
  }
}

/** How any control stands: the one answer the screen draws and the session obeys. */
export function controlState(
  snapshot: SessionSnapshot,
  control: ControlName | ControlRef,
): ControlState {
  const ref = typeof control === 'string' ? readControl(control) : control;
  if (ref === null) return ABSENT;
  switch (ref.of) {
    case 'app':
      return appState(snapshot, ref);
    case 'mixer':
      return mixerState(snapshot, ref);
    case 'deck':
      return deckState(snapshot, ref);
    case 'track': {
      const track = findTrack(snapshot.set.arranged, ref.track)?.track;
      return track === undefined ? ABSENT : button(true, track.folded);
    }
    case 'slot':
      return slotState(snapshot, ref);
    case 'row':
      return button(rowFace(snapshot, ref.row).starts.length > 0);
  }
}

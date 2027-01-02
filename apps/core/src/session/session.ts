/**
 * A set being performed: the document, its history, what is selected and the engine, behind the one
 * face the page uses. Every change of the arrangement goes through one path, which tells the engine
 * the difference between the two arrangements. Playback answers late, so what an edit means to the
 * sound is never decided from what it last said is playing.
 */
import type { TuneSelection } from '../collection/index.js';
import { readControl, type ControlName, type ControlRef } from '../controls/index.js';
import {
  ALL_VOICES,
  canPlay,
  TUNE_NOT_FOUND,
  type EngineClip,
  type EngineDeck,
  type HeldTune,
  type ClipId,
  type TempoRatio,
} from '../engine/index.js';
import type { DeviceId } from '../model/index.js';
import { playability } from '../player/index.js';
import {
  addDeck,
  addTrack,
  aimAt,
  allTracks,
  asCopies,
  clipAt,
  clipboardOf,
  colorClips,
  colorTrack,
  deckAt,
  duplicateLandings,
  duplicateTrack,
  findDeck,
  findTrack,
  foldTrack,
  freeDevice,
  goTo,
  isSelected,
  keepRatio,
  landClips,
  LAUNCH_WAITS,
  moveCursor,
  moveDeck,
  moveLandings,
  moveTrack,
  NEW_DECK_PLAYED,
  NEW_PLAYED,
  newSet,
  noteEdit,
  openTracks,
  pasteLandings,
  pickedClips,
  placedClips,
  redoStep,
  removeClips,
  removeDeck,
  removeTrack,
  renameTrack,
  resizeEveryTrack,
  resizeTrack,
  selectEveryClip,
  selectSlot,
  selectSlots,
  SET_VERSION,
  setDevice,
  settleSelection,
  soundChange,
  startsOfClips,
  stoppedBy,
  TRACK_WIDTH,
  trackAt,
  undoStep,
  type Arrangement,
  type CursorStep,
  type DeckId,
  type DeckPlayed,
  type GridSelection,
  type History,
  type Landing,
  type PlayedPart,
  type SetClip,
  type SetDocument,
  type SetTune,
  type SlotRef,
  type Start,
  type TrackId,
} from '../set/index.js';
import {
  canStart,
  clipFace,
  controlState,
  deviceChoices,
  heldClip,
  isRunning,
  mayStart,
  rowFace,
  type ControlState,
} from './faces.js';
import { pasteCorner } from './menus.js';
import type {
  DisposableSession,
  Drag,
  SessionAction,
  SessionOptions,
  SessionSnapshot,
} from './types.js';

/** How long a fresh set waits to hear how the devices are. */
const START_TIMEOUT_MS = 10_000;
/** Well over what playback takes to let a pressed ratio be heard and report it. */
const RATIO_HEARD_MS = 500;
const UNREADABLE_FILE = 'The file could not be read.';
/** Slowest first: the order ½ and 2× step through. */
const RATIOS: readonly TempoRatio[] = ['half', 'normal', 'double'];

const CURSOR_STEPS = {
  'grid.up': 'up',
  'grid.down': 'down',
  'grid.left': 'left',
  'grid.right': 'right',
  'grid.extend-up': 'extend-up',
  'grid.extend-down': 'extend-down',
  'grid.extend-left': 'extend-left',
  'grid.extend-right': 'extend-right',
  'grid.first': 'first',
  'grid.last': 'last',
  'grid.leave': 'leave',
} as const satisfies Partial<Record<SessionAction, CursorStep>>;

/** What an edit selects, from what it leaves selected. */
type Select = (selection: GridSelection) => GridSelection;

/** What a drop would make of the set. */
interface Planned {
  readonly arranged: Arrangement;
  readonly fills: readonly SlotRef[];
  readonly select: Select;
}

/** Only what the engine's contract names: never a clip's name or color. */
function engineClip({ id, tune, voices, ratio }: SetClip): EngineClip {
  return { id, tune: { sidHash: tune.sidHash, subtune: tune.subtune }, voices, ratio };
}

function engineDecks({ arranged, played }: SetDocument): readonly EngineDeck[] {
  return arranged.decks.map(({ id, device }) => {
    const { sync, muted } = played.decks[id] ?? NEW_DECK_PLAYED;
    return { id, device: device?.id ?? null, sync, muted };
  });
}

/** The tunes in use that have their bytes, the one placed last first. */
function heldTunes(
  { arranged, tunes }: SetDocument,
  lastPlaced: ReadonlyMap<string, number>,
): readonly HeldTune[] {
  const subtunes = new Map<string, Set<number>>();
  for (const { clip } of placedClips(arranged).values()) {
    const { sidHash, subtune } = clip.tune;
    subtunes.set(sidHash, (subtunes.get(sidHash) ?? new Set()).add(subtune));
  }
  return [...subtunes]
    .sort(([x], [y]) => (lastPlaced.get(y) ?? 0) - (lastPlaced.get(x) ?? 0))
    .flatMap(([sidHash, used]) => {
      const tune = tunes[sidHash];
      return tune
        ? [{ sidHash, bytes: tune.bytes, subtunes: [...used].sort((a, b) => a - b) }]
        : [];
    });
}

function sameTunes(x: readonly HeldTune[], y: readonly HeldTune[]): boolean {
  return (
    x.length === y.length &&
    x.every(
      (tune, i) =>
        tune.sidHash === y[i].sidHash &&
        tune.bytes === y[i].bytes &&
        tune.subtunes.join() === y[i].subtunes.join(),
    )
  );
}

/** Puts the clips in their slots and selects them. */
function landing(a: Arrangement, landings: readonly Landing[]): Planned {
  const arranged = landClips(a, landings);
  const fills = landings.map(({ at }) => at);
  return { arranged, fills, select: (selection) => selectSlots(arranged, selection, fills) };
}

/** The track one place along, over its deck's edge into the next deck. */
function shiftTrack(a: Arrangement, track: TrackId, side: -1 | 1): Arrangement {
  const found = findTrack(a, track);
  if (found === null) return a;
  const { deck } = found;
  const at = deck.tracks.indexOf(found.track);
  if (deck.tracks[at + side]) {
    const before = deck.tracks[side === 1 ? at + 2 : at - 1]?.id ?? null;
    return moveTrack(a, track, { deck: deck.id, before });
  }
  const next = a.decks[a.decks.indexOf(deck) + side];
  if (!next) return a;
  const before = side === 1 ? (next.tracks[0]?.id ?? null) : null;
  return moveTrack(a, track, { deck: next.id, before });
}

function shiftDeck(a: Arrangement, deck: DeckId, side: -1 | 1): Arrangement {
  const at = a.decks.findIndex((d) => d.id === deck);
  if (at === -1 || !a.decks[at + side]) return a;
  return moveDeck(a, deck, a.decks[side === 1 ? at + 2 : at - 1]?.id ?? null);
}

/** `value` held to the control's range, whole where it steps by one; null for a value that is none. */
function withinRange(value: number | undefined, { range }: ControlState): number | null {
  if (range === null || value === undefined || Number.isNaN(value)) return null;
  const held = Math.min(range.max, Math.max(range.min, value));
  return range.step === 1 ? Math.round(held) : held;
}

/** Creates the session the page draws from and acts through. */
export function createSession(options: SessionOptions): DisposableSession {
  const { app, engine, fetchTune, ask, newId, timers, log } = options;

  const listeners = new Set<() => void>();
  /** What `dispose` undoes. */
  const subscriptions = new Set<() => void>();
  const gestures = new Set<{ readonly cancel: () => void }>();

  /** Every tune whose bytes have been had: an undo or a paste may want one the set dropped. */
  const fetched = new Map<string, SetTune>(Object.entries(options.startingSet?.tunes ?? {}));
  /** What the Library said of each tune placed, for the record its bytes complete. */
  const records = new Map<string, Omit<SetTune, 'bytes'>>();
  const fetching = new Set<string>();
  /** When each tune was last placed, as a count of placements. */
  const lastPlaced = new Map<string, number>();
  let placements = 0;

  let history: History = { past: [], future: [] };
  let declared: readonly HeldTune[] = [];
  let hold = app.getSnapshot().settings.playback.sync;
  /** The BPM playback last reported. */
  let heardBpm = engine.state.bpm;
  let startTimer: unknown = null;
  /** The ratio the last press of ½ or 2× asked for, until it is heard. */
  let asked: { readonly clip: ClipId; readonly ratio: TempoRatio; readonly timer: unknown } | null =
    null;
  let disposed = false;

  let snapshot: SessionSnapshot = {
    ready: false,
    set: {
      version: SET_VERSION,
      arranged: { decks: [], colorsTaken: 0 },
      played: NEW_PLAYED,
      tunes: {},
    },
    selection: goTo({ at: 'add-deck' }),
    clipboard: null,
    canUndo: false,
    canRedo: false,
    engine: engine.state,
    tunes: engine.tunes,
    lost: {},
    devices: app.getSnapshot().devices,
    states: app.getSnapshot().states,
  };

  function notify(): void {
    for (const listener of [...listeners]) {
      try {
        listener();
      } catch (error) {
        log?.error(`listener failed: ${String(error)}`);
      }
    }
  }

  /** Replaces the snapshot when `partial` changes it, without saying so yet. */
  function update(partial: Partial<SessionSnapshot>): boolean {
    const keys = Object.keys(partial) as (keyof SessionSnapshot)[];
    if (keys.every((key) => partial[key] === snapshot[key])) return false;
    snapshot = { ...snapshot, ...partial };
    return true;
  }

  function commit(partial: Partial<SessionSnapshot>): void {
    if (update(partial)) notify();
  }

  // --- starting and following ---

  function declareTunes(): void {
    const tunes = heldTunes(snapshot.set, lastPlaced);
    if (sameTunes(declared, tunes)) return;
    declared = tunes;
    engine.readyTunes(tunes);
  }

  function start(set: SetDocument): void {
    if (startTimer !== null) timers.clearTimeout(startTimer);
    startTimer = null;
    const { devices, states, settings } = app.getSnapshot();
    hold = settings.playback.sync;
    heardBpm = engine.state.bpm;
    const first = openTracks(set.arranged)[0];
    const cursor = first
      ? ({ at: 'slot', track: first.id, row: 0 } as const)
      : ({ at: 'add-deck' } as const);
    update({ ready: true, set, selection: goTo(cursor), devices, states });
    engine.mix({ auto: set.played.auto, hold });
    engine.send({ kind: 'tempo', bpm: set.played.bpm });
    engine.arrange(engineDecks(set));
    declared = heldTunes(set, lastPlaced);
    engine.readyTunes(declared);
    notify();
  }

  /** A new set for the devices there are to play on now. */
  function startFresh(): void {
    const { devices, states } = app.getSnapshot();
    const available = devices.filter((device) => device.on && states[device.id] === 'available');
    start(newSet(available, newId));
  }

  /** The app core has loaded, and playback has said how every switched-on device is. */
  function devicesKnown(): boolean {
    const { loaded, devices, states } = app.getSnapshot();
    return loaded && devices.every((device) => !device.on || states[device.id] !== undefined);
  }

  function onApp(): void {
    const { devices, states, settings } = app.getSnapshot();
    if (!snapshot.ready) {
      if (devicesKnown()) startFresh();
      else commit({ devices, states });
      return;
    }
    if (settings.playback.sync !== hold) {
      hold = settings.playback.sync;
      engine.mix({ auto: snapshot.set.played.auto, hold });
    }
    commit({ devices, states });
  }

  function onEngine(): void {
    const { state, tunes } = engine;
    let { set } = snapshot;
    // The set takes the BPM when playback's moves, not on every report: before playback has heard
    // of a set's own BPM, its reports still carry the old one.
    if (snapshot.ready && state.bpm !== heardBpm) {
      heardBpm = state.bpm;
      if (set.played.bpm !== state.bpm) set = { ...set, played: { ...set.played, bpm: state.bpm } };
    }
    // Both: the kept ratio is reported at once, and the one it plays at only when it is heard.
    const heard = state.decks.flatMap((d) => d.clips).find((clip) => clip.id === asked?.clip);
    if (heard && heard.ratio === asked?.ratio && heard.playsAt === asked.ratio) forgetAsked();
    commit({ engine: state, tunes, set });
  }

  // --- tunes ---

  /** The bytes of exactly the tunes the arrangement's clips use; `current` when that is no change. */
  function tunesInUse(
    a: Arrangement,
    current: SetDocument['tunes'],
  ): Readonly<Record<string, SetTune>> {
    const used: Record<string, SetTune> = {};
    for (const { clip } of placedClips(a).values()) {
      const tune = fetched.get(clip.tune.sidHash);
      if (tune !== undefined) used[clip.tune.sidHash] = tune;
    }
    const hashes = Object.keys(used);
    const same =
      hashes.length === Object.keys(current).length &&
      hashes.every((hash) => current[hash] === used[hash]);
    return same ? current : used;
  }

  function arrive(tune: SetTune): void {
    fetched.set(tune.sidHash, tune);
    const { set } = snapshot;
    const tunes = tunesInUse(set.arranged, set.tunes);
    if (tunes === set.tunes) return;
    update({ set: { ...set, tunes } });
    declareTunes();
    notify();
  }

  function lose(sidHash: string, reason: string): void {
    commit({ lost: { ...snapshot.lost, [sidHash]: reason } });
  }

  /** Fetches a placed tune's bytes, unless they are here or on their way. */
  function fetchBytes(sidHash: string): void {
    const record = records.get(sidHash);
    if (record === undefined || fetched.has(sidHash) || fetching.has(sidHash)) return;
    fetching.add(sidHash);
    if (snapshot.lost[sidHash] !== undefined) {
      const others = Object.entries(snapshot.lost).filter(([hash]) => hash !== sidHash);
      commit({ lost: Object.fromEntries(others) });
    }
    new Promise<Uint8Array | null>((resolve) => resolve(fetchTune(sidHash))).then(
      (bytes) => {
        fetching.delete(sidHash);
        if (disposed) return;
        if (bytes === null) lose(sidHash, TUNE_NOT_FOUND);
        else arrive({ ...record, bytes });
      },
      (error: unknown) => {
        fetching.delete(sidHash);
        if (disposed) return;
        log?.warn(`a tune could not be fetched: ${String(error)}`);
        lose(sidHash, UNREADABLE_FILE);
      },
    );
  }

  // --- editing ---

  /** Makes the arrangement `next`, which differs from the one now, and has the sound follow. */
  function apply(next: Arrangement, select?: Select, extra?: Partial<SessionSnapshot>): void {
    const before = snapshot.set.arranged;
    const sound = soundChange(before, next, (deck, clip) => mayStart(snapshot, deck, clip));
    const set = { ...snapshot.set, arranged: next, tunes: tunesInUse(next, snapshot.set.tunes) };
    const settled = settleSelection(before, next, snapshot.selection);
    update({
      ...extra,
      set,
      selection: select ? select(settled) : settled,
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
    });
    // The engine is told before the listeners are, so that one which edits again is told after.
    engine.arrange(engineDecks(set), sound.moves, sound.gone);
    for (const { clip, ratio } of sound.ratios) engine.send({ kind: 'ratio', clip, ratio });
    declareTunes();
    notify();
  }

  /** An edit by hand, and its undo step; false when it changes nothing. */
  function edit(next: Arrangement, select?: Select, extra?: Partial<SessionSnapshot>): boolean {
    const before = snapshot.set.arranged;
    if (next === before) return false;
    history = noteEdit(history, before);
    apply(next, select, extra);
    return true;
  }

  /** Edits the arrangement, once there is a set to edit. */
  function editBy(change: (a: Arrangement) => Arrangement): void {
    if (snapshot.ready) edit(change(snapshot.set.arranged));
  }

  function travel(step: typeof undoStep): void {
    const taken = step(history, snapshot.set.arranged);
    if (taken === null) return;
    history = taken.history;
    apply(taken.arranged);
  }

  function pickedIds(): readonly string[] {
    return pickedClips(snapshot.set.arranged, snapshot.selection).map(({ clip }) => clip.id);
  }

  function landCopies(landings: readonly Landing[]): void {
    const copies = landing(snapshot.set.arranged, asCopies(landings, newId));
    edit(copies.arranged, copies.select);
  }

  function addNewDeck(): void {
    const { devices, states, set } = snapshot;
    const available = devices.flatMap(({ id }) => (states[id] === 'available' ? [id] : []));
    const device = freeDevice(set.arranged, devices, available);
    const next = addDeck(set.arranged, device, newId);
    edit(next, () => goTo({ at: 'track', track: next.decks[next.decks.length - 1].tracks[0].id }));
  }

  function addNewTrack(deck: DeckId): void {
    const next = addTrack(snapshot.set.arranged, deck, newId);
    edit(next, (selection) => {
      const track = findDeck(next, deck)?.tracks.at(-1);
      return track ? goTo({ at: 'track', track: track.id }) : selection;
    });
  }

  function chooseDevice(deckId: DeckId, device: DeviceId | null): void {
    const { arranged } = snapshot.set;
    const deck = findDeck(arranged, deckId);
    if (deck === null) return;
    if (device === null) {
      edit(setDevice(arranged, deckId, null));
      return;
    }
    const choice = deviceChoices(snapshot, deck).find(({ id }) => id === device);
    if (choice) edit(setDevice(arranged, deckId, choice));
  }

  /** Keeps in the deck's clip the ratio one step from the one it plays at, or was just asked to. */
  function stepRatio(deck: DeckId, by: -1 | 1): void {
    const clips = snapshot.engine.decks.find((d) => d.id === deck)?.clips ?? [];
    const heard = clips.find((clip) => clip.status === 'playing') ?? clips[0];
    if (!heard) return;
    const kept = placedClips(snapshot.set.arranged).get(heard.id)?.clip.ratio;
    const from = asked?.clip === heard.id && asked.ratio === kept ? asked.ratio : heard.playsAt;
    const place = RATIOS.indexOf(from) + by;
    const ratio = RATIOS[Math.min(RATIOS.length - 1, Math.max(0, place))];
    if (edit(keepRatio(snapshot.set.arranged, heard.id, ratio))) expectRatio(heard.id, ratio);
  }

  /** Another press steps from this until playback reports it, or has had its time: it may be out of reach. */
  function expectRatio(clip: ClipId, ratio: TempoRatio): void {
    forgetAsked();
    asked = { clip, ratio, timer: timers.setTimeout(forgetAsked, RATIO_HEARD_MS) };
  }

  function forgetAsked(): void {
    if (asked !== null) timers.clearTimeout(asked.timer);
    asked = null;
  }

  // --- the played part ---

  /** What is written here is no undo step. */
  function writePlayed(change: Partial<PlayedPart>): void {
    const { set } = snapshot;
    commit({ set: { ...set, played: { ...set.played, ...change } } });
  }

  function setLaunchWait(launchWait: PlayedPart['launchWait']): void {
    if (launchWait !== snapshot.set.played.launchWait) writePlayed({ launchWait });
  }

  function setAuto(auto: boolean): void {
    if (auto === snapshot.set.played.auto) return;
    writePlayed({ auto });
    engine.mix({ auto: snapshot.set.played.auto, hold });
  }

  function setDeckPlayed(deck: DeckId, change: Partial<DeckPlayed>): void {
    const { decks } = snapshot.set.played;
    const was = decks[deck] ?? NEW_DECK_PLAYED;
    const now = { ...was, ...change };
    if (now.sync === was.sync && now.muted === was.muted) return;
    writePlayed({ decks: { ...decks, [deck]: now } });
    engine.arrange(engineDecks(snapshot.set));
  }

  // --- playing ---

  /** Starts them, or lets them go when every one of them waits already. */
  function launch(starts: readonly Start[], instant: boolean): void {
    if (starts.length === 0) return;
    const waiting = new Set(
      snapshot.engine.decks.flatMap((deck) => deck.waiting.map((clip) => clip.id)),
    );
    if (!instant && starts.every(({ clip }) => waiting.has(clip.id))) {
      for (const { deck } of starts) engine.send({ kind: 'cancel', deck });
      return;
    }
    engine.send({
      kind: 'launch',
      wait: instant ? 0 : snapshot.set.played.launchWait,
      starts: starts.map(({ deck, clip }) => ({ deck, clip: engineClip(clip) })),
    });
    // A file that could not be had is tried again.
    for (const { clip } of starts) {
      if (snapshot.lost[clip.tune.sidHash] !== undefined) fetchBytes(clip.tune.sidHash);
    }
  }

  function resume(deck: DeckId): void {
    engine.send({ kind: 'resume', deck, wait: snapshot.set.played.launchWait });
  }

  /** The deck's Play: a stopped clip it still holds is launched, and a paused one carries on. */
  function playOn(id: DeckId): void {
    const deck = findDeck(snapshot.set.arranged, id);
    const held = deck && heldClip(snapshot, deck);
    if (held) launch([{ deck: id, clip: held }], false);
    else resume(id);
  }

  function toggleTransport(from: 'top' | 'where-it-stopped'): void {
    if (isRunning(snapshot.engine)) engine.send({ kind: 'stop', deck: null });
    else if (canPlay(snapshot.engine)) engine.send({ kind: 'play', from });
  }

  // --- controls ---

  function useApp(
    ref: Extract<ControlRef, { of: 'app' }>,
    state: ControlState,
    value: number | undefined,
  ): void {
    switch (ref.control) {
      case 'play':
        toggleTransport('top');
        break;
      case 'play-on':
        engine.send({ kind: 'play', from: 'where-it-stopped' });
        break;
      case 'stop':
        engine.send({ kind: 'stop', deck: null });
        break;
      case 'launch-wait': {
        const place = withinRange(value, state);
        if (place !== null) setLaunchWait(LAUNCH_WAITS[place].beats);
        break;
      }
      case 'add-deck':
        addNewDeck();
        break;
    }
  }

  function useMixer(
    ref: Extract<ControlRef, { of: 'mixer' }>,
    state: ControlState,
    value: number | undefined,
  ): void {
    const turnedOn = value === undefined ? !state.on : value !== 0;
    switch (ref.control) {
      case 'bpm': {
        const bpm = withinRange(value, state);
        if (bpm !== null) engine.send({ kind: 'tempo', bpm });
        break;
      }
      case 'master':
        if (turnedOn) engine.send({ kind: 'lead', deck: null });
        break;
      case 'auto':
        setAuto(turnedOn);
        break;
    }
  }

  function useDeck(
    { deck, control }: Extract<ControlRef, { of: 'deck' }>,
    state: ControlState,
    value: number | undefined,
  ): void {
    const turnedOn = value === undefined ? !state.on : value !== 0;
    switch (control) {
      case 'play':
        if (state.on) engine.send({ kind: 'pause', deck });
        else playOn(deck);
        break;
      case 'restart':
        engine.send({ kind: 'restart', deck });
        break;
      case 'stop':
        engine.send({ kind: 'stop', deck });
        break;
      case 'mute':
        setDeckPlayed(deck, { muted: turnedOn });
        break;
      case 'sync':
        setDeckPlayed(deck, { sync: turnedOn });
        break;
      case 'master':
        if (turnedOn) engine.send({ kind: 'lead', deck });
        break;
      case 'half':
        stepRatio(deck, -1);
        break;
      case 'double':
        stepRatio(deck, 1);
        break;
      case 'device': {
        const place = withinRange(value, state);
        const found = findDeck(snapshot.set.arranged, deck);
        if (place === null || found === null) break;
        chooseDevice(deck, place === 0 ? null : deviceChoices(snapshot, found)[place - 1].id);
        break;
      }
      case 'add-track':
        addNewTrack(deck);
        break;
    }
  }

  function useSlot(ref: Extract<ControlRef, { of: 'slot' }>): void {
    const { arranged } = snapshot.set;
    const deck = findTrack(arranged, ref.track)?.deck;
    const clip = clipAt(arranged, ref);
    if (deck === undefined || clip === null) return;
    switch (ref.control) {
      case 'play': {
        const { press } = clipFace(snapshot, deck, clip);
        if (press === 'launch') launch([{ deck: deck.id, clip }], false);
        else if (press === 'resume') resume(deck.id);
        else engine.send({ kind: press, deck: deck.id });
        break;
      }
      case 'launch-now':
        launch([{ deck: deck.id, clip }], true);
        break;
      case 'restart':
        engine.send({ kind: 'restart', deck: deck.id });
        break;
    }
  }

  function useControl(ref: ControlRef, value?: number): void {
    if (!snapshot.ready) return;
    const state = controlState(snapshot, ref);
    if (!state.enabled) return;
    switch (ref.of) {
      case 'app':
        useApp(ref, state, value);
        break;
      case 'mixer':
        useMixer(ref, state, value);
        break;
      case 'deck':
        useDeck(ref, state, value);
        break;
      case 'track':
        editBy((a) => foldTrack(a, ref.track, value === undefined ? !state.on : value !== 0));
        break;
      case 'slot':
        useSlot(ref);
        break;
      case 'row':
        launch(rowFace(snapshot, ref.row).starts, ref.control === 'launch-now');
        break;
    }
  }

  // --- actions ---

  function launchSelected(instant: boolean): void {
    const { cursor } = snapshot.selection;
    switch (cursor.at) {
      case 'slot': {
        const ids = pickedIds();
        const allowed = ids.length === 1 ? mayStart : canStart;
        const starts = startsOfClips(snapshot.set.arranged, ids, (deck, clip) =>
          allowed(snapshot, deck, clip),
        );
        launch(starts, instant);
        break;
      }
      case 'row':
        useControl({ of: 'row', row: cursor.row, control: instant ? 'launch-now' : 'launch' });
        break;
      case 'deck-control':
        if (cursor.control === 'device') ask({ ask: 'devices', deck: cursor.deck });
        else useControl({ of: 'deck', deck: cursor.deck, control: cursor.control });
        break;
      case 'add-deck':
        useControl({ of: 'app', control: 'add-deck' });
        break;
    }
  }

  function useSelectedDeck(control: 'play' | 'restart' | 'stop' | 'mute'): void {
    const deck = deckAt(snapshot.set.arranged, snapshot.selection.cursor);
    if (deck !== null) useControl({ of: 'deck', deck, control });
  }

  function shiftSelected(side: -1 | 1): void {
    const { cursor } = snapshot.selection;
    const track = trackAt(cursor);
    if (track !== null) editBy((a) => shiftTrack(a, track, side));
    else if (cursor.at === 'deck' || cursor.at === 'deck-control') {
      editBy((a) => shiftDeck(a, cursor.deck, side));
    }
  }

  function copySelected(cut: boolean): void {
    const ids = pickedIds();
    if (ids.length === 0) return;
    const { arranged } = snapshot.set;
    const clipboard = clipboardOf(arranged, ids);
    if (cut) edit(removeClips(arranged, ids), undefined, { clipboard });
    else commit({ clipboard });
  }

  function paste(): void {
    const corner = pasteCorner(snapshot);
    const { clipboard } = snapshot;
    if (corner === null || clipboard === null) return;
    const landings = pasteLandings(snapshot.set.arranged, clipboard, corner);
    if (landings !== null) landCopies(landings);
  }

  function duplicateSelected(): void {
    const { arranged } = snapshot.set;
    const { cursor } = snapshot.selection;
    if (cursor.at === 'slot') {
      landCopies(duplicateLandings(arranged, pickedIds()));
    } else if (cursor.at === 'track') {
      const next = duplicateTrack(arranged, cursor.track, newId);
      const tracks = allTracks(next);
      const copy = tracks[tracks.findIndex((track) => track.id === cursor.track) + 1];
      edit(next, () => goTo({ at: 'track', track: copy.id }));
    }
  }

  function deleteSelected(): void {
    const { cursor } = snapshot.selection;
    switch (cursor.at) {
      case 'slot':
        editBy((a) => removeClips(a, pickedIds()));
        break;
      case 'track':
        editBy((a) => removeTrack(a, cursor.track));
        break;
      case 'deck':
        editBy((a) => removeDeck(a, cursor.deck));
        break;
    }
  }

  function renameSelected(): void {
    const track = trackAt(snapshot.selection.cursor);
    if (track === null) return;
    editBy((a) => foldTrack(a, track, false));
    ask({ ask: 'rename', track });
  }

  /** To the selected deck, else the first, else a new one. */
  function addToSelected(): void {
    const { arranged } = snapshot.set;
    const deck = deckAt(arranged, snapshot.selection.cursor) ?? arranged.decks[0]?.id;
    if (deck === undefined) addNewDeck();
    else addNewTrack(deck);
  }

  function act(action: SessionAction): void {
    if (!snapshot.ready) return;
    if (gestures.size > 0) {
      if (action === 'edit.undo' || action === 'edit.redo' || action === 'grid.leave') {
        for (const { cancel } of [...gestures]) cancel();
        return;
      }
      if (/^(edit\.|track\.|grid\.move)/.test(action)) return;
    }
    const { set, selection } = snapshot;
    switch (action) {
      case 'transport.toggle':
        toggleTransport('top');
        break;
      case 'transport.toggle-on':
        toggleTransport('where-it-stopped');
        break;
      case 'launch.selected':
        launchSelected(false);
        break;
      case 'launch.selected-now':
        launchSelected(true);
        break;
      case 'deck.play':
        useSelectedDeck('play');
        break;
      case 'deck.restart':
        useSelectedDeck('restart');
        break;
      case 'deck.stop':
        useSelectedDeck('stop');
        break;
      case 'deck.mute':
        useSelectedDeck('mute');
        break;
      case 'wait.beat':
        setLaunchWait(1);
        break;
      case 'wait.bar':
        setLaunchWait(4);
        break;
      case 'wait.off':
        setLaunchWait(0);
        break;
      case 'grid.up':
      case 'grid.down':
      case 'grid.left':
      case 'grid.right':
      case 'grid.extend-up':
      case 'grid.extend-down':
      case 'grid.extend-left':
      case 'grid.extend-right':
      case 'grid.first':
      case 'grid.last':
      case 'grid.leave':
        commit({ selection: moveCursor(set.arranged, selection, CURSOR_STEPS[action]) });
        break;
      case 'grid.select-all':
        commit({ selection: selectEveryClip(set.arranged, selection) });
        break;
      case 'grid.menu':
        ask({ ask: 'menu' });
        break;
      case 'grid.move-left':
        shiftSelected(-1);
        break;
      case 'grid.move-right':
        shiftSelected(1);
        break;
      case 'edit.undo':
        travel(undoStep);
        break;
      case 'edit.redo':
        travel(redoStep);
        break;
      case 'edit.cut':
        copySelected(true);
        break;
      case 'edit.copy':
        copySelected(false);
        break;
      case 'edit.paste':
        paste();
        break;
      case 'edit.duplicate':
        duplicateSelected();
        break;
      case 'edit.delete':
        deleteSelected();
        break;
      case 'track.rename':
        renameSelected();
        break;
      case 'track.add':
        addToSelected();
        break;
      case 'track.fold': {
        const track = trackAt(selection.cursor);
        if (track !== null) useControl({ of: 'track', track, control: 'fold' });
        break;
      }
      default: {
        const number = Number(action.slice('deck.mute.'.length));
        const deck = set.arranged.decks.find((d) => d.number === number);
        if (deck) useControl({ of: 'deck', deck: deck.id, control: 'mute' });
      }
    }
  }

  // --- placing and dragging ---

  /** The clip a tune makes in the slot; null when it may not be placed there. */
  function tuneLanding(tune: TuneSelection, at: SlotRef, id: () => string): Landing | null {
    const found = findTrack(snapshot.set.arranged, at.track);
    if (!tune.readable || found === null || found.track.folded || at.row < 0) return null;
    const device = snapshot.devices.find((d) => d.id === found.deck.device?.id) ?? null;
    if (playability(tune, device) !== null) return null;
    const { sidHash, subtune, startSubtune, fileTitle } = tune;
    const clip: SetClip = {
      id: id(),
      tune: { sidHash, subtune: subtune ?? startSubtune },
      voices: ALL_VOICES,
      ratio: null,
      name: subtune === null ? fileTitle : `${fileTitle} · ${subtune}`,
      color: found.track.color,
    };
    return { clip, at: { track: at.track, row: at.row } };
  }

  /** The one answer both the drag's marks and the drop are made from; null when refused. */
  function planned(drag: Drag, id: () => string): Planned | null {
    const { arranged } = snapshot.set;
    switch (drag.of) {
      case 'tune': {
        const clip = tuneLanding(drag.tune, drag.onto, id);
        return clip && landing(arranged, [clip]);
      }
      case 'clips': {
        const { from, onto, copy } = drag;
        const one = clipAt(arranged, from);
        const ids = isSelected(snapshot.selection, from) ? pickedIds() : one ? [one.id] : [];
        const moved = moveLandings(arranged, ids, from, onto);
        if (moved === null || moved.length === 0) return null;
        // A copy dropped where it was taken from would only take the place of its original.
        const still = from.track === onto.track && from.row === onto.row;
        return landing(arranged, copy && !still ? asCopies(moved, id) : moved);
      }
      case 'track': {
        const { track, to } = drag;
        const target = findDeck(arranged, to.deck);
        if (findTrack(arranged, track) === null || target === null) return null;
        if (to.before !== null && !target.tracks.some((t) => t.id === to.before)) return null;
        return {
          arranged: moveTrack(arranged, track, to),
          fills: [],
          select: () => goTo({ at: 'track', track }),
        };
      }
      case 'deck': {
        const { deck, before } = drag;
        if (findDeck(arranged, deck) === null) return null;
        if (before !== null && findDeck(arranged, before) === null) return null;
        return {
          arranged: moveDeck(arranged, deck, before),
          fills: [],
          select: () => goTo({ at: 'deck', deck }),
        };
      }
    }
  }

  /** Edits a placed tune in, and sees to its bytes. */
  function putTune(tune: TuneSelection, next: Arrangement, select?: Select): void {
    const { sidHash, fileTitle, fileName, sids, fm } = tune;
    records.set(sidHash, { sidHash, title: fileTitle, fileName, sids, fm });
    lastPlaced.set(sidHash, (placements += 1));
    edit(next, select);
    fetchBytes(sidHash);
  }

  /**
   * The selected slot, or else the first empty slot of the selected track (a deck's first) below
   * what its deck has loaded.
   */
  function placeSlot(): SlotRef | null {
    const { arranged } = snapshot.set;
    const { cursor } = snapshot.selection;
    if (cursor.at === 'slot') return { track: cursor.track, row: cursor.row };
    const id =
      cursor.at === 'track'
        ? cursor.track
        : cursor.at === 'deck' || cursor.at === 'deck-control'
          ? findDeck(arranged, cursor.deck)?.tracks[0]?.id
          : undefined;
    const found = id === undefined ? null : findTrack(arranged, id);
    if (found === null) return null;
    const loaded = snapshot.engine.decks.find((d) => d.id === found.deck.id)?.clips ?? [];
    const rows = loaded.flatMap((clip) => {
      const place = placedClips(arranged).get(clip.id);
      return place?.deck === found.deck.id ? [place.row] : [];
    });
    let row = Math.max(-1, ...rows) + 1;
    while (found.track.clips[row]) row += 1;
    return { track: found.track.id, row };
  }

  /** The selection, moved off whatever is not there to be selected. */
  function settled(selection: GridSelection): GridSelection {
    return settleSelection(snapshot.set.arranged, snapshot.set.arranged, selection);
  }

  subscriptions.add(app.subscribe(onApp));
  subscriptions.add(engine.subscribe(onEngine));
  if (options.startingSet) start(options.startingSet);
  else if (devicesKnown()) startFresh();
  else {
    startTimer = timers.setTimeout(() => {
      startTimer = null;
      log?.warn('not every device has been heard of; starting the set without them');
      startFresh();
    }, START_TIMEOUT_MS);
  }

  return {
    getSnapshot: () => snapshot,

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    onProgress(listener) {
      const off = engine.onProgress((progress) => {
        try {
          listener(progress);
        } catch (error) {
          log?.error(`listener failed: ${String(error)}`);
        }
      });
      subscriptions.add(off);
      return () => {
        subscriptions.delete(off);
        off();
      };
    },

    use(control: ControlName, value?: number) {
      const ref = readControl(control);
      if (ref !== null) useControl(ref, value);
    },

    act,

    select(at, how = 'only') {
      if (!snapshot.ready) return;
      commit({ selection: selectSlot(snapshot.set.arranged, snapshot.selection, at, how) });
    },

    goTo(cursor) {
      if (snapshot.ready) commit({ selection: settled(goTo(cursor)) });
    },

    aim(target) {
      if (snapshot.ready) commit({ selection: settled(aimAt(snapshot.selection, target)) });
    },

    planDrop(drag) {
      if (!snapshot.ready) return null;
      let made = 0;
      const plan = planned(drag, () => `planned:${(made += 1)}`);
      if (plan === null) return null;
      const sound = soundChange(snapshot.set.arranged, plan.arranged, (deck, clip) =>
        mayStart(snapshot, deck, clip),
      );
      return { fills: plan.fills, stops: stoppedBy(sound, snapshot.engine) };
    },

    drop(drag) {
      if (!snapshot.ready) return false;
      const plan = planned(drag, newId);
      if (plan === null || plan.arranged === snapshot.set.arranged) return false;
      if (drag.of === 'tune') putTune(drag.tune, plan.arranged, plan.select);
      else edit(plan.arranged, plan.select);
      return true;
    },

    place(tune) {
      const at = snapshot.ready ? placeSlot() : null;
      const clip = at && tuneLanding(tune, at, newId);
      if (clip === null) return false;
      putTune(tune, landClips(snapshot.set.arranged, [clip]));
      return true;
    },

    resizeTrack(track, width) {
      editBy((a) => resizeTrack(a, track, width));
    },

    resizeEveryTrack(width) {
      editBy((a) => resizeEveryTrack(a, width));
    },

    resetTrackWidth(track) {
      editBy((a) => resizeTrack(a, track, TRACK_WIDTH.start));
    },

    renameTrack(track, name) {
      editBy((a) => renameTrack(a, track, name));
    },

    color(place) {
      const { cursor } = snapshot.selection;
      if (cursor.at === 'slot') editBy((a) => colorClips(a, pickedIds(), place));
      else if (cursor.at === 'track') editBy((a) => colorTrack(a, cursor.track, place));
    },

    chooseDevice(deck, device) {
      if (snapshot.ready) chooseDevice(deck, device);
    },

    holdGesture(cancel) {
      const gesture = { cancel };
      gestures.add(gesture);
      return () => {
        gestures.delete(gesture);
      };
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (startTimer !== null) timers.clearTimeout(startTimer);
      forgetAsked();
      for (const off of subscriptions) off();
      subscriptions.clear();
      listeners.clear();
    },
  };
}

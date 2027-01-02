/**
 * Every edit to the decks, tracks and clips of a set. Each takes an arrangement and returns the next
 * one: the same one when it changes nothing or is refused, and otherwise one that keeps every deck,
 * track and clip it did not touch, which the screen and undo both rely on.
 */
import type { Device, DeviceId } from '../model/index.js';
import {
  COLOR_COUNT,
  DECK_MIN_WIDTH,
  FACTORY_COLORS,
  TRACK_NAME_MAX,
  TRACK_WIDTH,
} from './defaults.js';
import { allTracks, filledRows, findDeck, findTrack } from './find.js';
import type { Landing } from './groups.js';
import type {
  Arrangement,
  ClipId,
  ColorPlace,
  DeckId,
  SetClip,
  SetDeck,
  SetTrack,
  TempoRatio,
  TrackId,
  WantedDevice,
} from './types.js';

/** `list` with `change` applied to each; the same list when none of them changed. */
function mapKept<T>(list: readonly T[], change: (item: T) => T): readonly T[] {
  const next = list.map(change);
  return next.every((item, i) => item === list[i]) ? list : next;
}

function sameOrder<T>(x: readonly T[], y: readonly T[]): boolean {
  return x.length === y.length && x.every((item, i) => item === y[i]);
}

/** `list` with `item` before the one with the id `before`, or last with null; null when there is no such one. */
function insertBefore<T extends { readonly id: string }>(
  list: readonly T[],
  item: T,
  before: string | null,
): readonly T[] | null {
  const at = before === null ? list.length : list.findIndex((other) => other.id === before);
  return at === -1 ? null : [...list.slice(0, at), item, ...list.slice(at)];
}

function mapDecks(a: Arrangement, change: (deck: SetDeck) => SetDeck): Arrangement {
  const decks = mapKept(a.decks, change);
  return decks === a.decks ? a : { ...a, decks };
}

function mapDeck(a: Arrangement, id: DeckId, change: (deck: SetDeck) => SetDeck): Arrangement {
  return mapDecks(a, (deck) => (deck.id === id ? change(deck) : deck));
}

function withTracks(deck: SetDeck, tracks: readonly SetTrack[]): SetDeck {
  return sameOrder(tracks, deck.tracks) ? deck : { ...deck, tracks };
}

function mapTracks(a: Arrangement, change: (track: SetTrack) => SetTrack): Arrangement {
  return mapDecks(a, (deck) => withTracks(deck, mapKept(deck.tracks, change)));
}

function mapTrack(a: Arrangement, id: TrackId, change: (track: SetTrack) => SetTrack): Arrangement {
  return mapTracks(a, (track) => (track.id === id ? change(track) : track));
}

/** `track` with each clip replaced by `change`'s answer, null taking it out; the same track when none changed. */
function mapClips(track: SetTrack, change: (clip: SetClip) => SetClip | null): SetTrack {
  let changed = false;
  const clips: Record<number, SetClip> = {};
  for (const row of filledRows(track)) {
    const clip = track.clips[row];
    const next = change(clip);
    if (next !== clip) changed = true;
    if (next !== null) clips[row] = next;
  }
  return changed ? { ...track, clips } : track;
}

function deckHolds(deck: SetDeck, device: DeviceId): boolean {
  return deck.device?.id === device;
}

/** Only the two fields a set keeps: what is passed in may be a whole `Device`. */
function wantedOf(device: WantedDevice): WantedDevice {
  return { id: device.id, name: device.name };
}

function isColor(color: ColorPlace): boolean {
  return Number.isInteger(color) && color >= 0 && color < COLOR_COUNT;
}

/**
 * A deck after the last, with the lowest free number and one new track. Refused when another deck
 * holds the device.
 */
export function addDeck(
  a: Arrangement,
  device: WantedDevice | null,
  newId: () => string,
): Arrangement {
  if (device !== null && a.decks.some((deck) => deckHolds(deck, device.id))) return a;
  const taken = new Set(a.decks.map((deck) => deck.number));
  let number = 1;
  while (taken.has(number)) number += 1;
  const deck: SetDeck = {
    id: newId(),
    number,
    device: device === null ? null : wantedOf(device),
    tracks: [],
  };
  return addTrack({ ...a, decks: [...a.decks, deck] }, deck.id, newId);
}

export function removeDeck(a: Arrangement, deck: DeckId): Arrangement {
  const decks = a.decks.filter((d) => d.id !== deck);
  return decks.length === a.decks.length ? a : { ...a, decks };
}

/** Moves a deck before the deck `before`, or last with null. */
export function moveDeck(a: Arrangement, deck: DeckId, before: DeckId | null): Arrangement {
  const moving = findDeck(a, deck);
  if (moving === null || before === deck) return a;
  const decks = insertBefore(
    a.decks.filter((d) => d !== moving),
    moving,
    before,
  );
  return decks === null || sameOrder(decks, a.decks) ? a : { ...a, decks };
}

/** Refused when another deck holds the device. */
export function setDevice(a: Arrangement, deck: DeckId, device: WantedDevice | null): Arrangement {
  if (device !== null && a.decks.some((d) => d.id !== deck && deckHolds(d, device.id))) return a;
  return mapDeck(a, deck, (d) => {
    if (device === null) return d.device === null ? d : { ...d, device: null };
    if (d.device?.id === device.id && d.device.name === device.name) return d;
    return { ...d, device: wantedOf(device) };
  });
}

/**
 * The first switched-on device, in settings order, that is among the `available` and that no deck
 * holds; null when there is none.
 */
export function freeDevice(
  a: Arrangement,
  devices: readonly Device[],
  available: readonly DeviceId[],
): WantedDevice | null {
  const free = devices.find(
    (device) =>
      device.on &&
      available.includes(device.id) &&
      !a.decks.some((deck) => deckHolds(deck, device.id)),
  );
  return free ? wantedOf(free) : null;
}

/**
 * A new track, last in the deck. It is named `Track N`, where N is how many tracks the set will
 * have, or the next one no track is named by, and takes the next of `FACTORY_COLORS`.
 */
export function addTrack(a: Arrangement, deck: DeckId, newId: () => string): Arrangement {
  if (findDeck(a, deck) === null) return a;
  const tracks = allTracks(a);
  const names = new Set(tracks.map((t) => t.name));
  let n = tracks.length + 1;
  while (names.has(`Track ${n}`)) n += 1;
  const track: SetTrack = {
    id: newId(),
    name: `Track ${n}`,
    color: FACTORY_COLORS[a.colorsTaken % FACTORY_COLORS.length],
    width: TRACK_WIDTH.start,
    folded: false,
    clips: {},
  };
  const next = mapDeck(a, deck, (d) => ({ ...d, tracks: [...d.tracks, track] }));
  return { ...next, colorsTaken: a.colorsTaken + 1 };
}

/** A copy just after the track, in the same deck, with new ids. It takes no color from the run. */
export function duplicateTrack(a: Arrangement, track: TrackId, newId: () => string): Arrangement {
  const found = findTrack(a, track);
  if (found === null) return a;
  const copy = mapClips({ ...found.track, id: newId() }, (clip) => ({ ...clip, id: newId() }));
  return mapDeck(a, found.deck.id, (d) => ({
    ...d,
    tracks: d.tracks.flatMap((t) => (t === found.track ? [t, copy] : [t])),
  }));
}

/** The deck stays, even with no tracks left. */
export function removeTrack(a: Arrangement, track: TrackId): Arrangement {
  return mapDecks(a, (deck) =>
    withTracks(
      deck,
      deck.tracks.filter((t) => t.id !== track),
    ),
  );
}

/** Moves a track within its deck or into another, before the track `before`, or last with null. */
export function moveTrack(
  a: Arrangement,
  track: TrackId,
  to: { readonly deck: DeckId; readonly before: TrackId | null },
): Arrangement {
  const found = findTrack(a, track);
  const target = findDeck(a, to.deck);
  if (found === null || target === null || to.before === track) return a;
  const tracks = insertBefore(
    target.tracks.filter((t) => t !== found.track),
    found.track,
    to.before,
  );
  if (tracks === null) return a;
  return mapDecks(a, (deck) => {
    if (deck === target) return withTracks(deck, tracks);
    return withTracks(
      deck,
      deck.tracks.filter((t) => t !== found.track),
    );
  });
}

/** Trimmed and cut to `TRACK_NAME_MAX`. An empty name changes nothing. */
export function renameTrack(a: Arrangement, track: TrackId, name: string): Arrangement {
  const next = name.trim().slice(0, TRACK_NAME_MAX);
  if (next === '') return a;
  return mapTrack(a, track, (t) => (t.name === next ? t : { ...t, name: next }));
}

export function foldTrack(a: Arrangement, track: TrackId, folded: boolean): Arrangement {
  return mapTrack(a, track, (t) => (t.folded === folded ? t : { ...t, folded }));
}

/** Colors the track only, never its clips. A color outside the `COLOR_COUNT` places changes nothing. */
export function colorTrack(a: Arrangement, track: TrackId, color: ColorPlace): Arrangement {
  if (!isColor(color)) return a;
  return mapTrack(a, track, (t) => (t.color === color ? t : { ...t, color }));
}

/**
 * The narrowest `track` may be made on its own: at least `TRACK_WIDTH.min`, and wide enough that the
 * deck's tracks, as they are shown, add up to `DECK_MIN_WIDTH`.
 */
export function narrowestTrack(deck: SetDeck, track: SetTrack): number {
  const others = deck.tracks.reduce(
    (sum, t) => (t.id === track.id ? sum : sum + (t.folded ? TRACK_WIDTH.folded : t.width)),
    0,
  );
  return Math.max(TRACK_WIDTH.min, DECK_MIN_WIDTH - others);
}

/** The narrowest every track of the deck may be made at once, by the same two limits. */
export function narrowestTogether(deck: SetDeck): number {
  const folded = deck.tracks.filter((t) => t.folded).length;
  const open = deck.tracks.length - folded;
  if (open === 0) return TRACK_WIDTH.min;
  const share = Math.ceil((DECK_MIN_WIDTH - folded * TRACK_WIDTH.folded) / open);
  return Math.max(TRACK_WIDTH.min, share);
}

function withWidth(track: SetTrack, width: number): SetTrack {
  return track.width === width ? track : { ...track, width };
}

/** Rounded, and held to `narrowestTrack`. */
export function resizeTrack(a: Arrangement, track: TrackId, width: number): Arrangement {
  const found = findTrack(a, track);
  if (found === null || !Number.isFinite(width)) return a;
  const held = Math.max(Math.round(width), narrowestTrack(found.deck, found.track));
  return mapTrack(a, track, (t) => withWidth(t, held));
}

/** Every track to one width, rounded, and held in each deck to its `narrowestTogether`. */
export function resizeEveryTrack(a: Arrangement, width: number): Arrangement {
  if (!Number.isFinite(width)) return a;
  return mapDecks(a, (deck) => {
    const held = Math.max(Math.round(width), narrowestTogether(deck));
    return withTracks(
      deck,
      deck.tracks.map((t) => withWidth(t, held)),
    );
  });
}

/**
 * Puts each clip in its slot, out of wherever it was: placing, moving and pasting. What a slot held
 * is replaced. Refused whole when any slot is not on the grid.
 */
export function landClips(a: Arrangement, landings: readonly Landing[]): Arrangement {
  const offGrid = landings.some(
    ({ at }) => !Number.isInteger(at.row) || at.row < 0 || findTrack(a, at.track) === null,
  );
  if (offGrid) return a;
  const moving = new Set(landings.map(({ clip }) => clip.id));
  return mapTracks(a, (track) => {
    const stayed = mapClips(track, (clip) => (moving.has(clip.id) ? null : clip));
    const arriving = landings.filter(({ at }) => at.track === track.id);
    if (arriving.length === 0) return stayed;
    const clips: Record<number, SetClip> = { ...stayed.clips };
    for (const { clip, at } of arriving) clips[at.row] = clip;
    const rows = Object.keys(clips).map(Number);
    const same =
      rows.length === Object.keys(track.clips).length &&
      rows.every((row) => clips[row] === track.clips[row]);
    return same ? track : { ...track, clips };
  });
}

export function removeClips(a: Arrangement, ids: readonly ClipId[]): Arrangement {
  const gone = new Set(ids);
  return mapTracks(a, (track) => mapClips(track, (clip) => (gone.has(clip.id) ? null : clip)));
}

/** A color outside the `COLOR_COUNT` places changes nothing. */
export function colorClips(a: Arrangement, ids: readonly ClipId[], color: ColorPlace): Arrangement {
  if (!isColor(color)) return a;
  const colored = new Set(ids);
  return mapTracks(a, (track) =>
    mapClips(track, (clip) =>
      colored.has(clip.id) && clip.color !== color ? { ...clip, color } : clip,
    ),
  );
}

/** The tempo ratio the clip keeps; null leaves it to Sync again. */
export function keepRatio(a: Arrangement, clip: ClipId, ratio: TempoRatio | null): Arrangement {
  return mapTracks(a, (track) =>
    mapClips(track, (c) => (c.id === clip && c.ratio !== ratio ? { ...c, ratio } : c)),
  );
}

/**
 * A set as a document: decks holding tracks holding clips. Plain, versioned data, because it is
 * saved and shared. Every record is replaced rather than changed, and what an edit did not touch is
 * the same object as before.
 */
import type { ClipId, DeckId, EngineClip, TempoRatio, TuneKey } from '../engine/index.js';
import type { DeviceId } from '../model/index.js';

export type { ClipId, DeckId, TempoRatio, TuneKey };

export const SET_VERSION = 1;

/** Permanent, never used again. */
export type TrackId = string;

/** A place in the theme's colors, never a color: 0 to COLOR_COUNT - 1, shade by shade from the lightest, COLOR_HUES to a shade. */
export type ColorPlace = number;

/** Beats; 0 is Off. */
export type LaunchWait = 0 | 1 | 4 | 8 | 16;

export interface SetDocument {
  readonly version: typeof SET_VERSION;
  /** What undo steps through. */
  readonly arranged: Arrangement;
  /** What undo leaves alone. */
  readonly played: PlayedPart;
  /** By hash. A tune still being fetched is not here yet. */
  readonly tunes: Readonly<Record<string, SetTune>>;
}

export interface Arrangement {
  /** Left to right. */
  readonly decks: readonly SetDeck[];
  /** How many tracks have taken a color from `FACTORY_COLORS`. */
  readonly colorsTaken: number;
}

export interface SetDeck {
  readonly id: DeckId;
  /** On its header; it keeps it wherever it moves. */
  readonly number: number;
  /** Null is "No device". No two decks hold the same one. */
  readonly device: WantedDevice | null;
  /** May be empty. */
  readonly tracks: readonly SetTrack[];
}

/** The id finds the device in this setup; the name is what a setup without it can show. */
export interface WantedDevice {
  readonly id: DeviceId;
  readonly name: string;
}

export interface SetTrack {
  readonly id: TrackId;
  readonly name: string;
  readonly color: ColorPlace;
  /** While open, CSS px at 100% zoom. */
  readonly width: number;
  readonly folded: boolean;
  /** By row, from 0. An empty slot has no entry, so a set of hours holds only its clips. */
  readonly clips: Readonly<Record<number, SetClip>>;
}

/** A whole tune in a slot: what the engine is sent, with a name and a color. */
export interface SetClip extends EngineClip {
  /** Kept once the DJ has pressed ½ or 2×; null while Sync guesses. */
  readonly ratio: TempoRatio | null;
  readonly name: string;
  readonly color: ColorPlace;
}

export interface SetTune {
  readonly sidHash: string;
  readonly bytes: Uint8Array;
  readonly title: string;
  readonly fileName: string;
  /** With `fm`, what decides which devices can play it. */
  readonly sids: number;
  readonly fm: boolean;
}

export interface PlayedPart {
  readonly bpm: number;
  readonly auto: boolean;
  readonly launchWait: LaunchWait;
  /** By deck id. A deck with no entry has `NEW_DECK_PLAYED`; a deleted one keeps its entry, for an undo. */
  readonly decks: Readonly<Record<DeckId, DeckPlayed>>;
}

export interface DeckPlayed {
  readonly sync: boolean;
  readonly muted: boolean;
}

export interface SlotRef {
  readonly track: TrackId;
  readonly row: number;
}

export interface PlacedClip extends SlotRef {
  readonly deck: DeckId;
  readonly clip: SetClip;
}

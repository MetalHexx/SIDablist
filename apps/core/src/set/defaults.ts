import type { ColorPlace, DeckPlayed, LaunchWait, PlayedPart } from './types.js';

export const COLOR_HUES = 14;
export const COLOR_SHADES = 5;
export const COLOR_COUNT = 70;

/** The run each new track takes the next of, over and over: the second shade, neighbors far apart, gray left out. */
export const FACTORY_COLORS: readonly ColorPlace[] = [
  14, 19, 24, 16, 21, 26, 18, 23, 15, 20, 25, 17, 22,
];

/** A track's widths, CSS px at 100% zoom. */
export const TRACK_WIDTH = { start: 220, min: 120, folded: 28 } as const;
export const DECK_MIN_WIDTH = 220;
export const TRACK_NAME_MAX = 80;

export const LAUNCH_WAITS: readonly { readonly beats: LaunchWait; readonly label: string }[] = [
  { beats: 0, label: 'Off' },
  { beats: 1, label: '1 beat' },
  { beats: 4, label: '1 bar' },
  { beats: 8, label: '2 bars' },
  { beats: 16, label: '4 bars' },
];

export const NEW_DECK_PLAYED: DeckPlayed = { sync: true, muted: false };
export const NEW_PLAYED: PlayedPart = { bpm: 120, auto: true, launchWait: 4, decks: {} };

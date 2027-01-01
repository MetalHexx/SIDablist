/** The hues of the swatch set, in the order of a row of places. */
export const SWATCH_HUES = [
  'red',
  'orange',
  'amber',
  'yellow',
  'lime',
  'green',
  'teal',
  'cyan',
  'azure',
  'blue',
  'violet',
  'orchid',
  'pink',
  'grey',
] as const;

export type SwatchHue = (typeof SWATCH_HUES)[number];

/** How many shades each hue comes in, lightest first. */
export const SWATCH_SHADES = 5;

/** How many places there are: places are numbered row by row, one row per shade. */
export const SWATCH_COUNT: number = SWATCH_HUES.length * SWATCH_SHADES;

/** The name of a place, such as "Red 1" for place 0: its hue and its shade counted from 1. */
export function swatchLabel(place: number): string {
  const hue = SWATCH_HUES[place % SWATCH_HUES.length];
  const shade = Math.floor(place / SWATCH_HUES.length) + 1;
  return `${hue[0].toUpperCase()}${hue.slice(1)} ${shade}`;
}

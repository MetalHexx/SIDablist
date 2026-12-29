import type { FileRow } from '@live-sid/core';

/** A length as `m:ss`, rounded to the second; blank when it is not known. */
export function formatLength(ms: number | null): string {
  if (ms === null) return '';
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

/** A tempo as a whole number; blank when it is not known. */
export function formatBpm(bpm: number | null): string {
  return bpm === null ? '' : String(Math.round(bpm));
}

const CHIPS: Readonly<Record<NonNullable<FileRow['chipModel']>, string>> = {
  '6581': '6581',
  '8580': '8580',
  any: 'Any',
};

const CLOCKS: Readonly<Record<NonNullable<FileRow['clock']>, string>> = {
  pal: 'PAL',
  ntsc: 'NTSC',
  any: 'Any',
};

/** A dash where the file does not say: the cell is about this tune and has no answer. */
const UNKNOWN = '—';

export function formatChip(chip: FileRow['chipModel']): string {
  return chip === null ? UNKNOWN : CHIPS[chip];
}

export function formatClock(clock: FileRow['clock']): string {
  return clock === null ? UNKNOWN : CLOCKS[clock];
}

/** A count with thousands separators: `61,722`. */
export function formatCount(count: number): string {
  return count.toLocaleString('en-US');
}

/** How many tunes a selection holds: `1 tune`, `1,234 tunes`. */
export function formatTunes(count: number): string {
  return `${formatCount(count)} ${count === 1 ? 'tune' : 'tunes'}`;
}

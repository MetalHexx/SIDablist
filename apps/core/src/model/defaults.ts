import { COLUMNS, GROUPINGS, type ColumnId, type GroupingId } from '../collection/types.js';
import type { Layout, PanelId, Settings } from './types.js';

const COLUMNS_OFF: readonly ColumnId[] = ['group', 'folder'];

export const DEFAULT_SETTINGS: Settings = {
  developerMode: false,
  theme: 'dark',
  zoom: 100,
  library: {
    groupings: Object.fromEntries(GROUPINGS.map((g) => [g, true])) as Record<GroupingId, boolean>,
    columns: Object.fromEntries(COLUMNS.map((c) => [c, !COLUMNS_OFF.includes(c)])) as Record<
      ColumnId,
      boolean
    >,
  },
  playback: { sync: 'beat' },
};

export const DEFAULT_LAYOUT: Layout = {
  view: 'session',
  browse: true,
  browser: { session: true, arrangement: false, dj: false },
  strip: { shared: false, dj: false },
  developer: false,
  sizes: { browser: 320, browse: 268, strip: 180, developer: 264 },
};

/** The prototype's drag limits, the one home for them. */
export const PANEL_LIMITS: Readonly<
  Record<PanelId, { readonly min: number; readonly max: number }>
> = {
  browser: { min: 160, max: 720 },
  browse: { min: 180, max: 480 },
  strip: { min: 96, max: 400 },
  developer: { min: 220, max: 440 },
};

export function clampPanelSize(panel: PanelId, px: number): number {
  const { min, max } = PANEL_LIMITS[panel];
  return Math.min(max, Math.max(min, px));
}

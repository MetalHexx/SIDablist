import type { Layout, PanelId, Settings } from './types.js';

export const DEFAULT_SETTINGS: Settings = { developerMode: false, theme: 'dark', zoom: 100 };

export const DEFAULT_LAYOUT: Layout = {
  view: 'session',
  browser: { session: true, arrangement: false, dj: false },
  strip: { shared: true, dj: false },
  developer: false,
  sizes: { browser: 248, strip: 180, developer: 264 },
};

/** The prototype's drag limits, the one home for them. */
export const PANEL_LIMITS: Readonly<
  Record<PanelId, { readonly min: number; readonly max: number }>
> = {
  browser: { min: 180, max: 480 },
  strip: { min: 96, max: 400 },
  developer: { min: 220, max: 440 },
};

export function clampPanelSize(panel: PanelId, px: number): number {
  const { min, max } = PANEL_LIMITS[panel];
  return Math.min(max, Math.max(min, px));
}

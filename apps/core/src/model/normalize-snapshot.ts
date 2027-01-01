import {
  COLUMNS,
  GROUPINGS,
  type ColumnId,
  type GroupingId,
  type LibrarySettings,
} from '../collection/types.js';
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, clampPanelSize } from './defaults.js';
import {
  VIEWS,
  ZOOM_LEVELS,
  type ChipModel,
  type Clock,
  type Device,
  type Layout,
  type PanelId,
  type Settings,
  type StoredSnapshot,
  type ViewId,
  type WindowState,
  type ZoomLevel,
} from './types.js';

type Rec = Readonly<Record<string, unknown>>;

const PANELS: readonly PanelId[] = ['browser', 'browse', 'strip', 'developer'];
const CLOCKS: readonly Clock[] = ['pal', 'ntsc'];
const CHIP_MODELS: readonly ChipModel[] = ['6581', '8580'];

function isRec(value: unknown): value is Rec {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function bool(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

function nearestZoom(value: number): ZoomLevel {
  let best: ZoomLevel = ZOOM_LEVELS[0];
  for (const level of ZOOM_LEVELS) {
    if (Math.abs(level - value) < Math.abs(best - value)) best = level;
  }
  return best;
}

function normalizeLibrary(raw: unknown): LibrarySettings {
  const r = isRec(raw) ? raw : {};
  const groupings = isRec(r['groupings']) ? r['groupings'] : {};
  const columns = isRec(r['columns']) ? r['columns'] : {};
  const defaults = DEFAULT_SETTINGS.library;
  return {
    groupings: Object.fromEntries(
      GROUPINGS.map((g) => [g, bool(groupings[g], defaults.groupings[g])]),
    ) as Record<GroupingId, boolean>,
    columns: Object.fromEntries(
      COLUMNS.map((c) => [c, c === 'title' || bool(columns[c], defaults.columns[c])]),
    ) as Record<ColumnId, boolean>,
  };
}

function normalizePlayback(raw: unknown): Settings['playback'] {
  const r = isRec(raw) ? raw : {};
  return { sync: r['sync'] === 'tempo' ? 'tempo' : DEFAULT_SETTINGS.playback.sync };
}

function normalizeSettings(raw: unknown): Settings {
  const r = isRec(raw) ? raw : {};
  return {
    developerMode: bool(r['developerMode'], DEFAULT_SETTINGS.developerMode),
    theme: nonEmptyString(r['theme']) ? r['theme'] : DEFAULT_SETTINGS.theme,
    zoom:
      typeof r['zoom'] === 'number' && Number.isFinite(r['zoom'])
        ? nearestZoom(r['zoom'])
        : DEFAULT_SETTINGS.zoom,
    library: normalizeLibrary(r['library']),
    playback: normalizePlayback(r['playback']),
  };
}

function normalizeLayout(raw: unknown): Layout {
  const r = isRec(raw) ? raw : {};
  const browser = isRec(r['browser']) ? r['browser'] : {};
  const strip = isRec(r['strip']) ? r['strip'] : {};
  const sizes = isRec(r['sizes']) ? r['sizes'] : {};
  const view = VIEWS.find((v) => v === r['view']) ?? DEFAULT_LAYOUT.view;
  const browserFlags = Object.fromEntries(
    VIEWS.map((v) => [v, bool(browser[v], DEFAULT_LAYOUT.browser[v])]),
  ) as Record<ViewId, boolean>;
  const panelSizes = Object.fromEntries(
    PANELS.map((p) => {
      const size = sizes[p];
      return [
        p,
        typeof size === 'number' && Number.isFinite(size)
          ? clampPanelSize(p, size)
          : DEFAULT_LAYOUT.sizes[p],
      ];
    }),
  ) as Record<PanelId, number>;
  return {
    view,
    browse: bool(r['browse'], DEFAULT_LAYOUT.browse),
    browser: browserFlags,
    strip: {
      shared: bool(strip['shared'], DEFAULT_LAYOUT.strip.shared),
      dj: bool(strip['dj'], DEFAULT_LAYOUT.strip.dj),
    },
    developer: bool(r['developer'], DEFAULT_LAYOUT.developer),
    sizes: panelSizes,
  };
}

function normalizeDevice(raw: unknown): Device | null {
  if (!isRec(raw)) return null;
  const { id, output, name, type, clock, chips, on } = raw;
  if (!nonEmptyString(id) || !nonEmptyString(output)) return null;
  const knownClock = CLOCKS.find((c) => c === clock);
  if (knownClock === undefined) return null;
  if (!Array.isArray(chips) || chips.length < 1 || chips.length > 3) return null;
  const models: ChipModel[] = [];
  for (const chip of chips) {
    const model = CHIP_MODELS.find((m) => m === chip);
    if (model === undefined) return null;
    models.push(model);
  }
  return {
    id,
    output,
    name: typeof name === 'string' && name.trim() !== '' ? name : output,
    type: nonEmptyString(type) ? type : null,
    clock: knownClock,
    chips: models,
    on: on === true,
  };
}

function normalizeDevices(raw: unknown): readonly Device[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const devices: Device[] = [];
  for (const entry of raw) {
    const device = normalizeDevice(entry);
    if (device === null || seen.has(device.id)) continue;
    seen.add(device.id);
    devices.push(device);
  }
  return devices;
}

function normalizeWindow(raw: unknown): WindowState | null {
  if (!isRec(raw)) return null;
  const { x, y, width, height, maximized } = raw;
  const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);
  if (!finite(x) || !finite(y) || !finite(width) || !finite(height)) return null;
  if (width <= 0 || height <= 0) return null;
  return { x, y, width, height, maximized: maximized === true };
}

/** Reads whatever storage held into a valid snapshot. Tolerant: a bad record or field takes its default, and it never throws. */
export function normalizeSnapshot(raw: unknown): StoredSnapshot {
  const r = isRec(raw) ? raw : {};
  return {
    settings: normalizeSettings(r['settings']),
    devices: normalizeDevices(r['devices']),
    layout: normalizeLayout(r['layout']),
    window: normalizeWindow(r['window']),
  };
}

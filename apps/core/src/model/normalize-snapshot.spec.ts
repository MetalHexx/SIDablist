import { describe, expect, it } from 'vitest';
import { DEFAULT_LAYOUT, DEFAULT_SETTINGS, PANEL_LIMITS } from './defaults.js';
import { normalizeSnapshot } from './normalize-snapshot.js';

const device = {
  id: 'a',
  output: 'USB MIDI',
  name: 'My C64',
  type: 'x',
  clock: 'ntsc',
  chips: ['8580'],
  on: true,
};

describe('normalizeSnapshot', () => {
  it('gives defaults for garbage and never throws', () => {
    for (const raw of [
      undefined,
      null,
      42,
      'x',
      [],
      { settings: 5, devices: 'no', layout: [], window: 1 },
    ]) {
      const snapshot = normalizeSnapshot(raw);
      expect(snapshot.settings).toEqual(DEFAULT_SETTINGS);
      expect(snapshot.layout).toEqual(DEFAULT_LAYOUT);
      expect(snapshot.devices).toEqual([]);
      expect(snapshot.window).toBeNull();
    }
  });

  it('keeps what is valid and defaults the rest of a partial record', () => {
    const { settings, layout } = normalizeSnapshot({
      settings: { developerMode: true, theme: 7 },
      layout: { view: 'dj', browser: { dj: true }, strip: { shared: true } },
    });
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, developerMode: true });
    expect(layout.view).toBe('dj');
    expect(layout.browser).toEqual({ session: true, arrangement: false, dj: true });
    expect(layout.strip).toEqual({ shared: true, dj: false });
  });

  it('clamps sizes, snaps zoom and keeps any non-empty theme', () => {
    const { settings, layout } = normalizeSnapshot({
      settings: { zoom: 118, theme: 'solarized' },
      layout: { sizes: { browser: 5000, strip: -3, developer: 'wide' } },
    });
    expect(settings.zoom).toBe(125);
    expect(settings.theme).toBe('solarized');
    expect(layout.sizes).toEqual({
      browser: PANEL_LIMITS.browser.max,
      browse: DEFAULT_LAYOUT.sizes.browse,
      strip: PANEL_LIMITS.strip.min,
      developer: DEFAULT_LAYOUT.sizes.developer,
    });
    expect(normalizeSnapshot({ settings: { zoom: 1000 } }).settings.zoom).toBe(200);
    expect(normalizeSnapshot({ settings: { zoom: Number.NaN } }).settings.zoom).toBe(100);
  });

  it('filters devices to valid ones and keeps the first of a duplicate id', () => {
    const { devices } = normalizeSnapshot({
      devices: [
        device,
        { ...device, name: 'dupe' },
        { ...device, id: '' },
        { ...device, id: 'b', output: '' },
        { ...device, id: 'c', chips: [] },
        { ...device, id: 'd', chips: ['6581', '6581', '8580', '8580'] },
        { ...device, id: 'e', chips: ['9999'] },
        { ...device, id: 'f', clock: 'secam' },
        null,
        { ...device, id: 'g', name: '', type: '', on: 'yes', chips: ['6581', '8580'] },
      ],
    });
    expect(devices.map((d) => d.id)).toEqual(['a', 'g']);
    expect(devices[0]?.name).toBe('My C64');
    expect(devices[1]).toMatchObject({
      name: 'USB MIDI',
      type: null,
      on: false,
      chips: ['6581', '8580'],
    });
  });

  it('keeps a valid window and drops an invalid one', () => {
    const window = { x: 1, y: 2, width: 800, height: 600, maximized: true };
    expect(normalizeSnapshot({ window }).window).toEqual(window);
    expect(normalizeSnapshot({ window: { ...window, width: 0 } }).window).toBeNull();
  });
});

describe('normalizeSnapshot, playback', () => {
  it('loads settings stored before it with Sync holding the beat, and the rest as stored', () => {
    const stored = {
      developerMode: true,
      theme: 'amber',
      zoom: 125 as const,
      library: {
        ...DEFAULT_SETTINGS.library,
        columns: { ...DEFAULT_SETTINGS.library.columns, folder: true },
      },
    };
    expect(normalizeSnapshot({ settings: stored }).settings).toEqual({
      ...stored,
      playback: { sync: 'beat' },
    });
  });

  it('keeps tempo and reads anything else as beat', () => {
    const sync = (playback: unknown) =>
      normalizeSnapshot({ settings: { playback } }).settings.playback.sync;
    expect(sync({ sync: 'tempo' })).toBe('tempo');
    for (const other of [undefined, null, 'tempo', {}, { sync: 'bar' }]) {
      expect(sync(other)).toBe('beat');
    }
  });
});

describe('normalizeSnapshot, Library and Browse', () => {
  const old = {
    settings: { developerMode: true, theme: 'dark', zoom: 100 },
    layout: { view: 'session', browser: { session: true }, sizes: { browser: 248 } },
  };

  it('loads a snapshot from before the collection with every new field at its default', () => {
    const { settings, layout } = normalizeSnapshot(old);
    expect(settings.library).toEqual(DEFAULT_SETTINGS.library);
    expect(layout.browse).toBe(true);
    expect(layout.sizes.browse).toBe(DEFAULT_LAYOUT.sizes.browse);
  });

  it('defaults each missing flag on its own and forces title on', () => {
    const { library } = normalizeSnapshot({
      settings: {
        library: { groupings: { bpm: false, key: 'no' }, columns: { title: false, folder: true } },
      },
    }).settings;
    expect(library.groupings).toEqual({ ...DEFAULT_SETTINGS.library.groupings, bpm: false });
    expect(library.columns).toEqual({ ...DEFAULT_SETTINGS.library.columns, folder: true });
    expect(library.columns.title).toBe(true);
  });

  it('survives a garbage library', () => {
    for (const library of [null, 5, 'x', [], { groupings: 3, columns: [] }]) {
      expect(normalizeSnapshot({ settings: { library } }).settings.library).toEqual(
        DEFAULT_SETTINGS.library,
      );
    }
  });

  it('keeps the Browse flag and clamps its size', () => {
    const { layout } = normalizeSnapshot({ layout: { browse: false, sizes: { browse: 9000 } } });
    expect(layout.browse).toBe(false);
    expect(layout.sizes.browse).toBe(PANEL_LIMITS.browse.max);
    expect(normalizeSnapshot({ layout: { browse: 'yes' } }).layout.browse).toBe(true);
  });
});

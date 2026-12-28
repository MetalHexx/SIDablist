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
      layout: { view: 'dj', browser: { dj: true }, strip: { shared: false } },
    });
    expect(settings).toEqual({ ...DEFAULT_SETTINGS, developerMode: true });
    expect(layout.view).toBe('dj');
    expect(layout.browser).toEqual({ session: true, arrangement: false, dj: true });
    expect(layout.strip).toEqual({ shared: false, dj: false });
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

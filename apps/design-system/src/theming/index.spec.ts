import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SEMANTIC_COLOR_TOKENS,
  SHADOW_TOKENS,
  THEMES,
  applyTheme,
  onThemeChange,
  parseTheme,
  readThemeColors,
  themeById,
  themeCss,
  windowColors,
  type Theme,
} from './index.js';
import dark from '../themes/dark.json' with { type: 'json' };
import palette from '../tokens/palette.json' with { type: 'json' };

const HEX = /^#[0-9a-f]{6}$/i;
/** The overlay is see-through, so its hex carries an alpha of zero. */
const CLEAR = '#00000000';

describe('themes', () => {
  it('lists dark first, as the default', () => {
    expect(THEMES[0].id).toBe('dark');
    expect(THEMES.map((theme) => theme.id)).toEqual(['dark', 'light']);
  });

  it.each(THEMES.map((theme) => [theme.id, theme] as const))(
    '%s assigns every semantic color and shadow token',
    (_id, theme) => {
      expect(Object.keys(theme.colors).sort()).toEqual([...SEMANTIC_COLOR_TOKENS].sort());
      expect(Object.keys(theme.effects).sort()).toEqual([...SHADOW_TOKENS].sort());
    },
  );

  it.each(THEMES.map((theme) => [theme.id, theme] as const))(
    '%s gives hex window colors',
    (_id, theme) => {
      const colors = windowColors(theme);
      expect(colors.background).toMatch(HEX);
      expect(colors.overlay).toBe(CLEAR);
      expect(colors.symbol).toMatch(HEX);
    },
  );

  it('falls back to dark for an unknown id', () => {
    expect(themeById('light').id).toBe('light');
    expect(themeById('nope').id).toBe('dark');
  });
});

describe('parseTheme', () => {
  it('refuses a theme missing a semantic token', () => {
    const colors: Record<string, unknown> = { ...dark.colors };
    delete colors.background;
    expect(() => parseTheme({ ...dark, colors })).toThrow(/missing "background"/);
  });

  it('refuses a color that is not in the palette', () => {
    expect(() => parseTheme({ ...dark, colors: { ...dark.colors, card: 'zinc-123' } })).toThrow(
      /not in the palette/,
    );
  });

  it('refuses a window value that is not a palette name', () => {
    expect(() => parseTheme({ ...dark, window: { ...dark.window, symbol: '#a1a1aa' } })).toThrow(
      /window\.symbol/,
    );
    expect(() =>
      parseTheme({ ...dark, window: { ...dark.window, symbol: { mix: 'white', percent: 50 } } }),
    ).toThrow(/window\.symbol/);
  });
});

describe('windowColors', () => {
  it('refuses a window value that is not a palette name', () => {
    const bad: Theme = { ...THEMES[0], window: { ...THEMES[0].window, overlay: 'not-a-color' } };
    expect(() => windowColors(bad)).toThrow(/window\.overlay/);
  });
});

describe('themeCss', () => {
  it('starts inside the tokens layer and names every token', () => {
    const css = themeCss(THEMES[0]);
    expect(css.startsWith('@layer tokens {')).toBe(true);
    for (const token of [...SEMANTIC_COLOR_TOKENS, ...SHADOW_TOKENS]) {
      expect(css).toContain(`--${token}:`);
    }
    expect(css).toContain('color-scheme: dark');
  });

  it('resolves palette names and mixes through palette variables', () => {
    const css = themeCss(THEMES[0]);
    expect(css).toContain('--background: var(--p-zinc-950);');
    expect(css).toContain('--border: color-mix(in srgb, var(--p-white) 10%, transparent);');
    for (const name of Object.keys(palette)) expect(css).toContain(`--p-${name}:`);
  });
});

describe('readThemeColors', () => {
  it('resolves every semantic token to hex or rgba', () => {
    const colors = readThemeColors(THEMES[0]);
    expect(Object.keys(colors).sort()).toEqual([...SEMANTIC_COLOR_TOKENS].sort());
    for (const value of Object.values(colors))
      expect(value).toMatch(/^(#[0-9a-f]{6}|rgba\(.+\))$/i);
  });
});

describe('applyTheme', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('adopts one stylesheet, replaces it in place and notifies listeners', () => {
    const sheet = { replaceSync: vi.fn() };
    vi.stubGlobal('CSSStyleSheet', function () {
      return sheet;
    });
    const doc = { adoptedStyleSheets: [] as unknown[] } as unknown as Document;
    const listener = vi.fn();
    const off = onThemeChange(listener);

    applyTheme(THEMES[0], doc);
    applyTheme(THEMES[1], doc);
    off();
    applyTheme(THEMES[0], doc);

    expect(doc.adoptedStyleSheets).toHaveLength(1);
    expect(sheet.replaceSync).toHaveBeenLastCalledWith(themeCss(THEMES[0]));
    expect(listener.mock.calls.map(([theme]) => (theme as Theme).id)).toEqual(['dark', 'light']);
  });
});

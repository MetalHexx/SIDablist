import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  SEMANTIC_COLOR_TOKENS,
  SHADOW_TOKENS,
  THEMES,
  applyTheme,
  onThemeChange,
  parseTheme,
  readThemeColors,
  swatchColors,
  themeById,
  themeCss,
  windowColors,
  type Theme,
} from './index.js';
import dark from '../themes/dark.json' with { type: 'json' };
import palette from '../tokens/palette.json' with { type: 'json' };
import { SWATCH_COUNT, swatchLabel } from '../tokens/swatches.js';

const HEX = /^#[0-9a-f]{6}$/i;
/** The overlay is see-through, so its hex carries an alpha of zero. */
const CLEAR = '#00000000';

/** Each text token with a surface it is read on. */
const TEXT_PAIRS: readonly (readonly [text: string, surface: string])[] = [
  ...['card', 'popover', 'primary', 'secondary', 'accent', 'destructive'].map(
    (surface) => [`${surface}-foreground`, surface] as const,
  ),
  ...['background', 'accent', 'titlebar'].map((surface) => ['foreground', surface] as const),
  ...['background', 'card', 'popover', 'accent', 'titlebar'].map(
    (surface) => ['muted-foreground', surface] as const,
  ),
  ['view-muted-foreground', 'view'],
  ['foreground', 'muted'],
  ['primary-foreground', 'muted-foreground'],
  ['muted-foreground', 'secondary'],
];

/**
 * WCAG relative luminance of one theme color. Only an opaque hex has one: a missing or see-through
 * color throws, so a pair that cannot be measured fails instead of passing.
 */
function luminance(colors: Readonly<Record<string, string>>, token: string): number {
  const color = colors[token];
  if (!HEX.test(color)) throw new Error(`cannot measure "${token}": ${color}`);
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = Number.parseInt(color.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(colors: Readonly<Record<string, string>>, text: string, surface: string): number {
  const [dim, bright] = [luminance(colors, text), luminance(colors, surface)].sort((a, b) => a - b);
  return (bright + 0.05) / (dim + 0.05);
}

/** A see-through theme color laid on an opaque one, as a browser composites it. */
function over(veil: string, surface: string): string {
  const parts = /^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/.exec(veil);
  if (!parts || !HEX.test(surface)) throw new Error(`cannot lay "${veil}" on ${surface}`);
  const alpha = Number(parts[4]);
  const channels = [1, 2, 3].map((at) => {
    const under = Number.parseInt(surface.slice(2 * at - 1, 2 * at + 1), 16);
    return Math.round(Number(parts[at]) * alpha + under * (1 - alpha))
      .toString(16)
      .padStart(2, '0');
  });
  return `#${channels.join('')}`;
}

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

  it('refuses swatches that leave a place out or name a color outside the palette', () => {
    const missing: Record<string, unknown> = { ...dark.swatches };
    delete missing.teal;
    expect(() => parseTheme({ ...dark, swatches: missing })).toThrow(/missing "teal"/);

    const withRed = (red: readonly string[]) => ({
      ...dark,
      swatches: { ...dark.swatches, red },
    });
    const shades = dark.swatches.red;
    expect(() => parseTheme(withRed(shades.slice(1)))).toThrow(/swatches\.red needs 5 names/);
    expect(() => parseTheme(withRed(['swatch-red-9', ...shades.slice(1)]))).toThrow(
      /swatches\.red\[0\] must be a palette name/,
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

describe('swatches', () => {
  it('labels a place by its hue and its shade', () => {
    expect(swatchLabel(0)).toBe('Red 1');
    expect(swatchLabel(14)).toBe('Red 2');
    expect(swatchLabel(69)).toBe('Grey 5');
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

  it('gives each swatch place its four colors', () => {
    const css = themeCss(THEMES[0]);
    expect(css).toContain(
      "[data-swatch='14'] { --swatch: #dc8b8d; --swatch-foreground: #09090b; " +
        '--swatch-tint: #4c383a; --swatch-tint-strong: #6f4c4e; }',
    );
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

describe('theme contrast', () => {
  it('measures black on white as 21 and refuses what it cannot measure', () => {
    const colors = { black: '#000000', white: '#ffffff', veil: 'rgba(0, 0, 0, 0.4)' };
    expect(contrast(colors, 'black', 'white')).toBeCloseTo(21);
    expect(() => contrast(colors, 'veil', 'white')).toThrow(/cannot measure "veil"/);
    expect(() => contrast(colors, 'white', 'gone')).toThrow(/cannot measure "gone"/);
  });

  it.each(THEMES.map((theme) => [theme.id, theme] as const))(
    '%s keeps text at 4.5:1 or better on its surfaces',
    (_id, theme) => {
      const colors = readThemeColors(theme);
      const unreadable = TEXT_PAIRS.flatMap(([text, surface]) => {
        const ratio = contrast(colors, text, surface);
        return ratio >= 4.5 ? [] : [`${text} on ${surface}: ${ratio.toFixed(2)}`];
      });
      expect(unreadable).toEqual([]);
    },
  );
});

describe('swatch contrast', () => {
  it.each(THEMES.map((theme) => [theme.id, theme] as const))(
    '%s keeps text at 4.5:1 or better on every place',
    (_id, theme) => {
      const text = readThemeColors(theme).foreground;
      const places = swatchColors(theme);
      expect(places).toHaveLength(SWATCH_COUNT);
      const unreadable = places.flatMap(({ base, foreground, tint, tintStrong }, place) => {
        const colors = { base, foreground, tint, tintStrong, text };
        const pairs = [
          ['foreground', 'base'],
          ['text', 'tint'],
          ['text', 'tintStrong'],
        ] as const;
        return pairs.flatMap(([on, surface]) => {
          const ratio = contrast(colors, on, surface);
          return ratio >= 4.5 ? [] : [`${place}: ${on} on ${surface}: ${ratio.toFixed(2)}`];
        });
      });
      expect(unreadable).toEqual([]);
    },
  );
});

describe('swatch washes', () => {
  it.each(THEMES.map((theme) => [theme.id, theme] as const))(
    '%s keeps text at 4.5:1 or better under the shade of a hovered button',
    (_id, theme) => {
      const { shade, foreground: text } = readThemeColors(theme);
      const unreadable = swatchColors(theme).flatMap((swatch, place) => {
        const pairs = [
          ['base', swatch.foreground, swatch.base],
          ['tint', text, swatch.tint],
          ['tintStrong', text, swatch.tintStrong],
        ] as const;
        return pairs.flatMap(([name, on, surface]) => {
          const colors = { on, surface: over(shade, surface) };
          const ratio = contrast(colors, 'on', 'surface');
          return ratio >= 4.5 ? [] : [`${place}: ${name}: ${ratio.toFixed(2)}`];
        });
      });
      expect(unreadable).toEqual([]);
    },
  );

  it.each(THEMES.map((theme) => [theme.id, theme] as const))(
    '%s keeps a progress fill at 3:1 or better against its groove on every place',
    (_id, theme) => {
      const { groove } = readThemeColors(theme);
      const faint = swatchColors(theme).flatMap(({ base, foreground }, place) => {
        const colors = { fill: foreground, track: over(groove, base) };
        const ratio = contrast(colors, 'fill', 'track');
        return ratio >= 3 ? [] : [`${place}: ${ratio.toFixed(2)}`];
      });
      expect(faint).toEqual([]);
    },
  );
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

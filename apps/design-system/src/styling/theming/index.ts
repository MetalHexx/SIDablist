import paletteData from '../tokens/palette.json' with { type: 'json' };
import darkData from '../themes/dark.json' with { type: 'json' };
import lightData from '../themes/light.json' with { type: 'json' };
import { SWATCH_HUES, SWATCH_SHADES, type SwatchHue } from '../tokens/swatches.js';

/** A color is a palette name, or a palette color mixed with transparent at `percent` opacity. */
export type ColorValue = string | { readonly mix: string; readonly percent: number };

export interface ShadowLayer {
  readonly x: number;
  readonly y: number;
  readonly blur: number;
  readonly spread: number;
  readonly color: ColorValue;
}

export interface WindowColors {
  readonly background: string;
  readonly overlay: string;
  readonly symbol: string;
}

/** What an element wearing one swatch place gets, as hex. */
export interface SwatchColors {
  readonly base: string;
  /** The text color that reads on `base`. */
  readonly foreground: string;
  /** `base` thinned over the theme's `card`, to sit behind the theme's `foreground`. */
  readonly tint: string;
  readonly tintStrong: string;
}

export interface Theme {
  readonly id: string;
  readonly label: string;
  readonly scheme: 'dark' | 'light';
  readonly colors: Readonly<Record<string, ColorValue>>;
  readonly effects: Readonly<Record<string, readonly ShadowLayer[]>>;
  /** For each hue, the palette name of every shade, lightest first. */
  readonly swatches: Readonly<Record<SwatchHue, readonly string[]>>;
  /** Plain palette names: Electron needs hex, so no mixes here. */
  readonly window: WindowColors;
}

const PALETTE: Readonly<Record<string, string>> = paletteData;
/** Six digits, or eight where the last two are the alpha. */
const HEX = /^#(?:[0-9a-f]{6}|[0-9a-f]{8})$/i;

export const SEMANTIC_COLOR_TOKENS: readonly string[] = [
  'background',
  'foreground',
  'card',
  'card-foreground',
  'view',
  'view-muted-foreground',
  'popover',
  'popover-foreground',
  'primary',
  'primary-foreground',
  'secondary',
  'secondary-foreground',
  'muted',
  'muted-foreground',
  'accent',
  'accent-foreground',
  'destructive',
  'destructive-foreground',
  'border',
  'input',
  'ring',
  'overlay',
  'selection',
  'grid-line',
  'row-nested',
  'warning-tint',
  'dimmed-foreground',
  'titlebar',
  'field',
  'tab-active',
  'tab-active-border',
  'switch-off',
  'switch-thumb',
  'switch-thumb-on',
  'ok',
  'playing',
  'warning',
  'missing',
  'winctl-glyph',
  'winctl-hover',
  'winctl-close',
  'winctl-close-glyph',
  'scrollbar',
  'shade',
  'groove',
];

export const SHADOW_TOKENS: readonly string[] = [
  'shadow-xs',
  'shadow-sm',
  'shadow-md',
  'shadow-lg',
];

const WINDOW_KEYS = ['background', 'overlay', 'symbol'] as const;

/** The two palette colors a text on a swatch is chosen from. */
const SWATCH_TEXTS = ['zinc-950', 'white'] as const;
/** How much of the base each tint keeps over the theme's `card`. */
const TINT = 0.3;
const TINT_STRONG = 0.48;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(where: string, problem: string): never {
  throw new Error(`invalid theme: ${where} ${problem}`);
}

function checkKeys(where: string, record: Record<string, unknown>, expected: readonly string[]) {
  for (const key of expected) {
    if (!(key in record)) fail(where, `is missing "${key}"`);
  }
  for (const key of Object.keys(record)) {
    if (!expected.includes(key)) fail(where, `has unknown "${key}"`);
  }
}

function parseColor(where: string, value: unknown): ColorValue {
  if (typeof value === 'string') {
    if (!(value in PALETTE)) fail(where, `names "${value}", which is not in the palette`);
    return value;
  }
  if (isRecord(value) && typeof value.mix === 'string' && typeof value.percent === 'number') {
    if (!(value.mix in PALETTE)) fail(where, `mixes "${value.mix}", which is not in the palette`);
    if (!(value.percent >= 0 && value.percent <= 100)) fail(where, 'has a percent outside 0-100');
    return { mix: value.mix, percent: value.percent };
  }
  return fail(where, 'is neither a palette name nor { mix, percent }');
}

function parseShadowLayer(where: string, value: unknown): ShadowLayer {
  if (!isRecord(value)) return fail(where, 'is not a shadow layer');
  const { x, y, blur, spread } = value;
  if (![x, y, blur, spread].every((n) => typeof n === 'number' && Number.isFinite(n))) {
    fail(where, 'needs numeric x, y, blur and spread');
  }
  return {
    x: x as number,
    y: y as number,
    blur: blur as number,
    spread: spread as number,
    color: parseColor(`${where}.color`, value.color),
  };
}

function paletteHex(where: string, name: unknown): string {
  if (typeof name !== 'string' || !(name in PALETTE)) {
    return fail(where, 'must be a palette name');
  }
  const hex = PALETTE[name];
  if (!HEX.test(hex)) fail(where, `"${name}" has no hex value`);
  return hex;
}

function parseSwatches(
  where: string,
  swatches: Record<string, unknown>,
): Readonly<Record<SwatchHue, readonly string[]>> {
  checkKeys(where, swatches, SWATCH_HUES);
  const parsed = {} as Record<SwatchHue, readonly string[]>;
  for (const hue of SWATCH_HUES) {
    const names = swatches[hue];
    if (!Array.isArray(names) || names.length !== SWATCH_SHADES) {
      fail(`${where}.${hue}`, `needs ${SWATCH_SHADES} names`);
    }
    parsed[hue] = (names as unknown[]).map((name, i) => {
      paletteHex(`${where}.${hue}[${i}]`, name);
      return name as string;
    });
  }
  return parsed;
}

/**
 * The one validator for a theme's JSON shape: every consumer of a theme file (the app, the
 * Storybook preview, Electron main) reads it through here. Throws on any deviation.
 */
export function parseTheme(data: unknown): Theme {
  if (!isRecord(data)) return fail('theme', 'is not an object');
  const { id, label, scheme, colors, swatches, effects, window } = data;
  if (typeof id !== 'string' || id === '') fail('theme', 'needs an id');
  if (typeof label !== 'string' || label === '') fail(`theme "${id}"`, 'needs a label');
  if (scheme !== 'dark' && scheme !== 'light')
    fail(`theme "${id}"`, 'scheme must be dark or light');
  if (!isRecord(colors)) return fail(`theme "${id}"`, 'needs colors');
  if (!isRecord(swatches)) return fail(`theme "${id}"`, 'needs swatches');
  if (!isRecord(effects)) return fail(`theme "${id}"`, 'needs effects');
  if (!isRecord(window)) return fail(`theme "${id}"`, 'needs window colors');

  checkKeys(`theme "${id}" colors`, colors, SEMANTIC_COLOR_TOKENS);
  checkKeys(`theme "${id}" effects`, effects, SHADOW_TOKENS);
  checkKeys(`theme "${id}" window`, window, WINDOW_KEYS);

  const parsedColors: Record<string, ColorValue> = {};
  for (const token of SEMANTIC_COLOR_TOKENS) {
    parsedColors[token] = parseColor(`theme "${id}" colors.${token}`, colors[token]);
  }
  const parsedEffects: Record<string, readonly ShadowLayer[]> = {};
  for (const token of SHADOW_TOKENS) {
    const layers = effects[token];
    const where = `theme "${id}" effects.${token}`;
    if (!Array.isArray(layers) || layers.length === 0) fail(where, 'needs at least one layer');
    parsedEffects[token] = (layers as unknown[]).map((layer, i) =>
      parseShadowLayer(`${where}[${i}]`, layer),
    );
  }
  for (const key of WINDOW_KEYS) paletteHex(`theme "${id}" window.${key}`, window[key]);
  // The swatch tints are mixed over `card`, so it cannot be a mix itself.
  paletteHex(`theme "${id}" colors.card`, colors.card);

  return {
    id,
    label,
    scheme,
    colors: parsedColors,
    effects: parsedEffects,
    swatches: parseSwatches(`theme "${id}" swatches`, swatches),
    window: {
      background: window.background as string,
      overlay: window.overlay as string,
      symbol: window.symbol as string,
    },
  };
}

/** Dark first: it is the default. */
export const THEMES: readonly Theme[] = [parseTheme(darkData), parseTheme(lightData)];

/** The theme with this id; any unknown id gives the default (dark). */
export function themeById(id: string): Theme {
  return THEMES.find((theme) => theme.id === id) ?? THEMES[0];
}

function cssColor(color: ColorValue): string {
  if (typeof color === 'string') return `var(--p-${color})`;
  return `color-mix(in srgb, var(--p-${color.mix}) ${color.percent}%, transparent)`;
}

function cssShadow(layers: readonly ShadowLayer[]): string {
  return layers
    .map((l) => `${l.x}px ${l.y}px ${l.blur}px ${l.spread}px ${cssColor(l.color)}`)
    .join(', ');
}

type Triple = readonly [number, number, number];

/** The channels of a six-digit hex as linear-light sRGB. */
function linearRgb(hex: string): Triple {
  const [r, g, b] = [1, 3, 5].map((at) => {
    const channel = Number.parseInt(hex.slice(at, at + 2), 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return [r, g, b];
}

function hexFromLinear(rgb: Triple): string {
  const channels = rgb.map((linear) => {
    const value = linear <= 0.0031308 ? linear * 12.92 : 1.055 * linear ** (1 / 2.4) - 0.055;
    const byte = Math.round(Math.min(1, Math.max(0, value)) * 255);
    return byte.toString(16).padStart(2, '0');
  });
  return `#${channels.join('')}`;
}

function oklabFromLinear([r, g, b]: Triple): Triple {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function linearFromOklab([lightness, a, b]: Triple): Triple {
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

/** `share` of `top` with the rest of `under`, mixed in OKLab. */
function mixOklab(top: string, under: string, share: number): string {
  const below = oklabFromLinear(linearRgb(under));
  const [lightness, a, b] = oklabFromLinear(linearRgb(top)).map(
    (value, i) => value * share + below[i] * (1 - share),
  );
  return hexFromLinear(linearFromOklab([lightness, a, b]));
}

/** The WCAG contrast ratio of two six-digit hex colors. */
function contrastRatio(one: string, other: string): number {
  const [dim, bright] = [one, other]
    .map((hex) => {
      const [r, g, b] = linearRgb(hex);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    })
    .sort((a, b) => a - b);
  return (bright + 0.05) / (dim + 0.05);
}

/** Every place's colors as hex, in place order. */
export function swatchColors(theme: Theme): readonly SwatchColors[] {
  const card = paletteHex(`theme "${theme.id}" colors.card`, theme.colors.card);
  const [dark, light] = SWATCH_TEXTS.map((name) => PALETTE[name]);
  return Array.from({ length: SWATCH_SHADES }, (_, shade) =>
    SWATCH_HUES.map((hue) => {
      const base = paletteHex(`theme "${theme.id}" swatches.${hue}`, theme.swatches[hue][shade]);
      return {
        base,
        foreground: contrastRatio(dark, base) >= contrastRatio(light, base) ? dark : light,
        tint: mixOklab(base, card, TINT),
        tintStrong: mixOklab(base, card, TINT_STRONG),
      };
    }),
  ).flat();
}

/**
 * The theme as one stylesheet, inside `@layer tokens`: the palette, the theme's semantic tokens and,
 * for each swatch place, the colors an element with that `data-swatch` wears.
 */
export function themeCss(theme: Theme): string {
  const declarations = [
    ...Object.entries(PALETTE).map(([name, hex]) => `--p-${name}: ${hex};`),
    ...SEMANTIC_COLOR_TOKENS.map((token) => `--${token}: ${cssColor(theme.colors[token])};`),
    ...SHADOW_TOKENS.map((token) => `--${token}: ${cssShadow(theme.effects[token])};`),
    `color-scheme: ${theme.scheme};`,
  ];
  const swatchRules = swatchColors(theme).map(
    ({ base, foreground, tint, tintStrong }, place) =>
      `[data-swatch='${place}'] { --swatch: ${base}; --swatch-foreground: ${foreground}; ` +
      `--swatch-tint: ${tint}; --swatch-tint-strong: ${tintStrong}; }`,
  );
  return `@layer tokens {
  :root {
    ${declarations.join('\n    ')}
  }
  ${swatchRules.join('\n  ')}
  @media (prefers-contrast: more) {
    :root {
      --border: var(--input);
      --muted-foreground: var(--foreground);
      --view-muted-foreground: var(--foreground);
    }
  }
}
`;
}

const listeners = new Set<(theme: Theme) => void>();
const sheets = new WeakMap<Document, CSSStyleSheet>();

/**
 * Applies a theme to a document through one constructable stylesheet that is replaced in place.
 * No `<style>` element and no inline style, so it holds under a strict `style-src 'self'`.
 */
export function applyTheme(theme: Theme, doc: Document = document): void {
  let sheet = sheets.get(doc);
  if (sheet === undefined) {
    sheet = new CSSStyleSheet();
    sheets.set(doc, sheet);
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet];
  }
  sheet.replaceSync(themeCss(theme));
  for (const listener of listeners) listener(theme);
}

/** Listens for every applied theme; returns the unsubscribe function. */
export function onThemeChange(listener: (theme: Theme) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function rgba(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/**
 * Each semantic color resolved to a concrete value (hex, or rgba for a mix), for code that cannot
 * read custom properties, such as a canvas. Read once per theme change, not per frame.
 */
export function readThemeColors(theme: Theme): Readonly<Record<string, string>> {
  const resolved: Record<string, string> = {};
  for (const token of SEMANTIC_COLOR_TOKENS) {
    const color = theme.colors[token];
    resolved[token] =
      typeof color === 'string' ? PALETTE[color] : rgba(PALETTE[color.mix], color.percent / 100);
  }
  return resolved;
}

/** The theme's window colors as hex, which is all Electron accepts. */
export function windowColors(theme: Theme): WindowColors {
  return {
    background: paletteHex('window.background', theme.window.background),
    overlay: paletteHex('window.overlay', theme.window.overlay),
    symbol: paletteHex('window.symbol', theme.window.symbol),
  };
}

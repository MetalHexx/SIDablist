import paletteData from '@live-sid/design-system/tokens/palette.json' with { type: 'json' };
import sizes from '@live-sid/design-system/tokens/sizes.json' with { type: 'json' };
import dark from '@live-sid/design-system/themes/dark.json' with { type: 'json' };
import light from '@live-sid/design-system/themes/light.json' with { type: 'json' };

export interface WindowColors {
  readonly background: string;
  readonly overlay: string;
  readonly symbol: string;
}

interface ThemeWindow {
  readonly id: string;
  readonly window: Readonly<Record<keyof WindowColors, string>>;
}

const PALETTE: Readonly<Record<string, string>> = paletteData;

/** The design system's `./theming` entry is TypeScript source that needs the DOM, so main reads the JSON itself. Dark first: it is the default. */
const THEMES: readonly ThemeWindow[] = [dark, light];

/** The top bar's height at 100% zoom, from the design system's data. */
export const TOP_BAR_HEIGHT_PX: number = sizes.topBarHeightPx;

function hex(name: string): string {
  return PALETTE[name] ?? '#000000';
}

/** The window's colors for a theme id as hex; an unknown id gives the default (dark). */
export function windowColorsFor(themeId: string): WindowColors {
  const { window } = THEMES.find((theme) => theme.id === themeId) ?? THEMES[0];
  return {
    background: hex(window.background),
    overlay: hex(window.overlay),
    symbol: hex(window.symbol),
  };
}

/** The overlay's height at a zoom percent: the renderer's first `setChrome` then changes nothing. */
export function barHeightAt(zoomPercent: number): number {
  return Math.round((TOP_BAR_HEIGHT_PX * zoomPercent) / 100);
}

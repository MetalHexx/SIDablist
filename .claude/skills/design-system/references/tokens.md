# Tokens

Two tiers. A component uses tier two and never names tier one.

## Tier one: primitives (never used by a component)

- `src/styling/tokens/palette.json`: the raw palette, emitted as `--p-<name>` by the theme.
- `--p-size-*`, `--p-font-*`, `--p-radius-*` in `src/styling/css/tokens.css`.

## Tier two: semantic (what components use)

- **Color**, assigned by each theme (`src/styling/themes/*.json`): `background`, `foreground`, `card`,
  `popover`, `primary`, `secondary`, `muted`, `accent`, `destructive` (each with a `-foreground`
  twin where it carries text), plus `border`, `input`, `ring`, `overlay`, `selection`, `field`,
  `switch-*`, and the state colors `ok`, `playing`, `warning`, `missing`. Used as `var(--foreground)`.
- **Shadows:** `--shadow-xs`, `-sm`, `-md`, `-lg`.
- **Space:** `--space-0` to `--space-8`. **Type:** `--text-caption|small|body|control|title|heading|display`,
  `--weight-*`, `--font-ui`, `--font-mono`, `--tracking-caps`. **Shape:** `--radius-sm|md|lg|xl|pill`,
  `--size-line`, `--size-ring`, `--size-ring-offset`. **Motion:** `--motion-fast|base|pulse`, which
  reduced motion zeroes (the pulse is stilled in the component with `prefers-reduced-motion`).
- **Density sizes:** `--size-control`, `--size-control-sm`, `--size-icon`, `--size-badge`,
  `--size-lamp`, `--size-switch-w|h`, `--size-grip`, and the rest of the `desktop` set.

## Contrast

State colors (`ok`, `warning`, `missing`) can fail contrast as text in Light. Color the dot or the
border with them and keep the text on `--foreground` or `--muted-foreground`. A pair that axe rejects
fails its story; fix the pair in the theme or the component, never silence the check.

Stories run in Dark only. `src/styling/theming/index.spec.ts` holds every theme in `THEMES` to at
least 4.5:1 on these pairs, and a pair not listed there is not tested in Light:

- each `X-foreground` on `X`, for `card`, `popover`, `primary`, `secondary`, `accent` and
  `destructive`
- `foreground` on `background`, `accent` and `titlebar`
- `muted-foreground` on `background`, `card`, `popover`, `accent` and `titlebar`
- `view-muted-foreground` on `view`

## Adding a token

- A non-color token goes in `src/styling/css/tokens.css`, a primitive first when the scale lacks the
  value, then the semantic name.
- A color token goes in `SEMANTIC_COLOR_TOKENS` (`src/styling/theming/index.ts`) and in **every**
  theme JSON, or `parseTheme` throws at import.

## Adding a theme

Copy `src/styling/themes/dark.json` to a new file, change `id`, `label`, `scheme` and the assignments
(each a palette name or `{ mix, percent }`; `window` takes plain palette names, since Electron needs
hex), and add it to `THEMES` in `src/styling/theming/index.ts`. The toolbar in the workbench lists
`THEMES` entries by hand in `apps/storybook/.storybook/preview.ts`; add it there too. The contrast
test (see Contrast) runs over `THEMES`, so it covers the new theme by itself, and no story is added
for it. A color in a tested pair must be a plain palette name: the test cannot measure a mix and
fails on it. The same spec lists the theme ids in its "lists dark first" case; add the new one there.

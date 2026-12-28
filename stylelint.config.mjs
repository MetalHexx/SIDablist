import { fileURLToPath } from 'node:url';

const plugin = fileURLToPath(
  new URL('./apps/design-system/stylelint/live-sid-plugin.mjs', import.meta.url),
);

// Components take every value from a token. The token files and the reset are the only places a raw
// value or an !important is allowed, and each is exempted per rule below.
/** @type {import('stylelint').Config} */
export default {
  extends: ['stylelint-config-standard'],
  plugins: [plugin],
  reportDescriptionlessDisables: true,
  rules: {
    'color-no-hex': true,
    'color-named': 'never',
    'function-disallowed-list': [
      'rgb',
      'rgba',
      'hsl',
      'hsla',
      'hwb',
      'lab',
      'lch',
      'oklab',
      'oklch',
      'color',
      'color-mix',
      'light-dark',
    ],
    // An allow-list, so a unit nobody listed (vh, ch, cqi) is refused too. These three are
    // proportions and angles, not sizes or times.
    'unit-allowed-list': ['%', 'fr', 'deg'],
    'declaration-no-important': true,
    'selector-pseudo-class-disallowed-list': ['global'],
    'media-feature-name-allowed-list': [
      'prefers-reduced-motion',
      'prefers-contrast',
      'forced-colors',
    ],
    'live-sid/container-sizes': true,
    'live-sid/layered-components': true,
  },
  overrides: [
    { files: ['**/*.svelte'], customSyntax: 'postcss-html' },
    {
      files: ['apps/design-system/src/styling/css/tokens.css'],
      rules: { 'unit-allowed-list': null, 'function-disallowed-list': null },
    },
    {
      files: [
        'apps/design-system/src/styling/css/base.css',
        'apps/design-system/src/styling/css/utilities.css',
      ],
      rules: { 'unit-allowed-list': null },
    },
    {
      files: ['apps/design-system/src/styling/css/reset.css'],
      rules: { 'declaration-no-important': null },
    },
  ],
};

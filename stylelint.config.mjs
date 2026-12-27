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
    'function-disallowed-list': ['rgb', 'rgba', 'hsl', 'hsla', 'oklch', 'color-mix'],
    'unit-disallowed-list': ['px', 'rem', 'em', 'pt', 'ms', 's'],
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
      rules: { 'unit-disallowed-list': null, 'function-disallowed-list': null },
    },
    {
      files: [
        'apps/design-system/src/styling/css/base.css',
        'apps/design-system/src/styling/css/utilities.css',
      ],
      rules: { 'unit-disallowed-list': null },
    },
    {
      files: ['apps/design-system/src/styling/css/reset.css'],
      rules: { 'declaration-no-important': null },
    },
  ],
};

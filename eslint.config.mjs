// @ts-check
import tseslint from 'typescript-eslint';
import importX from 'eslint-plugin-import-x';
import svelte from 'eslint-plugin-svelte';

// Vendored trees keep upstream style; only stylistic preference rules are waived there.
// `tseslint.configs.stylistic` is itself an array of config objects (its own base config plus
// the eslint-recommended overrides it depends on) - reading only the last one misses stylistic
// rules those earlier objects turn on, such as `prefer-const`.
const stylisticRulesOff = Object.fromEntries(
  tseslint.configs.stylistic
    .flatMap((config) => Object.keys(config.rules ?? {}))
    .map((rule) => [rule, 'off']),
);

export default tseslint.config(
  {
    ignores: [
      '**/dist/**',
      '**/coverage/**',
      '**/storybook-static/**',
      'apps/desktop/bundle/**',
      'apps/desktop/release/**',
    ],
  },
  {
    files: ['**/*.ts'],
    extends: [tseslint.configs.recommended, tseslint.configs.stylistic],
    plugins: {
      'import-x': importX,
    },
    rules: {
      'import-x/extensions': [
        'error',
        'ignorePackages',
        { ts: 'never', js: 'always', svelte: 'always' },
      ],
    },
  },
  ...svelte.configs.recommended.map((config) => ({
    ...config,
    files: config.files ?? ['**/*.svelte', '**/*.svelte.ts'],
  })),
  {
    files: ['**/*.svelte', '**/*.svelte.ts'],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
    plugins: {
      'import-x': importX,
    },
    rules: {
      'import-x/extensions': [
        'error',
        'ignorePackages',
        { ts: 'never', js: 'always', svelte: 'always' },
      ],
      // A changing value goes in as a custom property: style:--panel-size={size}.
      'no-restricted-syntax': [
        'error',
        {
          selector: "SvelteAttribute[key.name='style']",
          message:
            'no style attribute: use a class, and pass a changing value as style:--name={value}',
        },
        {
          selector: 'SvelteStyleDirective:not([key.name.name=/^--/])',
          message: 'a style: directive may only set a custom property (style:--name={value})',
        },
      ],
    },
  },
  {
    files: [
      'libs/core/**/*.ts',
      'libs/clock/**/*.ts',
      'libs/analysis/**/*.ts',
      'libs/tunes/**/*.ts',
      'libs/node-midi/**/*.ts',
    ],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'core takes environment through an injected port' },
        { name: 'document', message: 'core takes environment through an injected port' },
        { name: 'navigator', message: 'core takes environment through an injected port' },
        {
          name: 'localStorage',
          message: 'core holds values; the application decides what persists',
        },
      ],
    },
  },
  {
    // Core, the musical clock, the ASID sink and the DJ main path read no time source, write to no
    // console and build no worker: the host supplies a `TimeSource`, an `EngineLog` and a worker
    // factory. `Worker` the type stays usable (the factory's signature), so only its construction is
    // banned. Flat config replaces a rule's options in a later matching block, so the four browser
    // names are repeated here.
    files: [
      'libs/core/src/**/*.ts',
      'libs/clock/src/**/*.ts',
      'libs/asid/src/**/*.ts',
      'libs/dj/src/**/*.ts',
    ],
    ignores: [
      '**/*.spec.ts',
      'libs/core/src/testing/**',
      'libs/clock/src/testing/**',
      'libs/asid/src/web-midi/**',
      'libs/dj/src/testing/**',
      'libs/dj/src/browser/**',
    ],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'core takes environment through an injected port' },
        { name: 'document', message: 'core takes environment through an injected port' },
        { name: 'navigator', message: 'core takes environment through an injected port' },
        {
          name: 'localStorage',
          message: 'core holds values; the application decides what persists',
        },
        { name: 'console', message: 'report through the injected EngineLog' },
        { name: 'performance', message: 'read time through the injected TimeSource' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Worker']",
          message: 'the host makes the worker and passes a factory',
        },
      ],
    },
  },
  {
    // The app sits beside the library, never inside it: a library does not know any app package.
    // Libraries restrict no other import, so this is the only `no-restricted-imports` they carry.
    files: ['libs/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [{ group: ['@live-sid/*'], message: 'the library never knows the app' }],
        },
      ],
    },
  },
  {
    // An app reaches a library only through the package's public exports.
    files: ['apps/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@sidablist/*/src', '@sidablist/*/src/**'],
              message: "reach a library through each package's public exports, not its source",
            },
            {
              group: ['@sidablist/*/dist', '@sidablist/*/dist/**'],
              message:
                "reach a library through each package's public exports, not its build output",
            },
            {
              group: ['**/libs/**'],
              message: "reach a library through each package's public exports, not by path",
            },
          ],
        },
      ],
    },
  },
  {
    // The preload is CommonJS TypeScript, which no pattern above picks up.
    files: ['apps/**/*.cts'],
    languageOptions: { parser: tseslint.parser },
  },
  {
    // No app package persists anything itself: storage is a process behind a message link. This
    // stays above the next block, which replaces its names with a longer list.
    files: ['apps/**'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'localStorage', message: 'storage is a process behind a message link' },
        { name: 'sessionStorage', message: 'storage is a process behind a message link' },
        { name: 'indexedDB', message: 'storage is a process behind a message link' },
      ],
    },
  },
  {
    // The framework-free app packages touch no browser global: the shell or the UI passes in what
    // they need. Repeat the names rather than rely on merging, as above.
    files: ['apps/core/**/*.ts', 'apps/playback/**/*.ts', 'apps/storage/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'app core takes environment through an injected port' },
        { name: 'document', message: 'app core takes environment through an injected port' },
        { name: 'navigator', message: 'app core takes environment through an injected port' },
        { name: 'localStorage', message: 'storage is a process behind a message link' },
        { name: 'sessionStorage', message: 'storage is a process behind a message link' },
        { name: 'indexedDB', message: 'storage is a process behind a message link' },
      ],
    },
  },
  {
    files: ['libs/core/src/vendor/**/*.ts'],
    rules: stylisticRulesOff,
  },
);

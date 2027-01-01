// @ts-check
import { builtinModules } from 'node:module';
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

// Node also answers to these without the `node:` prefix.
const bareBuiltins = builtinModules.filter((name) => !name.startsWith('node:'));
const builtinRoots = bareBuiltins.filter((name) => !name.includes('/'));
const PLATFORM_IMPORT = 'the library reads the platform through its host';

// What every app is held to when it imports a library.
const LIBRARY_EXPORTS_ONLY = [
  {
    group: ['@sidablist/*/src', '@sidablist/*/src/**'],
    message: "reach a library through each package's public exports, not its source",
  },
  {
    group: ['@sidablist/*/dist', '@sidablist/*/dist/**'],
    message: "reach a library through each package's public exports, not its build output",
  },
  {
    group: ['**/libs/**'],
    message: "reach a library through each package's public exports, not by path",
  },
];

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
    // Core, the musical clock, the ASID sink and the DJ main path read no time source, wake on no
    // timer, write to no console, build no worker and reach no platform: the host supplies a
    // `TimeSource`, an `EngineLog`, a wake-up and a worker factory. `Worker` the type stays usable
    // (the factory's signature), so only its construction is banned. Flat config replaces a rule's
    // options in a later matching block, so the browser names are repeated here, and the `node:`
    // ban below repeats the `@live-sid` pattern for the same reason.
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
      'libs/core/src/player/allocation-harness.ts',
      'libs/asid/src/sink/measure-allocation.ts',
      'libs/core/src/replay/replay.worker.ts',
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
        { name: 'Date', message: 'read time through the injected TimeSource' },
        { name: 'setTimeout', message: 'the host wakes the library: no timer here' },
        { name: 'setInterval', message: 'the host wakes the library: no timer here' },
        { name: 'setImmediate', message: 'the host wakes the library: no timer here' },
        {
          name: 'requestAnimationFrame',
          message: 'the host wakes the library: no animation frame here',
        },
        { name: 'process', message: 'the platform belongs to the host' },
        { name: 'globalThis', message: 'the platform belongs to the host' },
        { name: 'self', message: 'the platform belongs to the host' },
        { name: 'fetch', message: 'the platform belongs to the host' },
        { name: 'Buffer', message: 'the platform belongs to the host' },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='Worker']",
          message: 'the host makes the worker and passes a factory',
        },
        {
          // `\x2F` is the slash, which a selector's regex cannot hold bare.
          selector: `ImportExpression[source.value=/^(node:|(${builtinRoots.join('|')})($|\\x2F))/]`,
          message: PLATFORM_IMPORT,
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
    // Replaces the `@live-sid` options above for the same files, so that pattern is repeated beside
    // the ban on Node's modules: a library reads the platform through its host, not by importing it.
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
      'libs/core/src/player/allocation-harness.ts',
      'libs/asid/src/sink/measure-allocation.ts',
      'libs/core/src/replay/replay.worker.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: bareBuiltins.map((name) => ({ name, message: PLATFORM_IMPORT })),
          patterns: [
            { group: ['@live-sid/*'], message: 'the library never knows the app' },
            { group: ['node:*', 'node:*/**'], message: PLATFORM_IMPORT },
          ],
        },
      ],
    },
  },
  {
    // An app reaches a library only through the package's public exports.
    files: ['apps/**/*.ts', 'apps/**/*.svelte'],
    rules: {
      'no-restricted-imports': ['error', { patterns: LIBRARY_EXPORTS_ONLY }],
    },
  },
  {
    // Playback plays what it is sent and knows of no set. Replaces the options above for these
    // files, so the library patterns are repeated.
    files: ['apps/playback/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...LIBRARY_EXPORTS_ONLY,
            {
              group: ['@live-sid/core/set', '@live-sid/core/session'],
              message: 'playback never hears of a set',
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

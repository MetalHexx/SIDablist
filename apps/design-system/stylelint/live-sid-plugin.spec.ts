import { fileURLToPath } from 'node:url';
import stylelint from 'stylelint';
import { describe, expect, it } from 'vitest';

const configFile = fileURLToPath(new URL('../../../stylelint.config.mjs', import.meta.url));
const svelteFile = fileURLToPath(new URL('../src/Sample.svelte', import.meta.url));
const cssFile = fileURLToPath(new URL('../src/Sample.css', import.meta.url));

async function rulesFired(style: string, file = svelteFile): Promise<string[]> {
  const code = file.endsWith('.svelte') ? `<p>sample</p>\n<style>\n${style}\n</style>\n` : style;
  const { results } = await stylelint.lint({ code, codeFilename: file, configFile });
  return results.flatMap((result) => result.warnings.map((warning) => warning.rule));
}

const layered = (body: string) => `@layer components {\n${body}\n}`;

describe('a component on tokens', () => {
  it('passes', async () => {
    const style = layered(`  .card {
    padding: var(--space-3);
    color: var(--foreground);
    transition: color var(--motion-fast);
  }

  @container (min-width: 480px) {
    .card {
      padding: var(--space-5);
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .card {
      transition: none;
    }
  }`);
    expect(await rulesFired(style)).toEqual([]);
  });
});

describe('live-sid/container-sizes', () => {
  it.each(['480px', '720px', '1024px'])('accepts %s', async (size) => {
    const style = layered(`@container (min-width: ${size}) { .a { color: var(--ok); } }`);
    expect(await rulesFired(style)).toEqual([]);
  });

  it('accepts a named container and a range of named sizes', async () => {
    const style = layered(
      '@container panel2 (480px <= width < 1024px) { .a { color: var(--ok); } }',
    );
    expect(await rulesFired(style)).toEqual([]);
  });

  it.each(['500px', '30em', '480'])('refuses %s', async (size) => {
    const style = layered(`@container (min-width: ${size}) { .a { color: var(--ok); } }`);
    expect(await rulesFired(style)).toContain('live-sid/container-sizes');
  });
});

describe('live-sid/layered-components', () => {
  it('refuses a rule outside @layer components in a .svelte file', async () => {
    expect(await rulesFired('.a { color: var(--ok); }')).toContain('live-sid/layered-components');
    expect(await rulesFired('@layer base { .a { color: var(--ok); } }')).toContain(
      'live-sid/layered-components',
    );
  });

  it('accepts keyframe steps and nested at-rules inside the layer', async () => {
    const style = layered(
      '@keyframes pulse { from { opacity: 0; } to { opacity: 1; } }\n\n@media (forced-colors: active) { .a { color: var(--ok); } }',
    );
    expect(await rulesFired(style)).toEqual([]);
  });

  it('leaves plain .css files alone', async () => {
    expect(await rulesFired('.a { color: var(--ok); }', cssFile)).toEqual([]);
  });
});

describe('raw values in a component', () => {
  it.each([
    ['color-no-hex', 'color: #fff;'],
    ['color-named', 'color: red;'],
    ['function-disallowed-list', 'color: rgb(0 0 0);'],
    ['function-disallowed-list', 'color: color-mix(in srgb, var(--ok) 50%, transparent);'],
    ['unit-disallowed-list', 'padding: 4px;'],
    ['unit-disallowed-list', 'transition: color 150ms;'],
    ['declaration-no-important', 'color: var(--ok) !important;'],
  ])('refuses with %s: %s', async (rule, declaration) => {
    expect(await rulesFired(layered(`.a { ${declaration} }`))).toContain(rule);
  });

  it('refuses :global and a window media query', async () => {
    expect(await rulesFired(layered(':global(body) { color: var(--ok); }'))).toContain(
      'selector-pseudo-class-disallowed-list',
    );
    expect(
      await rulesFired(layered('@media (min-width: 600px) { .a { color: var(--ok); } }')),
    ).toContain('media-feature-name-allowed-list');
  });

  it('refuses a disable that gives no reason', async () => {
    const style = layered('.a {\n/* stylelint-disable-next-line color-no-hex */\ncolor: #fff;\n}');
    expect(await rulesFired(style)).toContain('--report-descriptionless-disables');
  });
});

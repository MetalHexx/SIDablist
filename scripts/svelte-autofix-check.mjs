// Runs Svelte's own autofixer over every .svelte file under apps/ and fails when any reports an
// issue or a suggestion. The CLI always exits 0 and prints a JS-formatted object rather than JSON,
// so a file passes only when it prints exactly the clean result.
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const cli = fileURLToPath(new URL('../node_modules/@sveltejs/mcp/dist/index.mjs', import.meta.url));

const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '--', 'apps/*.svelte'],
  { cwd: root, encoding: 'utf8' },
)
  .split('\n')
  .filter(Boolean);

const CLEAN = [
  /^\s*issues: \[\],?$/m,
  /^\s*suggestions: \[\],?$/m,
  /^\s*require_another_tool_call_after_fixing: false,?$/m,
];

let failed = 0;
for (const file of files) {
  const output = execFileSync(process.execPath, [cli, 'svelte-autofixer', file], {
    cwd: root,
    encoding: 'utf8',
  });
  if (!CLEAN.every((pattern) => pattern.test(output))) {
    failed += 1;
    console.error(
      `svelte-autofixer: ${file}\n${output.replace('Detected file path, reading file...\n', '')}`,
    );
  }
}

if (failed > 0) {
  console.error(`svelte-autofixer reported on ${failed} of ${files.length} .svelte files`);
  process.exit(1);
}
console.log(`svelte-autofixer: ${files.length} .svelte files clean`);

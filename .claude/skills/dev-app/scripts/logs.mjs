// Recent lines of the dev log. Usage:
//   node logs.mjs [--source main|ui|playback|storage|vite|tsc:<name>] [--grep <regex>] [--lines 50]
import { existsSync, readFileSync } from 'node:fs';
import { filterLog } from '../../../../apps/desktop/tooling/log-filter.mjs';
import { logFile } from './state.mjs';

function option(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index > -1 ? process.argv[index + 1] : undefined;
}

if (!existsSync(logFile)) {
  console.error('there is no dev log: start the app with start.mjs');
  process.exit(1);
}
const lines = option('lines');
const selected = filterLog(readFileSync(logFile, 'utf8'), {
  source: option('source'),
  grep: option('grep'),
  ...(lines === undefined ? {} : { lines: Number(lines) }),
});
console.log(selected.join('\n'));

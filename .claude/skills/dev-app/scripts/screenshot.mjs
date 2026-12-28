// Screenshots the running app's window and prints the file's path.
// Usage: node screenshot.mjs [--out <file>]
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import { findAppPage } from '../../../../apps/desktop/tooling/app-page.mjs';
import { DEBUG_PORT, stateDir } from './state.mjs';

const outIndex = process.argv.indexOf('--out');
const out =
  outIndex > -1 && process.argv[outIndex + 1] !== undefined
    ? resolve(process.argv[outIndex + 1])
    : join(stateDir, 'screenshots', `${new Date().toISOString().replace(/[:.]/g, '-')}.png`);

let browser;
try {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${DEBUG_PORT}`);
} catch {
  console.error(`nothing answers on port ${DEBUG_PORT}: start the app with start.mjs`);
  process.exit(1);
}
try {
  const page = findAppPage(browser.contexts().flatMap((context) => context.pages()));
  if (page === undefined) {
    console.error('the app has no window yet');
    process.exit(1);
  }
  mkdirSync(dirname(out), { recursive: true });
  await page.screenshot({ path: out });
  console.log(out);
} finally {
  // A CDP connection only detaches: the operator's window stays open.
  await browser.close();
}

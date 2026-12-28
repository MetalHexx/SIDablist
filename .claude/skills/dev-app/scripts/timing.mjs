// Prints playback's latest timing from the running app as one line of JSON.
// Usage: node timing.mjs
// Needs Developer mode's hook (`__liveSidDev`), which exists only in development.
import { chromium } from 'playwright';
import { findAppPage } from '../../../../apps/desktop/tooling/app-page.mjs';
import { DEBUG_PORT } from './state.mjs';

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
  const hooked = await page.evaluate(() => globalThis.__liveSidDev !== undefined);
  if (!hooked) {
    console.error('the page has no __liveSidDev: the app is in production mode, or not loaded yet');
    process.exit(1);
  }
  const timing = await page.evaluate(() => globalThis.__liveSidDev.timing());
  console.log(JSON.stringify(timing));
} finally {
  // A CDP connection only detaches: the operator's window stays open.
  await browser.close();
}

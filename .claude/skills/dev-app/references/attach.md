# Driving the page

The app's renderer answers the Chrome DevTools Protocol on `127.0.0.1:9222` while `pnpm dev` runs.
Check with `status.mjs`.

## Playwright over CDP

```js
import { chromium } from 'playwright';
import { findAppPage } from './apps/desktop/tooling/app-page.mjs';

const browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
const page = findAppPage(browser.contexts().flatMap((context) => context.pages()));
// page.getByRole(...), page.screenshot(...), page.evaluate(...)
await browser.close(); // detaches only: the operator's window stays open
```

`findAppPage` skips DevTools windows, which are targets too. Run such a script from the repo root so
`playwright` resolves. `window.liveSid` is the shell bridge, if you need to read it.

## Chrome DevTools MCP

Point it at the running browser rather than letting it launch one: `--browserUrl
http://127.0.0.1:9222`. Pick the page whose URL is the dev server (`http://localhost:5173/`), not a
`devtools://` one.

## Care

You share the window with the operator. Do not resize, close or navigate it away, and do not change
settings you were not asked to change: they are saved.

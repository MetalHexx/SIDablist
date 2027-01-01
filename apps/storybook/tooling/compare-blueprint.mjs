// Sets Session View's four stories beside the blueprint they were designed from:
//   node apps/storybook/tooling/compare-blueprint.mjs --mockup <blueprint.html>
//     [--out .dev-app/screenshots/session] [--only fresh|mix|long|no-device]
// It starts a Storybook of its own on a free port and stops it when done. For each state it opens
// the blueprint at `#<state>` and the story of the same name, both with reduced motion, writes each
// whole and their crops together, and prints where the parts of `PARTS` are in both. It exits 1
// while a part differs by more than `TOLERANCE_PX` in a way `ACCEPTED` does not explain, 2 when it
// could not compare. Sizes are all it judges: look at the crops for the rest.
//
// It finds the story by id, and its parts by role, accessible name, `data-control` and the cell
// grid's `data-grid-*` markup.
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createServer } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const STORYBOOK_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_DIR = resolve(STORYBOOK_DIR, '../..');
const STORY_TITLE = 'Session/Session view';
const STATES = { fresh: 'Fresh', mix: 'Mix', long: 'Long', 'no-device': 'No device' };
const APP = { width: 1920, height: 1080 };
/** The blueprint's own strip above its app. */
const STRIP_PX = 22;
const TOLERANCE_PX = 1;
const START_MS = 180_000;
const RENDER_MS = 120_000;
const DIMENSIONS = ['x', 'y', 'width', 'height'];

/**
 * The differences that are meant. Each covers the parts and dimensions it names, by no more than the
 * pixels given: anything further off still fails.
 */
const FOOT = '22 px controls in the foot for 24, so the foot is a little lower';
const FONTS = "the kit's fonts";
const ACCEPTED = [
  { parts: ['deck 1 foot', 'deck 2 foot'], off: { y: 8, height: 8 }, reason: FOOT },
  { parts: ['folded strip'], off: { height: 8 }, reason: FOOT },
  { parts: ['foot names', 'foot time', 'foot lap'], off: { y: 8 }, reason: FOOT },
  {
    parts: ['foot back', 'foot play', 'foot stop'],
    off: { x: 4, y: 8, width: 2, height: 2 },
    reason: FOOT,
  },
  { parts: ['foot ring'], off: { x: 6, y: 8 }, reason: FOOT },
  {
    parts: ['foot mute', 'foot Sync', 'foot Master'],
    off: { x: 2, y: 6, width: 2, height: 2 },
    reason: FOOT,
  },
  { parts: ['foot tempo'], off: { y: 4 }, reason: FOOT },
  { parts: ['foot half', 'foot double'], off: { y: 4, height: 2 }, reason: FOOT },
  { parts: ['foot device'], off: { y: 2, height: 2 }, reason: FOOT },
  { parts: ['stop all'], off: { y: 8, height: 2 }, reason: FOOT },
  { parts: ['foot tempo'], off: { width: 7 }, reason: FONTS },
  { parts: ['folded strip name', 'playing clip name'], off: { width: 2 }, reason: FONTS },
  {
    parts: ['Master'],
    off: { width: 2 },
    reason: `${FONTS}, and one width pressed or not, so nothing beside it moves`,
  },
  {
    parts: ['Library', 'Library header'],
    off: { width: 24 },
    reason: "the app's own panels: no Developer panel outside Developer mode",
  },
];

/** The parts measured, in the order they are printed. The two finders below name each of them. */
const PARTS = [
  'top bar',
  'app mark',
  'tempo field',
  'Master',
  'Auto',
  'launch wait',
  'Play',
  'Stop',
  'deck 1 header',
  'deck 1 add track',
  'deck 2 header',
  'track 1 header',
  'track 1 fold',
  'track 2 header',
  'deck 2 first header',
  'last track header',
  'track 1 first slot',
  'track 1 second slot',
  'track 2 first slot',
  'deck 2 first slot',
  'playing clip',
  'playing clip play',
  'playing clip name',
  'playing clip back',
  'playing clip bar',
  'playing clip mark',
  'waiting clip',
  'folded strip',
  'folded strip name',
  'deck 1 foot',
  'deck 2 foot',
  'foot names',
  'foot back',
  'foot play',
  'foot stop',
  'foot ring',
  'foot time',
  'foot lap',
  'foot mute',
  'foot Sync',
  'foot Master',
  'foot tempo',
  'foot half',
  'foot double',
  'foot device',
  'row column',
  'row launch',
  'stop all',
  'add deck',
  'Library',
  'Library header',
];

/** Runs in the blueprint's page: the element of each part, and of the grid's head and foot. */
function blueprintParts(firstRow) {
  const all = (selector, within = document) => [...within.querySelectorAll(selector)];
  const one = (selector, within = document) => within?.querySelector(selector) ?? null;
  const tracks = all('#grid .track');
  const decks = all('#grid .deck');
  const slot = (track, row) => one(`.slot[data-r="${row}"]`, track);
  const head = one('.head', tracks[0]).getBoundingClientRect();
  const feet = one('#grid .foot').getBoundingClientRect();
  const playing =
    all('#grid .clip.playing').find((clip) => {
      const { top, bottom } = clip.getBoundingClientRect();
      return top >= head.bottom && bottom <= feet.top;
    }) ?? null;
  const foot = one('#grid .foot');
  const strip = one('#grid .strip');
  return {
    'top bar': one('#top'),
    'app mark': one('#top > span svg'),
    'tempo field': one('#top .field'),
    Master: one('#mm'),
    Auto: one('#auto'),
    'launch wait': one('#wait'),
    Play: one('#play'),
    Stop: one('#stop'),
    'deck 1 header': one('.dh', decks[0]),
    'deck 1 add track': one('.dh button', decks[0]),
    'deck 2 header': one('.dh', decks[1]),
    'track 1 header': one('.head', tracks[0]),
    'track 1 fold': one('.head .fd', tracks[0]),
    'track 2 header': one('.head', tracks[1]),
    'deck 2 first header': one('.head', decks[1]),
    'last track header': one('.head', tracks.at(-1)),
    'track 1 first slot': slot(tracks[0], firstRow),
    'track 1 second slot': slot(tracks[0], firstRow + 1),
    'track 2 first slot': slot(tracks[1], firstRow),
    'deck 2 first slot': slot(one('.track', decks[1]), firstRow),
    'playing clip': playing,
    'playing clip play': one('.go', playing),
    'playing clip name': one('.nm', playing),
    'playing clip back': one('.back', playing),
    'playing clip bar': one('.prog', playing),
    'playing clip mark': one('.prog u', playing),
    'waiting clip': one('#grid .clip.waiting'),
    'folded strip': strip,
    'folded strip name': one('b', strip),
    'deck 1 foot': foot,
    'deck 2 foot': all('#grid .foot')[1] ?? null,
    'foot names': one('.now', foot),
    'foot back': one('[data-do="fback"]', foot),
    'foot play': one('[data-do="fplay"]', foot),
    'foot stop': one('[data-do="fstop"]', foot),
    'foot ring': one('.clock', foot),
    'foot time': one('.time', foot),
    'foot lap': one('.lap', foot),
    'foot mute': one('[data-do="mute"]', foot),
    'foot Sync': one('[data-do="sync"]', foot),
    'foot Master': one('[data-do="master"]', foot),
    'foot tempo': one('.tb', foot),
    'foot half': one('[data-do="half"]', foot),
    'foot double': one('[data-do="dbl"]', foot),
    'foot device': one('.dev select', foot),
    'row column': one('#grid .rows'),
    'row launch': one(`.rl[data-row="${firstRow}"]`),
    'stop all': one('.rf .b'),
    'add deck': one('.add button'),
    Library: one('#lib'),
    'Library header': one('#lib > .ph'),
  };
}

/** Runs in the story's page: the same parts, found by what the app names them. */
function storyParts(firstRow) {
  const all = (selector, within = document) => [...within.querySelectorAll(selector)];
  const one = (selector, within = document) => within?.querySelector(selector) ?? null;
  const grid = one('[role="grid"][aria-label="Session"]');
  const columns = all('[data-grid-place="column"]', grid);
  const groups = all('[data-grid-place="group"]', grid);
  const feet = all('[data-grid-place="foot"]', grid);
  const header = (column) =>
    column && !column.hasAttribute('data-folded') ? column.firstElementChild : null;
  const row = (index) => one(`[data-grid-row="${index}"]`, grid);
  const slot = (column, index) =>
    column
      ? (one(`[data-grid-column="${column.dataset.gridColumn}"]`, row(index))?.firstElementChild ??
        null)
      : null;

  // The grid reuses its row elements, so document order is not the order on screen.
  const clipsWith = (label) =>
    all(`[data-grid-place="cell"] button[aria-label="${label}"]`, grid)
      .map((button) => {
        const cell = button.closest('[data-grid-place="cell"]');
        return {
          clip: button.closest('[data-swatch]'),
          across: Number(cell.getAttribute('aria-colindex')),
          down: Number(button.closest('[data-grid-row]').dataset.gridRow),
        };
      })
      .sort((a, b) => a.across - b.across || a.down - b.down)
      .map(({ clip }) => clip);

  // The second deck's first track: tracks are numbered across the grid, as their headers are.
  const across = Number(groups[1]?.getAttribute('aria-colindex') ?? 0);
  const second = columns.find((column) => Number(column.getAttribute('aria-colindex')) === across);

  const headBottom = columns[0].getBoundingClientRect().bottom;
  const feetTop = feet[0].getBoundingClientRect().top;
  const playing =
    clipsWith('Pause').find((clip) => {
      const { top, bottom } = clip.getBoundingClientRect();
      return top >= headBottom && bottom <= feetTop;
    }) ?? null;
  const strip = one('[data-grid-place="column"][data-folded] [data-swatch]', grid);
  const foot = feet[0] ?? null;
  const control = (name) => one(`[data-control$="/${name}"]`, foot);
  const top = (name) => one(`[data-control="${name}"]`);
  const library = one('section[aria-label="Library"]');
  const readout = (name) => one(`output[aria-label="${name}"]`, foot);
  const mark = one('[role="toolbar"]')?.closest('[data-window-controls]');

  return {
    'top bar': mark ?? null,
    'app mark': one('svg', mark),
    'tempo field': top('mixer/bpm'),
    Master: top('mixer/master'),
    Auto: top('mixer/auto'),
    'launch wait': top('app/launch-wait'),
    Play: top('app/play'),
    Stop: top('app/stop'),
    'deck 1 header': groups[0]?.firstElementChild ?? null,
    'deck 1 add track': one('button[aria-label="Add track"]', groups[0]),
    'deck 2 header': groups[1]?.firstElementChild ?? null,
    'track 1 header': header(columns[0]),
    'track 1 fold': one('button[aria-label="Fold"]', columns[0]),
    'track 2 header': header(columns[1]),
    'deck 2 first header': header(second),
    'last track header': header(columns.at(-1)),
    'track 1 first slot': slot(columns[0], firstRow),
    'track 1 second slot': slot(columns[0], firstRow + 1),
    'track 2 first slot': slot(columns[1], firstRow),
    'deck 2 first slot': slot(second, firstRow),
    'playing clip': playing,
    'playing clip play': one('button[aria-label="Pause"]', playing),
    'playing clip name': one('[data-tip-cut]', playing),
    'playing clip back': one('button[aria-label="Back to start"]', playing),
    'playing clip bar': one('progress', playing)?.parentElement ?? null,
    'playing clip mark': one('progress ~ span + span', playing),
    'waiting clip': clipsWith('Cancel launch')[0] ?? null,
    'folded strip': strip,
    'folded strip name': strip?.lastElementChild ?? null,
    'deck 1 foot': foot?.firstElementChild ?? null,
    'deck 2 foot': feet[1]?.firstElementChild ?? null,
    'foot names': foot?.firstElementChild?.firstElementChild?.firstElementChild ?? null,
    'foot back': control('restart'),
    'foot play': control('play'),
    'foot stop': control('stop'),
    'foot ring': one('[role="progressbar"][aria-label="Progress"]', foot),
    'foot time': readout('Time'),
    'foot lap': readout('Lap'),
    'foot mute': control('mute'),
    'foot Sync': control('sync'),
    'foot Master': control('master'),
    'foot tempo': readout('Tempo'),
    'foot half': control('half'),
    'foot double': control('double'),
    'foot device': control('device'),
    'row column': one('[data-grid-place="row"]', row(firstRow)),
    'row launch': one(`[data-control="row/${firstRow}/launch"]`, grid),
    'stop all': one('button[aria-label="Stop all"]', grid),
    'add deck': one('button[aria-label="Add deck"]', grid),
    Library: library,
    'Library header': one('h2', library)?.parentElement ?? null,
  };
}

/**
 * Parts whose box is the room a layout leaves, or the text in it: what is compared is where their
 * text is drawn. One with no text is not there.
 */
const TEXT_PARTS = ['foot time', 'foot lap', 'foot tempo', 'playing clip name'];
/** Of the row column only its place across counts: the app has no one element as tall. */
const ACROSS_ONLY = ['row column'];

/** Runs in the page: where each part is. */
function boxes({ finder, firstRow, textParts }) {
  const found = window[finder](firstRow);
  const out = {};
  for (const [name, element] of Object.entries(found)) {
    if (!element) {
      out[name] = null;
      continue;
    }
    let box = element.getBoundingClientRect();
    if (textParts.includes(name)) {
      if (element.textContent.trim() === '') {
        out[name] = null;
        continue;
      }
      const range = document.createRange();
      range.selectNodeContents(element);
      const drawn = range.getBoundingClientRect();
      // A name cut short is drawn no wider than its box.
      box = {
        x: drawn.x,
        y: drawn.y,
        width: Math.min(drawn.width, box.width),
        height: drawn.height,
      };
    }
    out[name] =
      box.width === 0 && box.height === 0
        ? null
        : { x: box.x, y: box.y, width: box.width, height: box.height };
  }
  return out;
}

/** Runs in the page: the whole rows between the grid's head and foot in its first track. */
function wholeRows({ finder, firstRow }) {
  const found = window[finder](firstRow);
  const head = found['track 1 header'].getBoundingClientRect();
  const foot = found['deck 1 foot'].getBoundingClientRect();
  const slots =
    finder === 'blueprintParts'
      ? [...document.querySelector('#grid .track').querySelectorAll('.slot')]
      : [
          ...document.querySelectorAll(
            `[data-grid-place="cell"][data-grid-column="${
              document.querySelector('[data-grid-place="column"]').dataset.gridColumn
            }"]`,
          ),
        ];
  return slots.filter((slot) => {
    const { top, bottom } = slot.getBoundingClientRect();
    return top >= head.bottom - 1 && bottom <= foot.top + 1;
  }).length;
}

/** How many tracks of their starting width fit beside the row column, decks and add button in. */
function tracksThatFit(finder) {
  const grid = document.querySelector(
    finder === 'blueprintParts' ? '#scroll' : '[role="grid"][aria-label="Session"]',
  );
  // The row column is 54 wide, the add button's column 28, and three decks are parted by 6 each.
  return Math.floor((grid.clientWidth - 54 - 28 - 18) / 220);
}

function option(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : process.argv[at + 1];
}

const mockup = option('mockup');
const only = option('only');
const out = resolve(
  option('out') === undefined ? join(REPO_DIR, '.dev-app/screenshots/session') : option('out'),
);
const log = (message) => console.error(`[compare] ${message}`);

function freePort() {
  return new Promise((done, failed) => {
    const server = createServer();
    server.on('error', failed);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => done(port));
    });
  });
}

/** A Storybook of this run's own, in one process that `stop` ends by its handle. */
async function startStorybook() {
  const require = createRequire(join(STORYBOOK_DIR, 'package.json'));
  const manifest = require.resolve('storybook/package.json');
  const { bin } = JSON.parse(readFileSync(manifest, 'utf8'));
  const script = join(dirname(manifest), typeof bin === 'string' ? bin : bin.storybook);
  const port = await freePort();
  const args = ['dev', '--ci', '--port', String(port), '--exact-port', '--host', '127.0.0.1'];
  const child = spawn(process.execPath, [script, ...args, '--disable-telemetry'], {
    cwd: STORYBOOK_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let said = '';
  const hear = (chunk) => (said = (said + chunk).slice(-4000));
  child.stdout.on('data', hear);
  child.stderr.on('data', hear);

  const url = `http://127.0.0.1:${port}`;
  const stop = () => child.kill();
  const until = Date.now() + START_MS;
  while (Date.now() < until && child.exitCode === null) {
    try {
      const response = await fetch(`${url}/index.json`);
      if (response.ok) return { url, index: await response.json(), stop };
    } catch {
      // Not listening yet.
    }
    await new Promise((wake) => setTimeout(wake, 500));
  }
  stop();
  throw new Error(`Storybook did not start:\n${said}`);
}

/** Opens a story and waits until its play function is through. */
async function openStory(page, url) {
  await page.goto(url);
  await page.waitForFunction(
    () => {
      const phase = window.__STORYBOOK_PREVIEW__?.currentRender?.phase;
      return ['completed', 'afterEach', 'finished', 'errored', 'aborted'].includes(phase);
    },
    undefined,
    { timeout: RENDER_MS },
  );
  await page.evaluate(() => document.fonts.ready);
}

/** Two whole pictures cut to the same place and set together, the blueprint first. */
async function writeTogether(page, pictures, crop, file) {
  const stacked = crop.width > 2 * crop.height;
  const size = `width:${crop.width}px;height:${crop.height}px`;
  const cuts = pictures.map(
    (picture) =>
      `<div style="${size};background:url(data:image/png;base64,${picture.toString('base64')}) ` +
      `${-crop.x}px ${-crop.y}px"></div>`,
  );
  await page.setContent(
    `<body style="margin:0"><div id="pair" style="display:inline-flex;gap:8px;background:#f0f;` +
      `flex-direction:${stacked ? 'column' : 'row'}">${cuts.join('')}</div></body>`,
  );
  await page.locator('#pair').screenshot({ path: file });
}

/** The crops of a state, placed by where the blueprint has its foot and its Library. */
function crops(parts) {
  const foot = parts['deck 1 foot'];
  const library = Math.round(parts.Library.y);
  const grid = { y: 36, height: library - 36 };
  return {
    top: { x: 0, y: 0, width: APP.width, height: 37 },
    'grid-left': { x: 0, width: APP.width / 2, ...grid },
    'grid-right': { x: APP.width / 2, width: APP.width / 2, ...grid },
    feet: { x: 0, y: Math.floor(foot.y) - 4, width: APP.width, height: Math.ceil(foot.height) + 8 },
    library: { x: 0, y: library - 12, width: APP.width, height: 52 },
  };
}

function accepted(state, part, dimension, difference) {
  return ACCEPTED.find(
    (entry) =>
      (entry.states === undefined || entry.states.includes(state)) &&
      entry.parts.includes(part) &&
      entry.off[dimension] !== undefined &&
      Math.abs(difference) <= entry.off[dimension],
  );
}

/** One part of one state: its line, and whether it stays unexplained. */
function judge(state, part, there, here) {
  const figures = (box) =>
    box === null ? 'absent' : DIMENSIONS.map((d) => box[d].toFixed(1).padStart(7)).join('');
  const line = (verdict) =>
    `  ${part.padEnd(21)} ${figures(there).padEnd(28)} | ${figures(here).padEnd(28)} | ${verdict}`;

  if (there === null && here === null) {
    return { line: line('matches: in neither'), fails: false };
  }
  if (there === null || here === null) {
    return {
      line: line(`DIFF: only in the ${there === null ? 'story' : 'blueprint'}`),
      fails: true,
    };
  }
  const dimensions = ACROSS_ONLY.includes(part) ? ['x', 'width'] : DIMENSIONS;
  const off = dimensions
    .map((dimension) => [dimension, here[dimension] - there[dimension]])
    .filter(([, difference]) => Math.abs(difference) > TOLERANCE_PX);
  if (off.length === 0) return { line: line('matches'), fails: false };

  const reasons = new Set();
  const unexplained = [];
  const listed = off.map(([dimension, difference]) => {
    const text = `${dimension} ${difference > 0 ? '+' : ''}${difference.toFixed(1)}`;
    const meant = accepted(state, part, dimension, difference);
    if (meant) reasons.add(meant.reason);
    else unexplained.push(text);
    return text;
  });
  return unexplained.length > 0
    ? { line: line(`DIFF: ${unexplained.join(', ')}`), fails: true }
    : { line: line(`accepted (${listed.join(', ')}): ${[...reasons].join('; ')}`), fails: false };
}

async function compareState(browser, storybook, state) {
  const entry = Object.values(storybook.index.entries).find(
    ({ title, name }) => title === STORY_TITLE && name === STATES[state],
  );
  if (entry === undefined) throw new Error(`no story ${STORY_TITLE} / ${STATES[state]}`);

  const context = await browser.newContext({ reducedMotion: 'reduce' });
  await context.addInitScript(
    `window.blueprintParts = ${blueprintParts}; window.storyParts = ${storyParts};`,
  );
  try {
    const blueprint = await context.newPage();
    await blueprint.setViewportSize({ width: APP.width, height: APP.height + STRIP_PX });
    await blueprint.goto(`${pathToFileURL(resolve(mockup)).href}#${state}`);
    // The blueprint reads the hash as it loads.
    await blueprint.reload();
    await blueprint.evaluate(() => document.fonts.ready);
    const scroll = await blueprint.evaluate(() => {
      const { scrollTop, scrollLeft } = document.querySelector('#scroll');
      return { scrollTop, scrollLeft };
    });
    const firstRow = Math.ceil(scroll.scrollTop / 47);

    const story = await context.newPage();
    await story.setViewportSize(APP);
    await openStory(story, `${storybook.url}/iframe.html?id=${entry.id}&viewMode=story`);
    // The keyboard in the grid, as the blueprint draws its ring, and the same rows in view: the app
    // opens just far enough to show the selected one.
    await story.evaluate(async ({ scrollTop, scrollLeft }) => {
      const grid = document.querySelector('[role="grid"][aria-label="Session"]');
      grid.focus();
      grid.scrollTop = scrollTop;
      grid.scrollLeft = scrollLeft;
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
    }, scroll);
    await story.waitForTimeout(500);

    const clip = { x: 0, y: STRIP_PX, ...APP };
    const pictures = [await blueprint.screenshot({ clip }), await story.screenshot()];
    writeFileSync(join(out, `${state}-mockup.png`), pictures[0]);
    writeFileSync(join(out, `${state}-story.png`), pictures[1]);

    const measure = (page, finder) =>
      page.evaluate(boxes, { finder, firstRow, textParts: TEXT_PARTS });
    const there = await measure(blueprint, 'blueprintParts');
    for (const box of Object.values(there)) if (box) box.y -= STRIP_PX;
    const here = await measure(story, 'storyParts');

    const together = await context.newPage();
    await together.setViewportSize({ width: 2 * APP.width + 8, height: 2 * APP.height + 8 });
    for (const [name, crop] of Object.entries(crops(there))) {
      await writeTogether(together, pictures, crop, join(out, `${state}-${name}.png`));
    }

    const lines = PARTS.map((part) => {
      for (const found of [there, here]) {
        if (!(part in found)) throw new Error(`a finder does not name "${part}"`);
      }
      return judge(state, part, there[part], here[part]);
    });

    const counts = async (page, finder) => ({
      fit: await page.evaluate(tracksThatFit, finder),
      open: await page.evaluate(wholeRows, { finder, firstRow }),
    });
    const counted = [await counts(blueprint, 'blueprintParts'), await counts(story, 'storyParts')];
    await blueprint.click('[data-do="lib"]');
    await story.getByRole('button', { name: 'Fold Library' }).click();
    await story.waitForTimeout(500);
    counted[0].folded = await blueprint.evaluate(wholeRows, { finder: 'blueprintParts', firstRow });
    counted[1].folded = await story.evaluate(wholeRows, { finder: 'storyParts', firstRow });

    const figure = (what, name, holds) => {
      const [wanted, got] = [counted[0][name], counted[1][name]];
      const fails = !holds(wanted, got);
      lines.push({
        line: `  ${what.padEnd(36)} blueprint ${wanted}, story ${got}: ${fails ? 'DIFF' : 'matches'}`,
        fails,
      });
    };
    figure('whole rows, Library open', 'open', (wanted, got) => wanted === got);
    figure('whole rows, Library folded', 'folded', (wanted, got) => wanted === got);
    figure('tracks of starting width that fit', 'fit', (wanted, got) => got >= 8 && wanted >= 8);

    const columns = 'x      y  width height';
    console.log(`\n#${state}`);
    console.log(`  ${'part'.padEnd(21)} ${`blueprint ${columns}`} | ${`story     ${columns}`} |`);
    for (const { line } of lines) console.log(line);
    return lines.filter(({ fails }) => fails).length;
  } finally {
    await context.close();
  }
}

async function run() {
  if (mockup === undefined) throw new Error('give the blueprint: --mockup <file>');
  if (only !== undefined && !(only in STATES)) {
    throw new Error(`--only is one of ${Object.keys(STATES).join(', ')}`);
  }
  mkdirSync(out, { recursive: true });
  const storybook = await startStorybook();
  process.once('SIGINT', () => {
    storybook.stop();
    process.exit(130);
  });
  let browser;
  try {
    browser = await chromium.launch();
    let unexplained = 0;
    for (const state of only === undefined ? Object.keys(STATES) : [only]) {
      log(`comparing #${state}`);
      unexplained += await compareState(browser, storybook, state);
    }
    console.log(`\n${unexplained} unexplained. Pictures are in ${out}`);
    process.exitCode = unexplained > 0 ? 1 : 0;
  } finally {
    await browser?.close();
    storybook.stop();
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 2;
});

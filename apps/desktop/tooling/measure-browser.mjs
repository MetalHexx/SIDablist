// Times the Browser's interactions in the running development app, over CDP:
//   node apps/desktop/tooling/measure-browser.mjs [--runs 5] [--source C64Music] [--only select,sort,jump,scroll]
// Start the app (`node .claude/skills/dev-app/scripts/start.mjs`) and add the collection first: the
// app's `__liveSidDev.addFolder(path)` hook does it without the OS dialog. Measured, each `--runs`
// times (a scroll run is the five flings below, down and up):
//   select  every Browse root, the largest child of Composers, Covers > Depeche Mode, Chip > 6581
//   sort    every visible column of the source's node, both directions
//   scroll  wheel flings of 3,000 to 240,000 px, down and up
//   jump    End, Home, and a scrollTop set to the middle of the list
// Each is timed in the page, from the input event to the moment the table's visible area is fully
// covered by rows that hold data, with a MutationObserver and `performance.now()`. The Browser is not
// changed for it. It prints one JSON report with the worst ms per interaction and exits 1 when any is
// over the 50 ms bar (or never rendered), 2 when it cannot attach.
import { chromium } from 'playwright';
import { findAppPage } from './app-page.mjs';

const BUDGET_MS = 50;
const GIVE_UP_MS = 8000;
const FLINGS_PX = [3000, 12000, 60000, -30000, 240000];
const WHEEL_STEP_PX = 240;

function option(name, fallback) {
  const at = process.argv.indexOf(`--${name}`);
  return at < 0 ? fallback : process.argv[at + 1];
}

const RUNS = Number(option('runs', '5'));
const SOURCE = option('source', 'C64Music');
const ONLY = new Set(option('only', 'select,sort,jump,scroll').split(','));
const log = (message) => console.error(`[measure] ${message}`);

/** Runs in the page: the observer that times an interaction to its rows rendered. */
function installHarness(giveUpMs) {
  const grid = () => document.querySelector('[role="treegrid"]');
  const frame = () => new Promise((resolve) => requestAnimationFrame(() => resolve()));

  /** The rows in the visible part of the table, top first, with their boxes. */
  function visibleRows(g) {
    const header = g.querySelector('[role="row"][aria-rowindex="1"]');
    const box = g.getBoundingClientRect();
    const top = header ? header.getBoundingClientRect().bottom : box.top;
    const rows = [...g.querySelectorAll('[role="row"][data-index]')]
      .map((el) => ({ el, rect: el.getBoundingClientRect() }))
      .filter(({ rect }) => rect.bottom > top + 1 && rect.top < box.bottom - 1)
      .sort((a, b) => a.rect.top - b.rect.top);
    return { rows, top, bottom: box.bottom };
  }

  /**
   * Whether the whole visible area is rows with their data: a placeholder or a gap is not rendered.
   * The cheap DOM tests come first, so the layout the box queries force is paid only when the rows
   * could be there: the browser would lay out for the same rows in its next frame anyway.
   */
  function rendered() {
    const g = grid();
    if (!g || g.querySelector('[role="row"][data-index]') === null) return false;
    if (g.querySelector('[role="row"][data-index][aria-busy]') !== null) return false;
    const { rows, top, bottom } = visibleRows(g);
    if (rows.length === 0 || rows[0].rect.top > top + 1) return false;
    const last = rows[rows.length - 1];
    const count = Number(g.getAttribute('aria-rowcount')) - 1;
    return Number(last.el.dataset.index) === count - 1 || last.rect.bottom >= bottom - 1;
  }

  const rowAt = (g, index) =>
    g.querySelector(`[role="row"][data-index="${index}"]:not([aria-busy])`);

  function reached(spec) {
    const g = grid();
    if (!g) return false;
    const count = Number(g.getAttribute('aria-rowcount')) - 1;
    switch (spec.kind) {
      case 'select': {
        const item = document.querySelector(`[role="treeitem"][data-id="${CSS.escape(spec.id)}"]`);
        return item?.getAttribute('aria-selected') === 'true' && rendered();
      }
      case 'sort': {
        const heading = [...g.querySelectorAll('[role="columnheader"]')].find(
          (h) => h.querySelector('.caption')?.textContent?.trim() === spec.label,
        );
        return heading?.getAttribute('aria-sort') === spec.direction && rendered();
      }
      case 'end':
        // The list can grow while a collection is read: the end is the one it had at the key press.
        return rowAt(g, Math.min(spec.last, count - 1)) !== null && rendered();
      case 'home':
        return rowAt(g, 0) !== null && rendered() && g.scrollTop === 0;
      case 'middle':
        return rowAt(g, Math.floor(spec.top / spec.rowHeight) + 2) !== null && rendered();
      default:
        return false;
    }
  }

  const STARTS = { select: 'click', sort: 'click', end: 'keydown', home: 'keydown' };
  let disarm = () => undefined;

  globalThis.__browserMeasure = {
    /** Starts watching for one interaction; `result()` settles with its time. */
    arm(spec) {
      disarm();
      spec.rowHeight = grid()?.querySelector('[role="row"][data-index]')?.offsetHeight ?? 1;
      const state = { start: null, pending: [], worst: 0, events: 0, last: 0 };
      const cleanups = [];
      let settle = () => undefined;
      const promise = new Promise((resolve) => {
        settle = resolve;
      });
      const finish = (value) => {
        disarm();
        settle(value);
      };
      disarm = () => {
        for (const cleanup of cleanups.splice(0)) cleanup();
        disarm = () => undefined;
      };

      const check = () => {
        const now = performance.now();
        if (spec.kind === 'scroll') {
          if (state.pending.length > 0 && rendered()) {
            for (const at of state.pending) state.worst = Math.max(state.worst, now - at);
            state.pending = [];
          }
        } else if (state.start !== null && reached(spec)) {
          finish({ ms: now - state.start });
        }
      };

      const observer = new MutationObserver(check);
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      cleanups.push(() => observer.disconnect());

      // `check` can finish the measurement from inside a frame, so the loop must also stop itself.
      let watching = true;
      let raf = requestAnimationFrame(function tick() {
        check();
        if (watching) raf = requestAnimationFrame(tick);
      });
      cleanups.push(() => {
        watching = false;
        cancelAnimationFrame(raf);
      });

      if (spec.kind === 'scroll') {
        const onscroll = (event) => {
          if (event.target !== grid()) return;
          state.events++;
          state.last = performance.now();
          state.pending.push(event.timeStamp);
          check();
        };
        document.addEventListener('scroll', onscroll, true);
        cleanups.push(() => document.removeEventListener('scroll', onscroll, true));
        const armed = performance.now();
        const idle = setInterval(() => {
          const now = performance.now();
          if (state.events > 0 && state.pending.length === 0 && now - state.last > 300)
            finish({ ms: state.worst, events: state.events });
          // A fling may take longer than the give-up; a scroll that stays unrendered may not.
          const stuck =
            state.pending.length > 0
              ? now - state.pending[0]
              : state.events === 0
                ? now - armed
                : 0;
          if (stuck > giveUpMs) finish({ ms: null, timedOut: true });
        }, 50);
        cleanups.push(() => clearInterval(idle));
      } else if (STARTS[spec.kind] !== undefined) {
        const type = STARTS[spec.kind];
        const onstart = (event) => {
          if (state.start !== null) return;
          state.start = event.timeStamp;
          spec.last = Number(grid()?.getAttribute('aria-rowcount')) - 2;
        };
        document.addEventListener(type, onstart, true);
        cleanups.push(() => document.removeEventListener(type, onstart, true));
      }
      state.begin = () => {
        state.start = performance.now();
      };
      this.begin = state.begin;

      if (spec.kind !== 'scroll') {
        const giveUp = setTimeout(() => finish({ ms: null, timedOut: true }), giveUpMs);
        cleanups.push(() => clearTimeout(giveUp));
      }
      this.pending = promise;
    },
    /** Marks now as the start, for an interaction that is not an input event. */
    begin: () => undefined,
    pending: Promise.resolve(null),
    result() {
      return this.pending;
    },

    /** Every tree item, with its y in the tree's canvas, found by scrolling through the whole tree. */
    async scanTree() {
      const tree = document.querySelector('[role="tree"]');
      const found = new Map();
      const step = Math.max(60, tree.clientHeight - 60);
      for (let top = 0; ; top += step) {
        tree.scrollTop = top;
        await frame();
        const canvasTop = tree.firstElementChild.getBoundingClientRect().top;
        for (const el of tree.querySelectorAll('[role="treeitem"]:not([data-pinned])')) {
          const name = el.getAttribute('aria-label') ?? '';
          const count = /, ([\d,]+)$/.exec(name);
          found.set(el.dataset.id, {
            id: el.dataset.id,
            level: Number(el.getAttribute('aria-level')),
            label: el.querySelector('.label')?.textContent ?? name,
            count: count === null ? 0 : Number(count[1].replaceAll(',', '')),
            y: el.getBoundingClientRect().top - canvasTop,
          });
        }
        if (top > tree.scrollHeight) break;
      }
      tree.scrollTop = 0;
      await frame();
      return [...found.values()];
    },
    /**
     * Scrolls the tree to the item and says whether it is rendered. `y` is where it was last seen: the
     * collection can move it while it is read, so the search widens from there.
     */
    async revealTreeItem(id, y) {
      const tree = document.querySelector('[role="tree"]');
      const selector = `[role="treeitem"][data-id="${CSS.escape(id)}"]`;
      const step = Math.max(60, tree.clientHeight - 60);
      for (let widen = 0; widen <= 40; widen++) {
        for (const side of widen === 0 ? [0] : [-1, 1]) {
          tree.scrollTop = Math.max(0, y - tree.clientHeight / 2 + side * widen * step);
          await frame();
          if (document.querySelector(selector) !== null) {
            await frame();
            return document.querySelector(selector) !== null;
          }
        }
      }
      return false;
    },
    async setScrollTop(top) {
      this.begin();
      grid().scrollTop = top;
    },
    gridState() {
      const g = grid();
      return {
        rowCount: Number(g.getAttribute('aria-rowcount')) - 1,
        scrollHeight: g.scrollHeight,
        clientHeight: g.clientHeight,
        visibleRows: visibleRows(g).rows.length,
        columns: [...g.querySelectorAll('[role="columnheader"] button .caption')].map((c) =>
          c.textContent.trim(),
        ),
        sorted: [...g.querySelectorAll('[role="columnheader"][aria-sort]')].map((h) => ({
          label: h.querySelector('.caption')?.textContent?.trim(),
          direction: h.getAttribute('aria-sort'),
        })),
      };
    },
    remove() {
      disarm();
      delete globalThis.__browserMeasure;
    },
  };
}

/** A node's id is JSON text, so it goes into the selector as a quoted string. */
const itemSelector = (id) => `[role="treeitem"][data-id=${JSON.stringify(id)}]`;

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

/** One interaction's samples folded into the report's entry. */
function summarize(samples) {
  const timed = samples.filter((sample) => sample.ms !== null);
  const worst = timed.reduce(
    (top, sample) => (sample.ms > top.ms ? sample : top),
    timed[0] ?? { ms: 0 },
  );
  const timedOut = samples.length - timed.length;
  return {
    runs: samples.length,
    worstMs: timedOut > 0 ? null : Math.round(worst.ms * 10) / 10,
    medianMs: timed.length === 0 ? null : Math.round(median(timed.map((s) => s.ms)) * 10) / 10,
    ...(timed.length > 0 ? { worst: worst.what } : {}),
    ...(timedOut > 0
      ? { neverRendered: samples.filter((s) => s.ms === null).map((s) => s.what) }
      : {}),
  };
}

let browser;
try {
  browser = await chromium.connectOverCDP('http://127.0.0.1:9222');
} catch {
  console.error(
    'nothing answers on port 9222: start the app with .claude/skills/dev-app/scripts/start.mjs',
  );
  process.exit(2);
}

const samples = {
  select: [],
  sort: [],
  scroll: [],
  'jump-end': [],
  'jump-home': [],
  'jump-middle': [],
};
let report;
let page;
try {
  page = findAppPage(browser.contexts().flatMap((context) => context.pages()));
  if (page === undefined) throw new Error('the app has no window yet');
  const hooked = await page.evaluate(() => globalThis.__liveSidDev !== undefined);
  if (!hooked) throw new Error('the page has no __liveSidDev: the app is in production mode');

  // A minimized or covered window is throttled to about a frame a second: nothing measured would mean much.
  const frameRate = await page.evaluate(
    () =>
      new Promise((resolve) => {
        let frames = 0;
        const started = performance.now();
        requestAnimationFrame(function count() {
          frames++;
          if (performance.now() - started < 1000) requestAnimationFrame(count);
          else resolve(frames);
        });
      }),
  );
  if (frameRate < 20)
    throw new Error(
      `the window draws ${frameRate} frames a second: restore it and keep it visible`,
    );

  await page.evaluate(installHarness, GIVE_UP_MS);
  const tree = page.getByRole('tree', { name: 'Collection' });
  const table = page.getByRole('treegrid', { name: 'Tunes' });

  const sources = await page.evaluate(() => globalThis.__liveSidDev.snapshot().sources);
  const source = sources.find((candidate) => candidate.name === SOURCE);
  if (source === undefined) throw new Error(`no source named ${SOURCE} has been added`);
  const others = new Set(sources.filter((candidate) => candidate !== source).map((s) => s.name));

  /** Records one timed interaction: arm the observer, trigger it, read its time. */
  async function timed(kind, what, spec, trigger) {
    await page.evaluate((s) => globalThis.__browserMeasure.arm(s), { kind, ...spec });
    await trigger();
    const result = await page.evaluate(() => globalThis.__browserMeasure.result());
    samples[kind].push({ what, ms: result.ms });
    if (process.env.MEASURE_VERBOSE)
      log(
        `${kind} ${what}: ${result.ms === null ? 'never rendered' : `${result.ms.toFixed(1)} ms`}`,
      );
    await page.waitForTimeout(150);
  }

  // ---- the Browse tree: where each target is
  const readTree = async () => {
    const started = Date.now();
    const found = await page.evaluate(() => globalThis.__browserMeasure.scanTree());
    log(`read the tree: ${found.length} nodes in ${Date.now() - started} ms`);
    return found;
  };
  const node = (target) => tree.locator(itemSelector(target.id));
  const rootsOf = (items) => items.filter((item) => item.level === 1);

  /** Scrolls a node into view in the tree, reading the tree again when the collection moved it. */
  async function show(target) {
    const reveal = () =>
      page.evaluate((a) => globalThis.__browserMeasure.revealTreeItem(...a), [target.id, target.y]);
    for (let attempt = 0; attempt < 4; attempt++) {
      if (await reveal()) return;
      const now = (await readTree()).find((item) => item.id === target.id);
      if (now === undefined) throw new Error(`${target.what} left the tree`);
      target.y = now.y;
    }
    throw new Error(`${target.what} is not on screen`);
  }

  async function toggle(root, open) {
    await show(root);
    const row = node(root);
    if ((await row.getAttribute('aria-expanded')) === String(open)) return;
    await row.locator('[data-chevron]').click();
    await page.waitForTimeout(500);
  }

  const PARENTS = ['Chip', 'Covers', 'Composers'];
  const named = (roots, label) => {
    const found = roots.find((item) => item.label === label);
    if (found === undefined) throw new Error(`the Browse tree has no ${label}`);
    return { ...found, what: label };
  };
  // Bottom-up, so that opening or closing one never moves a root still to do.
  const each = async (roots, open) => {
    for (const label of PARENTS) await toggle(named(roots, label), open);
  };

  let shut = rootsOf(await readTree());
  await each(shut, false);
  shut = rootsOf(await readTree());
  await each(shut, true);
  const everything = await readTree();
  const opened = rootsOf(everything);
  await each(opened, false);
  shut = rootsOf(await readTree());

  const childrenOf = (label) => {
    const at = everything.findIndex((item) => item.level === 1 && item.label === label);
    const kids = [];
    for (let next = at + 1; next < everything.length && everything[next].level > 1; next++)
      kids.push(everything[next]);
    return kids;
  };
  const largest = (list) => list.reduce((top, item) => (item.count > top.count ? item : top));
  /** A node under one of the three that open: its place counted from its parent, which is steady. */
  const under = (parent, child, what) => ({
    ...child,
    what,
    parent: named(shut, parent),
    offset: child.y - named(opened, parent).y,
  });
  const composer = largest(childrenOf('Composers'));
  const depeche = childrenOf('Covers').find((item) => item.label === 'Depeche Mode');
  const sixtyFiveEightyOne = childrenOf('Chip').find((item) => /6581/.test(item.label));
  if (depeche === undefined) throw new Error('Covers has no Depeche Mode');
  if (sixtyFiveEightyOne === undefined) throw new Error('Chip has no 6581');

  const targets = [
    ...shut
      .filter((item) => item.count > 0 && !others.has(item.label))
      .map((item) => ({ ...item, what: item.label })),
    under('Composers', composer, `Composers > ${composer.label}`),
    under('Covers', depeche, 'Covers > Depeche Mode'),
    under('Chip', sixtyFiveEightyOne, `Chip > ${sixtyFiveEightyOne.label}`),
  ];
  const sourceNode = targets.find(
    (target) => target.label === SOURCE && target.parent === undefined,
  );
  if (sourceNode === undefined) throw new Error(`the Browse tree has no ${SOURCE} node`);
  log(`${targets.length} nodes to select; ${SOURCE} holds ${sourceNode.count} tunes`);

  /** A node under a parent is reached by opening the parent, and the parent is closed again after. */
  async function select(target) {
    if (target.parent !== undefined) {
      await toggle(target.parent, true);
      target.y = target.parent.y + target.offset;
    }
    await show(target);
    await timed('select', target.what, { id: target.id }, () => node(target).click());
    if (target.parent !== undefined) await toggle(target.parent, false);
  }

  // ---- select
  if (ONLY.has('select'))
    for (let run = 0; run < RUNS; run++) for (const target of targets) await select(target);
  await select(sourceNode);
  log('select done');

  // ---- sort: the source's node, every visible column, both directions
  const { columns } = await page.evaluate(() => globalThis.__browserMeasure.gridState());
  for (let run = 0; ONLY.has('sort') && run < RUNS; run++) {
    for (const label of columns) {
      for (let pass = 0; pass < 2; pass++) {
        const { sorted } = await page.evaluate(() => globalThis.__browserMeasure.gridState());
        const direction =
          sorted[0]?.label === label && sorted[0].direction === 'ascending'
            ? 'descending'
            : 'ascending';
        await timed('sort', `${label} ${direction}`, { label, direction }, () =>
          table.getByRole('button', { name: label, exact: true }).click(),
        );
      }
    }
  }
  const { sorted } = await page.evaluate(() => globalThis.__browserMeasure.gridState());
  if (sorted[0]?.label !== columns[0] || sorted[0].direction !== 'ascending') {
    const first = table.getByRole('button', { name: columns[0], exact: true });
    await first.click();
    if (sorted[0]?.label === columns[0]) await first.click();
  }
  log('sort done');

  // ---- jump and scroll
  const anyRow = () => table.locator('[role="row"][data-index]:not([aria-busy])').nth(2);
  async function jump(kind, key) {
    await anyRow().focus();
    await timed(`jump-${kind}`, key, { kind }, () => page.keyboard.press(key));
  }
  const middle = async () => {
    const { rowCount, scrollHeight, clientHeight } = await page.evaluate(() =>
      globalThis.__browserMeasure.gridState(),
    );
    return { top: Math.round((scrollHeight - clientHeight) / 2), rowCount };
  };
  for (let run = 0; ONLY.has('jump') && run < RUNS; run++) {
    await jump('end', 'End');
    await jump('home', 'Home');
    const { top } = await middle();
    await timed('jump-middle', `scrollTop ${top}`, { kind: 'middle', top }, () =>
      page.evaluate((to) => globalThis.__browserMeasure.setScrollTop(to), top),
    );
    await jump('home', 'Home');
  }
  log('jump done');

  const box = await table.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  for (let run = 0; ONLY.has('scroll') && run < RUNS; run++) {
    for (const distance of FLINGS_PX) {
      await timed('scroll', `${distance} px`, { kind: 'scroll' }, async () => {
        const delta = Math.sign(distance) * WHEEL_STEP_PX;
        for (let sent = 0; sent < Math.abs(distance); sent += WHEEL_STEP_PX)
          await page.mouse.wheel(0, delta);
      });
    }
    await anyRow().focus();
    await page.keyboard.press('Home');
  }
  log('scroll done');

  const grid = await page.evaluate(() => globalThis.__browserMeasure.gridState());
  const interactions = Object.fromEntries(
    Object.entries(samples).map(([kind, list]) => [kind, summarize(list)]),
  );
  const worstOf = Object.values(interactions).map((entry) =>
    entry.worstMs === null ? Infinity : entry.worstMs,
  );
  report = {
    budgetMs: BUDGET_MS,
    ok: worstOf.every((ms) => ms <= BUDGET_MS),
    runs: RUNS,
    source: { name: SOURCE, tunes: sourceNode.count },
    reading: sources.map(({ name, status, read, total }) => ({ name, status, read, total })),
    rowsOnScreen: grid.visibleRows,
    interactions,
  };
} catch (error) {
  console.error(`[measure] failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 2;
} finally {
  await page?.evaluate(() => globalThis.__browserMeasure?.remove()).catch(() => undefined);
  // A CDP connection only detaches: the operator's window stays open.
  await browser.close();
}

if (report !== undefined) {
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

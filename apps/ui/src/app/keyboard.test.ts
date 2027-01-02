import { createAppCore, type AppCore } from '@live-sid/core';
import type { ViewAsk } from '@live-sid/core/session';
import { newSet } from '@live-sid/core/set';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installKeyboard } from './keyboard.js';

/**
 * Stands in for a DOM element, which Node lacks: `closest` and `matches` answer attribute selectors
 * as the DOM does, and `instanceof` tells a field from a dropdown.
 */
class FakeElement {
  isContentEditable = false;

  constructor(
    readonly attributes: Readonly<Record<string, string>> = {},
    readonly parent: FakeElement | null = null,
  ) {}

  getAttribute(name: string): string | null {
    return this.attributes[name] ?? null;
  }

  matches(selectors: string): boolean {
    return selectors.split(',').some((selector) => {
      const read = /^\s*\[([\w-]+)(?:="([^"]*)")?\]\s*$/.exec(selector);
      if (read === null) throw new Error(`the stand-in cannot read ${selector}`);
      const [, name = '', value] = read;
      return value === undefined ? name in this.attributes : this.attributes[name] === value;
    });
  }

  closest(selector: string): FakeElement | null {
    return this.matches(selector) ? this : (this.parent?.closest(selector) ?? null);
  }
}

class FakeInput extends FakeElement {
  type = 'text';
}

class FakeTextArea extends FakeElement {}
class FakeSelect extends FakeElement {}

const grid = new FakeElement({ 'data-area': 'grid' });
const cell = new FakeElement({ role: 'gridcell' }, grid);
const dropdown = new FakeSelect({}, grid);
const table = new FakeElement({ 'data-area': 'tunes' });
const tableGrid = new FakeElement({ role: 'treegrid' }, table);
const tuneRow = new FakeElement({ role: 'row' }, tableGrid);
const sortButton = new FakeElement({}, tableGrid);

const body = new FakeElement();
const page = {
  body,
  activeElement: body as FakeElement,
  listOpen: false,
  querySelector: () => (page.listOpen ? new FakeElement() : null),
};

let onKeyDown: (event: unknown) => void;
let core: AppCore;
let release: () => void;
let asks: ViewAsk[];

/** Presses a key on what has focus; whether the key map took it. */
function press(key: string, code = key, modifiers: { shiftKey?: boolean } = {}): boolean {
  let taken = false;
  onKeyDown({
    key,
    code,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...modifiers,
    target: page.activeElement,
    preventDefault: () => (taken = true),
  });
  return taken;
}

const focus = (element: FakeElement) => (page.activeElement = element);
const cursor = () => core.session.getSnapshot().selection.cursor;

beforeEach(() => {
  page.activeElement = body;
  page.listOpen = false;
  vi.stubGlobal('window', {
    addEventListener: (_type: string, listener: (event: unknown) => void) => {
      onKeyDown = listener;
    },
    removeEventListener: () => undefined,
  });
  vi.stubGlobal('document', page);
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('HTMLInputElement', FakeInput);
  vi.stubGlobal('HTMLTextAreaElement', FakeTextArea);
  vi.stubGlobal('HTMLSelectElement', FakeSelect);
  let ids = 0;
  core = createAppCore({
    newId: () => `id${++ids}`,
    timers: { setTimeout: () => 0, clearTimeout: () => undefined },
    startingSet: newSet([], () => `set${++ids}`),
  });
  asks = [];
  core.onAsk((ask) => asks.push(ask));
  release = installKeyboard(core, undefined);
});

afterEach(() => {
  release();
  core.dispose();
  vi.unstubAllGlobals();
});

describe('which area the keys are for', () => {
  it("is the grid's with focus in it", () => {
    focus(cell);
    expect(press('ArrowDown')).toBe(true);
    expect(cursor()).toMatchObject({ at: 'slot', row: 1 });
  });

  it("is the grid's with focus on nothing only while Session View shows", () => {
    expect(press('ArrowDown')).toBe(true);
    expect(cursor()).toMatchObject({ at: 'slot', row: 1 });

    core.setView('arrangement');
    expect(press('ArrowDown')).toBe(false);
    expect(cursor()).toMatchObject({ row: 1 });
  });

  it("is the tune table's on a row or on the table itself", () => {
    for (const element of [tuneRow, tableGrid]) {
      focus(element);
      expect(press('+', 'Equal')).toBe(true);
    }
    expect(asks).toEqual([
      { ask: 'subtunes', open: true },
      { ask: 'subtunes', open: true },
    ]);
  });

  it("is nobody's on a column's sort button, where Enter still sorts", () => {
    focus(sortButton);
    expect(press('Enter')).toBe(false);
    expect(press('ArrowDown')).toBe(false);
  });
});

describe('typing', () => {
  it('leaves a text field its keys', () => {
    for (const field of [new FakeInput({}, grid), new FakeTextArea({}, grid)]) {
      focus(field);
      expect(press(' ', 'Space')).toBe(false);
      expect(press('ArrowDown')).toBe(false);
    }
  });

  it('takes Space from a checkbox', () => {
    const checkbox = new FakeInput();
    checkbox.type = 'checkbox';
    focus(checkbox);
    expect(press(' ', 'Space')).toBe(true);
  });
});

describe('a dropdown', () => {
  it('closed, gives the map every key but a bare Enter', () => {
    focus(dropdown);
    expect(press('Enter')).toBe(false);
    expect(press(' ', 'Space')).toBe(true);
    expect(press('ArrowDown')).toBe(true);
    expect(cursor()).toMatchObject({ at: 'slot', row: 1 });
  });

  it('open, keeps the keys that would move or leave', () => {
    focus(dropdown);
    page.listOpen = true;
    expect(press('ArrowDown')).toBe(false);
    expect(press('Escape')).toBe(false);
    expect(cursor()).toMatchObject({ at: 'slot', row: 0 });
  });
});

describe('Escape', () => {
  it("leaves a slot for its track, on the grid's side of settings", () => {
    focus(cell);
    expect(press('Escape')).toBe(true);
    expect(cursor()).toMatchObject({ at: 'track' });
  });

  it("is the dialog's own in settings", () => {
    core.openSettings();
    focus(cell);
    expect(press('Escape')).toBe(false);
    expect(core.getSnapshot().settingsOpen).toBe(true);
    expect(cursor()).toMatchObject({ at: 'slot' });
  });
});

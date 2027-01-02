import type { KeyBinding, Modifier, SessionAction } from './key-types.js';

const DECK_PLACES = [1, 2, 3, 4, 5, 6, 7, 8] as const;

/** F1 to F8 mute the deck with that number, wherever it stands. */
const DECK_MUTES: readonly KeyBinding[] = DECK_PLACES.map((place) => ({
  action: `deck.mute.${place}`,
  key: `F${place}`,
  mods: [],
  when: 'shell',
}));

function inGrid(action: SessionAction, key: string, mods: readonly Modifier[] = []): KeyBinding {
  return { action, key, mods, when: 'grid' };
}

/** A letter or digit, by where it is on the keyboard. */
function inGridByCode(
  action: SessionAction,
  code: string,
  mods: readonly Modifier[] = [],
): KeyBinding {
  return { action, code, mods, when: 'grid' };
}

const GRID: readonly KeyBinding[] = [
  inGrid('grid.up', 'ArrowUp'),
  inGrid('grid.down', 'ArrowDown'),
  inGrid('grid.left', 'ArrowLeft'),
  inGrid('grid.right', 'ArrowRight'),
  inGrid('grid.extend-up', 'ArrowUp', ['shift']),
  inGrid('grid.extend-down', 'ArrowDown', ['shift']),
  inGrid('grid.extend-left', 'ArrowLeft', ['shift']),
  inGrid('grid.extend-right', 'ArrowRight', ['shift']),
  inGrid('grid.first', 'Home'),
  inGrid('grid.last', 'End'),
  inGrid('grid.leave', 'Escape'),
  inGridByCode('grid.select-all', 'KeyA', ['mod']),
  inGrid('grid.menu', 'ContextMenu'),
  inGrid('grid.menu', 'F10', ['shift']),
  inGrid('grid.move-left', 'ArrowLeft', ['mod']),
  inGrid('grid.move-right', 'ArrowRight', ['mod']),
  inGrid('launch.selected', 'Enter'),
  inGrid('launch.selected-now', 'Enter', ['shift']),
  inGrid('deck.stop', 'Enter', ['mod']),
  inGridByCode('deck.mute', 'Digit0'),
  inGridByCode('deck.play', 'KeyP'),
  inGridByCode('deck.restart', 'KeyP', ['shift']),
  inGridByCode('edit.cut', 'KeyX', ['mod']),
  inGridByCode('edit.copy', 'KeyC', ['mod']),
  inGridByCode('edit.paste', 'KeyV', ['mod']),
  inGridByCode('edit.duplicate', 'KeyD', ['mod']),
  { ...inGrid('edit.delete', 'Backspace'), on: 'mac' },
  inGrid('edit.delete', 'Delete'),
  inGridByCode('track.rename', 'KeyR', ['mod']),
  inGridByCode('track.add', 'KeyT', ['mod']),
  inGridByCode('track.fold', 'KeyU'),
];

export const DEFAULT_KEY_MAP: readonly KeyBinding[] = [
  { action: 'settings.toggle', key: ',', mods: ['mod'], when: 'always' },
  { action: 'panel.browser.toggle', code: 'KeyB', mods: ['mod', 'alt'], when: 'no-settings' },
  { action: 'panel.strip.toggle', code: 'KeyL', mods: ['mod', 'alt'], when: 'no-settings' },
  { action: 'search.focus', code: 'KeyF', mods: ['mod'], when: 'no-settings' },
  { action: 'settings.close', key: 'Escape', mods: [], when: 'settings' },
  { action: 'view.next', key: 'Tab', mods: [], when: 'shell' },
  { action: 'view.previous', key: 'Tab', mods: ['shift'], when: 'shell' },
  { action: 'zoom.in', code: 'Equal', mods: ['mod'], when: 'always' },
  { action: 'zoom.in', code: 'Equal', mods: ['mod', 'shift'], when: 'always' },
  { action: 'zoom.in', code: 'NumpadAdd', mods: ['mod'], when: 'always' },
  { action: 'zoom.out', code: 'Minus', mods: ['mod'], when: 'always' },
  { action: 'zoom.out', code: 'NumpadSubtract', mods: ['mod'], when: 'always' },
  // Ctrl+Alt is AltGr, and AltGr+0 types `}` on some layouts, so not while typing.
  { action: 'zoom.reset', code: 'Digit0', mods: ['mod', 'alt'], when: 'not-typing' },
  { action: 'zoom.reset', code: 'Numpad0', mods: ['mod', 'alt'], when: 'not-typing' },
  { action: 'transport.toggle', code: 'Space', mods: [], when: 'shell' },
  { action: 'transport.toggle-on', code: 'Space', mods: ['shift'], when: 'shell' },
  ...DECK_MUTES,
  { action: 'wait.beat', code: 'Digit8', mods: ['mod'], when: 'shell' },
  { action: 'wait.bar', code: 'Digit9', mods: ['mod'], when: 'shell' },
  { action: 'wait.off', code: 'Digit0', mods: ['mod'], when: 'shell' },
  { action: 'go.session', code: 'Digit1', mods: ['alt'], when: 'shell' },
  { action: 'go.library', code: 'Digit5', mods: ['alt'], when: 'shell' },
  { action: 'go.top-bar', code: 'Digit0', mods: ['alt'], when: 'shell' },
  { action: 'edit.undo', code: 'KeyZ', mods: ['mod'], when: 'shell' },
  { action: 'edit.redo', code: 'KeyY', mods: ['mod'], when: 'shell', on: 'other' },
  { action: 'edit.redo', code: 'KeyZ', mods: ['mod', 'shift'], when: 'shell', on: 'mac' },
  ...GRID,
  { action: 'library.place', key: 'Enter', mods: [], when: 'tunes' },
  { action: 'library.open', key: '+', mods: [], when: 'tunes' },
  { action: 'library.open', key: '+', mods: ['shift'], when: 'tunes' },
  { action: 'library.close', key: '-', mods: [], when: 'tunes' },
];

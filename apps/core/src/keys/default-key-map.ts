import type { KeyBinding } from './key-types.js';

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
  { action: 'zoom.reset', code: 'Digit0', mods: ['mod'], when: 'always' },
  { action: 'zoom.reset', code: 'Numpad0', mods: ['mod'], when: 'always' },
];

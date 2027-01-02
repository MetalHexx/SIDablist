import { DEFAULT_KEY_MAP } from './default-key-map.js';
import type { ActionId, KeyBinding, Platform } from './key-types.js';
import { onPlatform } from './resolve-key.js';

const CODE_NAMES: Readonly<Record<string, string>> = {
  Equal: '=',
  Minus: '-',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
  Space: 'Space',
};

/** Keys written otherwise than by their own name: on macOS, and elsewhere. */
const KEY_NAMES: Readonly<Record<string, readonly [mac: string, other: string]>> = {
  Escape: ['⎋', 'Esc'],
  Tab: ['⇥', 'Tab'],
  Enter: ['↩', 'Enter'],
  Delete: ['⌦', 'Del'],
  Backspace: ['⌫', 'Backspace'],
  ContextMenu: ['Menu', 'Menu'],
  ArrowLeft: ['←', '←'],
  ArrowUp: ['↑', '↑'],
  ArrowRight: ['→', '→'],
  ArrowDown: ['↓', '↓'],
};

function keyName(binding: KeyBinding, platform: Platform): string {
  if (binding.code !== undefined) {
    const letter = /^Key([A-Z])$/.exec(binding.code);
    if (letter?.[1] !== undefined) return letter[1];
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(binding.code);
    if (digit?.[1] !== undefined)
      return binding.code.startsWith('Numpad') ? `Num ${digit[1]}` : digit[1];
    return CODE_NAMES[binding.code] ?? binding.code;
  }
  const key = binding.key ?? '';
  const names = KEY_NAMES[key];
  if (names !== undefined) return names[platform === 'mac' ? 0 : 1];
  return key.length === 1 ? key.toUpperCase() : key;
}

/** The shortcut of the platform's first binding for an action, as the platform writes it: `Ctrl+Alt+B` or `⌥⌘B`. Empty when unbound. */
export function keyLabel(
  action: ActionId,
  platform: Platform,
  keyMap: readonly KeyBinding[] = DEFAULT_KEY_MAP,
): string {
  const binding = keyMap.find((b) => b.action === action && onPlatform(b, platform));
  if (binding === undefined) return '';
  const key = keyName(binding, platform);
  if (platform === 'mac') {
    return (
      (binding.mods.includes('alt') ? '⌥' : '') +
      (binding.mods.includes('shift') ? '⇧' : '') +
      (binding.mods.includes('mod') ? '⌘' : '') +
      key
    );
  }
  const parts = [
    ...(binding.mods.includes('mod') ? ['Ctrl'] : []),
    ...(binding.mods.includes('alt') ? ['Alt'] : []),
    ...(binding.mods.includes('shift') ? ['Shift'] : []),
    key,
  ];
  return parts.join('+');
}

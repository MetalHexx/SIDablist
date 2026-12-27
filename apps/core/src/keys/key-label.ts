import { DEFAULT_KEY_MAP } from './default-key-map.js';
import type { ActionId, KeyBinding, Platform } from './key-types.js';

const CODE_NAMES: Readonly<Record<string, string>> = {
  Equal: '=',
  Minus: '-',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num -',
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
  if (key === 'Escape') return platform === 'mac' ? '⎋' : 'Esc';
  if (key === 'Tab') return platform === 'mac' ? '⇥' : 'Tab';
  return key.length === 1 ? key.toUpperCase() : key;
}

/** The first binding's shortcut for an action, as the platform writes it: `Ctrl+Alt+B` or `⌥⌘B`. Empty when unbound. */
export function keyLabel(
  action: ActionId,
  platform: Platform,
  keyMap: readonly KeyBinding[] = DEFAULT_KEY_MAP,
): string {
  const binding = keyMap.find((b) => b.action === action);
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

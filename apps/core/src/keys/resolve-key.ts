import { DEFAULT_KEY_MAP } from './default-key-map.js';
import type { ActionId, KeyBinding, KeyContext, KeyInput, Platform } from './key-types.js';

function applies(binding: KeyBinding, context: KeyContext): boolean {
  switch (binding.when) {
    case 'always':
      return true;
    case 'settings':
      return context.settingsOpen;
    case 'no-settings':
      return !context.settingsOpen;
    case 'shell':
      return !context.settingsOpen && !context.typing;
  }
}

/** The modifier set must match exactly; `mod` is Cmd (and never Ctrl) on macOS, Ctrl (and never Cmd) elsewhere. */
function modifiersMatch(binding: KeyBinding, input: KeyInput, platform: Platform): boolean {
  const mod = binding.mods.includes('mod');
  const mac = platform === 'mac';
  return (
    input.metaKey === (mac && mod) &&
    input.ctrlKey === (!mac && mod) &&
    input.altKey === binding.mods.includes('alt') &&
    input.shiftKey === binding.mods.includes('shift')
  );
}

function keyMatches(binding: KeyBinding, input: KeyInput): boolean {
  if (binding.code !== undefined) return input.code === binding.code;
  return binding.key !== undefined && input.key === binding.key;
}

/** The action a key press means in this context, or `null` when it means none. */
export function resolveKey(
  input: KeyInput,
  platform: Platform,
  context: KeyContext,
  keyMap: readonly KeyBinding[] = DEFAULT_KEY_MAP,
): ActionId | null {
  for (const binding of keyMap) {
    if (
      applies(binding, context) &&
      keyMatches(binding, input) &&
      modifiersMatch(binding, input, platform)
    ) {
      return binding.action;
    }
  }
  return null;
}

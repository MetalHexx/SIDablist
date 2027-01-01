import { DEFAULT_KEY_MAP } from './default-key-map.js';
import type { ActionId, KeyBinding, KeyContext, KeyInput, Platform } from './key-types.js';

/** Whether the binding is one of the platform's. */
export function onPlatform(binding: KeyBinding, platform: Platform): boolean {
  return binding.on === undefined || (binding.on === 'mac') === (platform === 'mac');
}

function inShell(context: KeyContext): boolean {
  return !context.settingsOpen && !context.typing && !context.menuOpen;
}

function applies(binding: KeyBinding, context: KeyContext): boolean {
  switch (binding.when) {
    case 'always':
      return true;
    case 'settings':
      return context.settingsOpen;
    case 'no-settings':
      return !context.settingsOpen;
    case 'shell':
      return inShell(context);
    case 'grid':
    case 'tunes':
      return inShell(context) && context.area === binding.when;
    case 'not-typing':
      return !context.typing;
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
      onPlatform(binding, platform) &&
      applies(binding, context) &&
      keyMatches(binding, input) &&
      modifiersMatch(binding, input, platform)
    ) {
      return binding.action;
    }
  }
  return null;
}

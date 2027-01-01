import { DEFAULT_KEY_MAP, resolveKey, type AppCore, type ShellBridge } from '@live-sid/core';

/** Escape belongs to the settings dialog's native `cancel`, so no binding for it is ever matched here. */
const KEY_MAP = DEFAULT_KEY_MAP.filter((binding) => binding.key !== 'Escape');

const NON_TEXT_INPUTS = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(target.type);
  return (
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  );
}

/** Routes key presses and the shell's menu actions into core. Returns the removal. */
export function installKeyboard(core: AppCore, bridge: ShellBridge | undefined): () => void {
  const platform = bridge?.platform ?? 'windows';
  const onKeyDown = (event: KeyboardEvent): void => {
    const action = resolveKey(
      event,
      platform,
      {
        typing: isTyping(event.target),
        settingsOpen: core.getSnapshot().settingsOpen,
        menuOpen: false,
        area: null,
      },
      KEY_MAP,
    );
    if (action === null) return;
    event.preventDefault();
    core.dispatch(action);
  };
  window.addEventListener('keydown', onKeyDown, { capture: true });
  const releaseActions = bridge?.onAction((action) => core.dispatch(action));
  return () => {
    window.removeEventListener('keydown', onKeyDown, { capture: true });
    releaseActions?.();
  };
}

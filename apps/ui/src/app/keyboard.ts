import {
  DEFAULT_KEY_MAP,
  resolveKey,
  type AppCore,
  type KeyContext,
  type ShellBridge,
} from '@live-sid/core';

/** The settings dialog's native `cancel` closes it, so the map's own binding for that is dropped. */
const KEY_MAP = DEFAULT_KEY_MAP.filter((binding) => binding.action !== 'settings.close');

/** A context menu, or a dropdown's list, that is open. */
const OPEN_LIST = '[role="menu"]:popover-open, select:open';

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

/** A text field has the key. A closed dropdown is none: Space stops the music once it has picked. */
function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(target.type);
  return target instanceof HTMLTextAreaElement || target.isContentEditable;
}

/**
 * Session View's grid or the Library's tune table, when the keys are for one of them, by the nearest
 * `data-area` of what has focus. With focus on nothing they are the grid's while it shows.
 */
function areaOf(sessionShows: boolean): KeyContext['area'] {
  const focused = document.activeElement;
  if (focused === null || focused === document.body) return sessionShows ? 'grid' : null;
  const area = focused.closest('[data-area]')?.getAttribute('data-area');
  if (area === 'grid') return 'grid';
  // A row or the table itself, and nothing else in it: on a column's sort button Enter still sorts.
  if (area === 'tunes' && focused.matches('[role="row"], [role="treegrid"]')) return 'tunes';
  return null;
}

/** A bare Enter opens a closed dropdown. */
function opensList(event: KeyboardEvent): boolean {
  const bare = !event.ctrlKey && !event.metaKey && !event.altKey && !event.shiftKey;
  return bare && event.key === 'Enter' && event.target instanceof HTMLSelectElement;
}

/** Routes key presses and the shell's menu actions into core. Returns the removal. */
export function installKeyboard(core: AppCore, bridge: ShellBridge | undefined): () => void {
  const platform = bridge?.platform ?? 'windows';
  const onKeyDown = (event: KeyboardEvent): void => {
    // Every other key is the map's first, or an arrow would open a dropdown's list.
    if (opensList(event)) return;
    const { settingsOpen, layout } = core.getSnapshot();
    const action = resolveKey(
      event,
      platform,
      {
        typing: isTyping(event.target),
        settingsOpen,
        menuOpen: document.querySelector(OPEN_LIST) !== null,
        area: areaOf(layout.view === 'session'),
      },
      KEY_MAP,
    );
    if (action === null) return;
    // This alone also keeps Space from pressing the button that has focus.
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

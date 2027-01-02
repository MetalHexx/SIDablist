export type ActionId =
  | 'view.next'
  | 'view.previous'
  | 'settings.toggle'
  | 'settings.close'
  | 'panel.browser.toggle'
  | 'panel.strip.toggle'
  | 'search.focus'
  | 'zoom.in'
  | 'zoom.out'
  | 'zoom.reset'
  | 'go.session'
  | 'go.library'
  | 'go.top-bar'
  | 'library.place'
  | 'library.open'
  | 'library.close'
  | SessionAction;

/** What a key or a menu asks of the session. */
export type SessionAction =
  /** `toggle-on` plays from where it stopped. */
  | 'transport.toggle'
  | 'transport.toggle-on'
  | 'launch.selected'
  | 'launch.selected-now'
  | 'deck.play'
  | 'deck.restart'
  | 'deck.stop'
  /** The selected deck's; a number names the deck that has it, wherever it stands. */
  | 'deck.mute'
  | `deck.mute.${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`
  | 'wait.beat'
  | 'wait.bar'
  | 'wait.off'
  | 'grid.up'
  | 'grid.down'
  | 'grid.left'
  | 'grid.right'
  | 'grid.extend-up'
  | 'grid.extend-down'
  | 'grid.extend-left'
  | 'grid.extend-right'
  | 'grid.first'
  | 'grid.last'
  | 'grid.leave'
  | 'grid.select-all'
  | 'grid.menu'
  | 'grid.move-left'
  | 'grid.move-right'
  | 'edit.undo'
  | 'edit.redo'
  | 'edit.cut'
  | 'edit.copy'
  | 'edit.paste'
  | 'edit.duplicate'
  | 'edit.delete'
  | 'track.rename'
  | 'track.add'
  | 'track.fold';

type PrefixOf<A> = A extends `${infer Prefix}.${string}` ? Prefix : never;

/** What every session action's name starts with. The type holds it to `SessionAction`. */
const SESSION_PREFIXES: Readonly<Record<PrefixOf<SessionAction>, true>> = {
  transport: true,
  launch: true,
  deck: true,
  wait: true,
  grid: true,
  edit: true,
  track: true,
};

export function isSessionAction(action: ActionId): action is SessionAction {
  return Object.hasOwn(SESSION_PREFIXES, action.slice(0, action.indexOf('.')));
}

export type Platform = 'windows' | 'mac' | 'linux';

/** `mod` is Ctrl on Windows and Linux, Cmd on macOS; `alt` is Option on macOS. */
export type Modifier = 'mod' | 'alt' | 'shift';

/**
 * When a binding applies: `shell` is settings closed, no menu open and nothing being typed into;
 * `grid` and `tunes` are `shell` with the focus there; `not-typing` is anywhere but a text field.
 */
export type KeyWhen =
  'shell' | 'grid' | 'tunes' | 'not-typing' | 'no-settings' | 'settings' | 'always';

export interface KeyBinding {
  readonly action: ActionId;
  /** Matched against `KeyInput.code`; survives keyboard layouts and Option-produced characters. */
  readonly code?: string;
  /** Matched against `KeyInput.key`. */
  readonly key?: string;
  readonly mods: readonly Modifier[];
  readonly when: KeyWhen;
  /** macOS only, or every platform but macOS; absent: every platform. */
  readonly on?: 'mac' | 'other';
}

export interface KeyInput {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
}

export interface KeyContext {
  readonly typing: boolean;
  readonly settingsOpen: boolean;
  /** A menu, or a dropdown's list, is open. */
  readonly menuOpen: boolean;
  /** Session View's grid or the Library's tune table, when the focus is in one. */
  readonly area: 'grid' | 'tunes' | null;
}

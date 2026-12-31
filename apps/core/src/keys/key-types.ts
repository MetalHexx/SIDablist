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
  | 'zoom.reset';

export type Platform = 'windows' | 'mac' | 'linux';

/** `mod` is Ctrl on Windows and Linux, Cmd on macOS; `alt` is Option on macOS. */
export type Modifier = 'mod' | 'alt' | 'shift';

/** When a binding applies: `shell` is settings closed and nothing being typed into. */
export type KeyWhen = 'shell' | 'no-settings' | 'settings' | 'always';

export interface KeyBinding {
  readonly action: ActionId;
  /** Matched against `KeyInput.code`; survives keyboard layouts and Option-produced characters. */
  readonly code?: string;
  /** Matched against `KeyInput.key`. */
  readonly key?: string;
  readonly mods: readonly Modifier[];
  readonly when: KeyWhen;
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
}

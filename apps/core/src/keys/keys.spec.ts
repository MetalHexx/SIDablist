import { describe, expect, it } from 'vitest';
import { DEFAULT_KEY_MAP } from './default-key-map.js';
import { keyLabel } from './key-label.js';
import type { ActionId, KeyBinding, KeyContext, KeyInput, Platform } from './key-types.js';
import { resolveKey } from './resolve-key.js';

const input = (over: Partial<KeyInput>): KeyInput => ({
  key: '',
  code: '',
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...over,
});
const shell: KeyContext = { typing: false, settingsOpen: false, menuOpen: false, area: null };
const settings: KeyContext = { ...shell, settingsOpen: true };
const typing: KeyContext = { ...shell, typing: true };
const menu: KeyContext = { ...shell, menuOpen: true };
const grid: KeyContext = { ...shell, area: 'grid' };
const tunes: KeyContext = { ...shell, area: 'tunes' };

/** Every context there is. */
const CONTEXTS: readonly KeyContext[] = [false, true].flatMap((isTyping) =>
  [false, true].flatMap((settingsOpen) =>
    [false, true].flatMap((menuOpen) =>
      ([null, 'grid', 'tunes'] as const).map((area) => ({
        typing: isTyping,
        settingsOpen,
        menuOpen,
        area,
      })),
    ),
  ),
);

/** The keys whose `code` is not their `key`, and the other way round. */
const CODE_OF: Readonly<Record<string, string>> = { ',': 'Comma', '+': 'Equal', '-': 'Minus' };
const KEY_OF: Readonly<Record<string, string>> = {
  Space: ' ',
  Equal: '=',
  Minus: '-',
  NumpadAdd: '+',
  NumpadSubtract: '-',
};

function keyOf(code: string): string {
  return KEY_OF[code] ?? code.replace(/^(?:Key|Digit|Numpad)/, '').toLowerCase();
}

/** The press a binding describes, as the platform's keyboard reports it. */
function pressOf(binding: KeyBinding, platform: Platform): KeyInput {
  const mod = binding.mods.includes('mod');
  const key = binding.key ?? '';
  return input({
    code: binding.code ?? CODE_OF[key] ?? key,
    key: binding.key ?? keyOf(binding.code ?? ''),
    ctrlKey: mod && platform !== 'mac',
    metaKey: mod && platform === 'mac',
    altKey: binding.mods.includes('alt'),
    shiftKey: binding.mods.includes('shift'),
  });
}

describe('resolveKey', () => {
  it('resolves each binding with Ctrl on Windows and Linux', () => {
    const ctrl = { ctrlKey: true };
    for (const platform of ['windows', 'linux'] as const) {
      expect(resolveKey(input({ key: ',', code: 'Comma', ...ctrl }), platform, shell)).toBe(
        'settings.toggle',
      );
      expect(resolveKey(input({ code: 'KeyB', ...ctrl, altKey: true }), platform, shell)).toBe(
        'panel.browser.toggle',
      );
      expect(resolveKey(input({ code: 'KeyL', ...ctrl, altKey: true }), platform, shell)).toBe(
        'panel.strip.toggle',
      );
      expect(resolveKey(input({ key: 'Escape' }), platform, settings)).toBe('settings.close');
      expect(resolveKey(input({ key: 'Tab' }), platform, shell)).toBe('view.next');
      expect(resolveKey(input({ key: 'Tab', shiftKey: true }), platform, shell)).toBe(
        'view.previous',
      );
      expect(resolveKey(input({ code: 'Equal', ...ctrl }), platform, shell)).toBe('zoom.in');
      expect(resolveKey(input({ code: 'Equal', ...ctrl, shiftKey: true }), platform, shell)).toBe(
        'zoom.in',
      );
      expect(resolveKey(input({ code: 'NumpadAdd', ...ctrl }), platform, shell)).toBe('zoom.in');
      expect(resolveKey(input({ code: 'Minus', ...ctrl }), platform, shell)).toBe('zoom.out');
      expect(resolveKey(input({ code: 'NumpadSubtract', ...ctrl }), platform, shell)).toBe(
        'zoom.out',
      );
    }
  });

  it('uses Cmd, and never Ctrl, on macOS', () => {
    const cmdAlt = { metaKey: true, altKey: true };
    expect(resolveKey(input({ code: 'KeyB', ...cmdAlt }), 'mac', shell)).toBe(
      'panel.browser.toggle',
    );
    expect(
      resolveKey(input({ code: 'KeyB', ctrlKey: true, altKey: true }), 'mac', shell),
    ).toBeNull();
    expect(resolveKey(input({ code: 'KeyB', ...cmdAlt, ctrlKey: true }), 'mac', shell)).toBeNull();
  });

  it('matches modifiers exactly, so Cmd+Alt+B is nothing on Windows', () => {
    expect(resolveKey(input({ code: 'KeyB', ctrlKey: true, altKey: true }), 'windows', shell)).toBe(
      'panel.browser.toggle',
    );
    expect(
      resolveKey(input({ code: 'KeyB', metaKey: true, altKey: true }), 'windows', shell),
    ).toBeNull();
    expect(resolveKey(input({ code: 'KeyB', ctrlKey: true }), 'windows', shell)).toBeNull();
    expect(
      resolveKey(
        input({ code: 'KeyB', ctrlKey: true, altKey: true, shiftKey: true }),
        'windows',
        shell,
      ),
    ).toBeNull();
  });

  it('matches letters on the physical key, not the character Option produces', () => {
    expect(
      resolveKey(input({ key: '∫', code: 'KeyB', metaKey: true, altKey: true }), 'mac', shell),
    ).toBe('panel.browser.toggle');
  });

  it('refuses Tab while typing or in settings, but not the always-bindings', () => {
    expect(resolveKey(input({ key: 'Tab' }), 'windows', typing)).toBeNull();
    expect(resolveKey(input({ key: 'Tab' }), 'windows', settings)).toBeNull();
    expect(
      resolveKey(input({ key: ',', ctrlKey: true }), 'windows', { ...settings, typing: true }),
    ).toBe('settings.toggle');
  });

  it('scopes panel toggles to no settings, and Escape to settings', () => {
    expect(
      resolveKey(input({ code: 'KeyL', ctrlKey: true, altKey: true }), 'windows', settings),
    ).toBeNull();
    expect(resolveKey(input({ key: 'Escape' }), 'windows', shell)).toBeNull();
  });

  it('asks for search outside settings, while typing too', () => {
    const find = input({ key: 'f', code: 'KeyF', ctrlKey: true });
    expect(resolveKey(find, 'windows', shell)).toBe('search.focus');
    expect(resolveKey(find, 'windows', typing)).toBe('search.focus');
    expect(resolveKey(find, 'windows', settings)).toBeNull();
    expect(resolveKey(input({ code: 'KeyF', metaKey: true }), 'mac', shell)).toBe('search.focus');
  });

  it('gives no press two actions, on either platform in any context', () => {
    for (const platform of ['windows', 'mac'] as const) {
      for (const binding of DEFAULT_KEY_MAP) {
        const press = pressOf(binding, platform);
        for (const context of CONTEXTS) {
          const actions = new Set(
            DEFAULT_KEY_MAP.flatMap((b) => resolveKey(press, platform, context, [b]) ?? []),
          );
          expect([...actions].length, [...actions].join(' and ')).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('keeps the keys of the grid and the tune table inside them', () => {
    const presses = [
      input({ code: 'KeyP', key: 'p' }),
      input({ code: 'KeyU', key: 'u' }),
      input({ code: 'Digit0', key: '0' }),
      input({ code: 'ArrowDown', key: 'ArrowDown' }),
      input({ code: 'Enter', key: 'Enter' }),
      input({ code: 'Delete', key: 'Delete' }),
      input({ code: 'Escape', key: 'Escape' }),
    ];
    for (const press of presses) {
      expect(resolveKey(press, 'windows', grid), press.code).not.toBeNull();
      expect(resolveKey(press, 'windows', shell), press.code).toBeNull();
    }
    const enter = input({ key: 'Enter' });
    expect(resolveKey(enter, 'windows', grid)).toBe('launch.selected');
    expect(resolveKey(enter, 'windows', tunes)).toBe('library.place');
  });

  it('means nothing by the shell keys while typing, or with settings or a menu open', () => {
    const presses = [
      input({ code: 'Space', key: ' ' }),
      input({ code: 'F8', key: 'F8' }),
      input({ code: 'Digit9', ctrlKey: true }),
      input({ code: 'Digit5', altKey: true }),
      input({ code: 'KeyZ', ctrlKey: true }),
      input({ code: 'KeyY', ctrlKey: true }),
    ];
    for (const press of presses) {
      expect(resolveKey(press, 'windows', shell), press.code).not.toBeNull();
      for (const context of [typing, settings, menu]) {
        expect(resolveKey(press, 'windows', context), press.code).toBeNull();
      }
    }
  });

  it('redoes with Ctrl+Y off macOS, and Shift+Cmd+Z on it', () => {
    const y = { code: 'KeyY' };
    const shiftZ = { code: 'KeyZ', shiftKey: true };
    expect(resolveKey(input({ ...y, ctrlKey: true }), 'windows', shell)).toBe('edit.redo');
    expect(resolveKey(input({ ...shiftZ, ctrlKey: true }), 'windows', shell)).toBeNull();
    expect(resolveKey(input({ ...shiftZ, metaKey: true }), 'mac', shell)).toBe('edit.redo');
    expect(resolveKey(input({ ...y, metaKey: true }), 'mac', shell)).toBeNull();
  });

  it('resets the zoom with Ctrl+Alt+0 anywhere but a text field, and leaves Ctrl+0 to the wait', () => {
    for (const code of ['Digit0', 'Numpad0']) {
      const reset = input({ code, ctrlKey: true, altKey: true });
      expect(resolveKey(reset, 'windows', settings)).toBe('zoom.reset');
      expect(resolveKey(reset, 'windows', menu)).toBe('zoom.reset');
      expect(resolveKey(reset, 'windows', typing)).toBeNull();
    }
    expect(resolveKey(input({ code: 'Digit0', ctrlKey: true }), 'windows', shell)).toBe('wait.off');
  });

  it('takes a replacement key map', () => {
    const map = [{ action: 'view.next', key: 'n', mods: [], when: 'always' }] as const;
    expect(resolveKey(input({ key: 'n' }), 'windows', shell, map)).toBe('view.next');
    expect(resolveKey(input({ key: 'Tab' }), 'windows', shell, map)).toBeNull();
  });
});

describe('keyLabel', () => {
  it('writes the shortcut as each platform does', () => {
    expect(keyLabel('panel.browser.toggle', 'windows')).toBe('Ctrl+Alt+B');
    expect(keyLabel('panel.browser.toggle', 'linux')).toBe('Ctrl+Alt+B');
    expect(keyLabel('panel.browser.toggle', 'mac')).toBe('⌥⌘B');
    expect(keyLabel('settings.toggle', 'windows')).toBe('Ctrl+,');
    expect(keyLabel('settings.toggle', 'mac')).toBe('⌘,');
    expect(keyLabel('zoom.reset', 'windows')).toBe('Ctrl+Alt+0');
    expect(keyLabel('view.previous', 'windows')).toBe('Shift+Tab');
    expect(keyLabel('settings.close', 'windows')).toBe('Esc');
    expect(keyLabel('search.focus', 'windows')).toBe('Ctrl+F');
    expect(keyLabel('search.focus', 'mac')).toBe('⌘F');
  });

  it("names the keys, with the platform's own binding and signs", () => {
    const labels: readonly (readonly [ActionId, string, string])[] = [
      ['transport.toggle', 'Space', 'Space'],
      ['launch.selected-now', 'Shift+Enter', '⇧↩'],
      ['edit.delete', 'Del', '⌫'],
      ['grid.menu', 'Menu', 'Menu'],
      ['grid.move-left', 'Ctrl+←', '⌘←'],
      ['edit.redo', 'Ctrl+Y', '⇧⌘Z'],
    ];
    for (const [action, windows, mac] of labels) {
      expect(keyLabel(action, 'windows'), action).toBe(windows);
      expect(keyLabel(action, 'mac'), action).toBe(mac);
    }
  });

  it('is empty for an unbound action', () => {
    expect(keyLabel('view.next', 'windows', [])).toBe('');
  });
});

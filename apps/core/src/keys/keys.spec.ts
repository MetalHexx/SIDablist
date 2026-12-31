import { describe, expect, it } from 'vitest';
import { keyLabel } from './key-label.js';
import type { KeyContext, KeyInput } from './key-types.js';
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
const shell: KeyContext = { typing: false, settingsOpen: false };
const settings: KeyContext = { typing: false, settingsOpen: true };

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
      expect(resolveKey(input({ code: 'Digit0', ...ctrl }), platform, shell)).toBe('zoom.reset');
      expect(resolveKey(input({ code: 'Numpad0', ...ctrl }), platform, shell)).toBe('zoom.reset');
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
    expect(
      resolveKey(input({ key: 'Tab' }), 'windows', { typing: true, settingsOpen: false }),
    ).toBeNull();
    expect(resolveKey(input({ key: 'Tab' }), 'windows', settings)).toBeNull();
    expect(
      resolveKey(input({ key: ',', ctrlKey: true }), 'windows', {
        typing: true,
        settingsOpen: true,
      }),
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
    expect(resolveKey(find, 'windows', { typing: true, settingsOpen: false })).toBe('search.focus');
    expect(resolveKey(find, 'windows', settings)).toBeNull();
    expect(resolveKey(input({ code: 'KeyF', metaKey: true }), 'mac', shell)).toBe('search.focus');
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
    expect(keyLabel('zoom.reset', 'windows')).toBe('Ctrl+0');
    expect(keyLabel('view.previous', 'windows')).toBe('Shift+Tab');
    expect(keyLabel('settings.close', 'windows')).toBe('Esc');
    expect(keyLabel('search.focus', 'windows')).toBe('Ctrl+F');
    expect(keyLabel('search.focus', 'mac')).toBe('⌘F');
  });

  it('is empty for an unbound action', () => {
    expect(keyLabel('view.next', 'windows', [])).toBe('');
  });
});

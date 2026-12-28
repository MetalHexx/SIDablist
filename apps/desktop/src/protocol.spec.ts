import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import type { WebContents } from 'electron';
import { describe, expect, it } from 'vitest';
import {
  CONTENT_SECURITY_POLICY,
  contentTypeFor,
  guardContents,
  isOwnOrigin,
  resolveAppFile,
} from './protocol.js';

const root = resolve('ui-dist');

describe('resolveAppFile', () => {
  it('serves files inside the folder, and the entry page for the root', () => {
    expect(resolveAppFile(root, 'app://live-sid/index.html')).toBe(resolve(root, 'index.html'));
    expect(resolveAppFile(root, 'app://live-sid/assets/app-1a2b.js')).toBe(
      resolve(root, 'assets', 'app-1a2b.js'),
    );
    expect(resolveAppFile(root, 'app://live-sid/')).toBe(resolve(root, 'index.html'));
    expect(resolveAppFile(root, 'app://live-sid/a%20b.css')).toBe(resolve(root, 'a b.css'));
  });

  it.each([
    ['a parent segment', 'app://live-sid/../secret'],
    ['an encoded parent segment', 'app://live-sid/%2e%2e/secret'],
    ['an encoded separator after a parent segment', 'app://live-sid/..%2fsecret'],
    ['a nested climb', 'app://live-sid/assets/..%2f..%2fsecret'],
    ['a backslash climb', 'app://live-sid/..%5csecret'],
    ['an absolute path', 'app://live-sid//etc/passwd'],
    ['a drive path', 'app://live-sid/C:/Windows/win.ini'],
    ['an encoded drive path', 'app://live-sid/C%3A/Windows/win.ini'],
    ['a NUL byte', 'app://live-sid/index.html%00.js'],
    ['a malformed escape', 'app://live-sid/%E0%A4%A'],
    ['another host', 'app://elsewhere/index.html'],
    ['another scheme', 'https://live-sid/index.html'],
    ['not a URL', 'index.html'],
  ])('refuses %s', (_name, url) => {
    expect(resolveAppFile(root, url)).toBeNull();
  });
});

describe('isOwnOrigin', () => {
  it('accepts the app origin, and the development server only when there is one', () => {
    expect(isOwnOrigin('app://live-sid/index.html#x', null)).toBe(true);
    expect(isOwnOrigin('http://localhost:5173/', null)).toBe(false);
    expect(isOwnOrigin('http://localhost:5173/page', 'http://localhost:5173')).toBe(true);
    expect(isOwnOrigin('http://localhost:5174/', 'http://localhost:5173')).toBe(false);
  });

  it('refuses everything else', () => {
    for (const url of [
      'https://example.com',
      'file:///c:/x',
      'app://other/',
      'about:blank',
      '??',
    ]) {
      expect(isOwnOrigin(url, 'http://localhost:5173')).toBe(false);
    }
  });
});

describe('guardContents', () => {
  const foreign = 'https://live-sid.invalid/';

  /** A guarded stand-in for a `WebContents`: an emitter that keeps the window-open handler. */
  function guarded(devServerUrl: string | null) {
    let openHandler: (() => unknown) | undefined;
    const contents = Object.assign(new EventEmitter(), {
      setWindowOpenHandler(handler: () => unknown) {
        openHandler = handler;
      },
    });
    const logged: string[] = [];
    guardContents(contents as unknown as WebContents, devServerUrl, (line) => logged.push(line));
    return {
      logged,
      openWindow: () => openHandler?.(),
      /** Emits a navigation event as Electron does, and says whether it was prevented. */
      prevents(name: string, url: string): boolean {
        let prevented = false;
        contents.emit(name, {
          url,
          preventDefault: () => {
            prevented = true;
          },
        });
        return prevented;
      },
    };
  }

  it.each(['will-navigate', 'will-frame-navigate', 'will-redirect'])(
    'holds %s to the app origin',
    (name) => {
      const contents = guarded(null);
      expect(contents.prevents(name, foreign)).toBe(true);
      expect(contents.prevents(name, 'app://live-sid/index.html')).toBe(false);
      expect(contents.logged).toEqual([`blocked navigation to ${foreign}`]);
    },
  );

  it.each(['will-navigate', 'will-frame-navigate', 'will-redirect'])(
    'lets %s reach the development server when there is one',
    (name) => {
      const contents = guarded('http://localhost:5173');
      expect(contents.prevents(name, 'http://localhost:5173/page')).toBe(false);
      expect(contents.prevents(name, foreign)).toBe(true);
    },
  );

  it('denies every new window', () => {
    expect(guarded(null).openWindow()).toEqual({ action: 'deny' });
  });
});

describe('contentTypeFor', () => {
  it('types the web assets a build emits, and leaves other files to the file system', () => {
    expect(contentTypeFor('a/index.html')).toMatch(/^text\/html/);
    expect(contentTypeFor('x.JS')).toMatch(/^text\/javascript/);
    expect(contentTypeFor('x.woff2')).toBe('font/woff2');
    expect(contentTypeFor('x.unknown')).toBeNull();
    expect(contentTypeFor('noext')).toBeNull();
  });
});

describe('CONTENT_SECURITY_POLICY', () => {
  const directives = new Map(
    CONTENT_SECURITY_POLICY.split('; ').map((d) => [d.split(' ')[0], d.split(' ').slice(1)]),
  );

  it('allows scripts and styles from the app alone, with no inline or eval', () => {
    expect(directives.get('script-src')).toEqual(["'self'"]);
    expect(directives.get('style-src')).toEqual(["'self'"]);
    expect(CONTENT_SECURITY_POLICY).not.toMatch(/unsafe/);
  });

  it('closes plugins, base URLs, forms and framing', () => {
    expect(directives.get('object-src')).toEqual(["'none'"]);
    expect(directives.get('base-uri')).toEqual(["'none'"]);
    expect(directives.get('form-action')).toEqual(["'none'"]);
    expect(directives.get('frame-ancestors')).toEqual(["'none'"]);
    expect(directives.get('default-src')).toEqual(["'self'"]);
  });
});

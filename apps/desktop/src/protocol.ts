import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { WebContents } from 'electron';

export const APP_SCHEME = 'app';
export const APP_HOST = 'live-sid';
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
export const APP_ENTRY_URL = `${APP_ORIGIN}/index.html`;

/** Sent with every `app://` response: the page runs only what the build put in its own folder. */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

/** A `..` path segment. */
const CLIMB = /(?:^|[/\\])\.\.(?:[/\\]|$)/;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.wasm': 'application/wasm',
};

function decode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/** The content type for a file name, or null to leave the type the file system gave. */
export function contentTypeFor(file: string): string | null {
  const dot = file.lastIndexOf('.');
  return dot < 0 ? null : (CONTENT_TYPES[file.slice(dot).toLowerCase()] ?? null);
}

/**
 * The file an `app://` URL names inside `root`, or null when it names anything else: another host,
 * a path that climbs out of the folder, an absolute path or a drive. A bare `/` is the entry page.
 */
export function resolveAppFile(root: string, url: string): string | null {
  // URL parsing quietly collapses `..`; a request that carries one is refused instead.
  const decoded = decode(url);
  if (decoded === null) return null;
  if (CLIMB.test(decoded) || decoded.includes('\0') || decoded.includes('\\')) return null;

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== `${APP_SCHEME}:` || parsed.host !== APP_HOST) return null;

  const base = resolve(root);
  const path = decode(parsed.pathname);
  if (path === null) return null;
  const requested = path.slice(1);
  if (requested === '') return resolve(base, 'index.html');
  if (isAbsolute(requested) || /^[a-z]:/i.test(requested)) return null;

  const file = resolve(base, requested);
  const inside = relative(base, file);
  if (inside === '' || inside === '..' || inside.startsWith(`..${sep}`) || isAbsolute(inside)) {
    return null;
  }
  return file;
}

/** Whether a navigation target is the app's own: the `app://` origin, or the development server's. */
export function isOwnOrigin(url: string, devServerUrl: string | null): boolean {
  let origin: string;
  try {
    const parsed = new URL(url);
    origin =
      parsed.protocol === `${APP_SCHEME}:` ? `${APP_SCHEME}://${parsed.host}` : parsed.origin;
  } catch {
    return false;
  }
  if (origin === APP_ORIGIN) return true;
  if (devServerUrl === null) return false;
  try {
    return origin === new URL(devServerUrl).origin;
  } catch {
    return false;
  }
}

/**
 * Keeps one `WebContents` on its own origin and lets it open no windows. `will-navigate` is the
 * page leaving, `will-frame-navigate` any of its frames, and `will-redirect` a server sending an
 * allowed navigation elsewhere.
 */
export function guardContents(
  contents: WebContents,
  devServerUrl: string | null,
  log: (message: string) => void,
): void {
  const refuseForeign = (event: { readonly url: string; preventDefault(): void }): void => {
    if (isOwnOrigin(event.url, devServerUrl)) return;
    event.preventDefault();
    log(`blocked navigation to ${event.url}`);
  };
  contents.on('will-navigate', refuseForeign);
  contents.on('will-frame-navigate', refuseForeign);
  contents.on('will-redirect', refuseForeign);
  contents.setWindowOpenHandler(() => ({ action: 'deny' }));
}

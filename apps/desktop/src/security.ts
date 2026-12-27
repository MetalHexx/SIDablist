import { pathToFileURL } from 'node:url';
import { existsSync, statSync } from 'node:fs';
import { app, net, protocol, session, type WebContents } from 'electron';
import { mainError } from './log.js';
import {
  APP_SCHEME,
  CONTENT_SECURITY_POLICY,
  contentTypeFor,
  isOwnOrigin,
  resolveAppFile,
} from './protocol.js';

/** Registers `app://` as a standard, secure scheme. It must run before `ready`. */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
  ]);
}

/**
 * Serves `app://live-sid/...` from `uiRoot` and nothing else. With no `uiRoot` (the UI is not
 * installed) every request is a 404.
 */
export function serveAppProtocol(uiRoot: string | null): void {
  protocol.handle(APP_SCHEME, async (request) => {
    const file = uiRoot === null ? null : resolveAppFile(uiRoot, request.url);
    if (file === null || !existsSync(file) || !statSync(file).isFile()) {
      return new Response('Not found', { status: 404 });
    }
    const upstream = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(upstream.headers);
    const type = contentTypeFor(file);
    if (type !== null) headers.set('Content-Type', type);
    headers.set('Content-Security-Policy', CONTENT_SECURITY_POLICY);
    return new Response(upstream.body, { status: upstream.status, headers });
  });
}

/** Refuses every permission, MIDI and MIDI sysex included: only the playback process touches MIDI. */
export function refusePermissions(): void {
  const { defaultSession } = session;
  defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  defaultSession.setPermissionCheckHandler(() => false);
}

/** Keeps a page on its own origin and opens no windows. Applies to every `WebContents`, now and later. */
export function guardNavigation(devServerUrl: string | null): void {
  const guard = (contents: WebContents): void => {
    contents.on('will-navigate', (event, url) => {
      if (!isOwnOrigin(url, devServerUrl)) {
        event.preventDefault();
        mainError(`blocked navigation to ${url}`);
      }
    });
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
  };
  app.on('web-contents-created', (_event, contents) => guard(contents));
}

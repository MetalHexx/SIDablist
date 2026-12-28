import { Menu, app } from 'electron';
import type { ActionId } from '@live-sid/core';
import { APP_NAME } from './window.js';

/**
 * Windows and Linux have no menu bar: the page owns every command. macOS gets the minimum its
 * conventions need, an app menu and an Edit menu so text fields work.
 */
export function installMenu(sendAction: (action: ActionId) => void): void {
  app.setAboutPanelOptions({ applicationName: APP_NAME });
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      {
        label: APP_NAME,
        submenu: [
          { role: 'about', label: `About ${APP_NAME}` },
          { type: 'separator' },
          {
            label: 'Settings…',
            accelerator: 'Cmd+,',
            // The page's key map is the one handler of the shortcut; the menu only shows it.
            registerAccelerator: false,
            click: () => sendAction('settings.toggle'),
          },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { type: 'separator' },
          { role: 'quit' },
        ],
      },
      {
        label: 'Edit',
        submenu: [
          { role: 'undo' },
          { role: 'redo' },
          { type: 'separator' },
          { role: 'cut' },
          { role: 'copy' },
          { role: 'paste' },
          { role: 'selectAll' },
        ],
      },
    ]),
  );
}

import { watch } from 'node:fs';
import { mainError, mainLog } from './log.js';
import type { Utility } from './processes.js';
import { STORAGE_STOP_TIMEOUT_MS } from './timeouts.js';

/** Build output lands as a burst of files: restart once it has been quiet this long. */
export const RELOAD_DEBOUNCE_MS = 300;

/**
 * How long the old playback process gets to shut down before it is killed. Storage gets the limit
 * main gives it, so a rebuild during a removal cannot cut off the saves it holds.
 */
export const SHUTDOWN_TIMEOUT_MS = 1000;

/**
 * Development only. Re-forks `utility` when its build output changes. `restart` runs the fork
 * listeners, so main hands the page a new channel and core swaps its link and re-sends its
 * devices: the renderer is never reloaded. Returns a function that stops watching.
 */
export function watchForReload(
  utility: Pick<Utility, 'name' | 'restart'>,
  dir: string,
): () => void {
  let timer: NodeJS.Timeout | null = null;
  let restarting = false;
  let again = false;

  const reload = (): void => {
    if (restarting) {
      again = true;
      return;
    }
    restarting = true;
    mainLog(`${utility.name} changed on disk`);
    const timeoutMs = utility.name === 'storage' ? STORAGE_STOP_TIMEOUT_MS : SHUTDOWN_TIMEOUT_MS;
    utility
      .restart(timeoutMs)
      .catch((error: unknown) => mainError(`could not restart ${utility.name}: ${String(error)}`))
      .finally(() => {
        restarting = false;
        if (again) {
          again = false;
          schedule();
        }
      });
  };

  const schedule = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      reload();
    }, RELOAD_DEBOUNCE_MS);
  };

  const watcher = watch(dir, { recursive: true }, (_event, file) => {
    if (typeof file === 'string' && file.endsWith('.tsbuildinfo')) return;
    schedule();
  });
  watcher.on('error', (error) => mainError(`watching ${dir} failed: ${String(error)}`));

  return () => {
    if (timer !== null) clearTimeout(timer);
    watcher.close();
  };
}

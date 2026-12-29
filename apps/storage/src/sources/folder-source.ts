import { statSync, watch as watchTree, type FSWatcher } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { isAbsolute, join, sep } from 'node:path';
import type { SourceId } from '@live-sid/core';
import { isSidPath, type Source, type SourceChange, type SourceFile } from './source.js';
import { PathEscapesRootError, resolveWithinRoot } from './within-root.js';

export interface FolderSourceOptions {
  readonly id: SourceId;
  readonly root: string;
  /** Quiet time before a burst of file events is reported as one batch. Default 500. */
  readonly debounceMs?: number;
  /** How often a watch checks that the root is still the folder it started on. Default 2000. */
  readonly rootCheckMs?: number;
}

const DEFAULT_DEBOUNCE_MS = 500;
const DEFAULT_ROOT_CHECK_MS = 2000;
const STAT_BATCH = 250;

function isMissing(error: unknown): boolean {
  const code = (error as { code?: unknown } | null)?.code;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

async function statFile(root: string, path: string): Promise<SourceFile | null> {
  try {
    const info = await stat(join(root, path));
    return info.isFile() ? { path, size: info.size, modifiedMs: Math.floor(info.mtimeMs) } : null;
  } catch (error) {
    // A file that vanished or cannot be read while we walk is not there as far as the walk goes.
    if (isMissing(error) || (error as { code?: unknown } | null)?.code === 'EACCES') return null;
    throw error;
  }
}

/**
 * A `Source` over a directory on this machine. Symlinks are never followed when walking, and a path
 * that reaches outside the root is refused when read.
 */
export function createFolderSource(options: FolderSourceOptions): Source {
  const { id, root } = options;
  const debounceMs = options.debounceMs ?? DEFAULT_DEBOUNCE_MS;
  const rootCheckMs = options.rootCheckMs ?? DEFAULT_ROOT_CHECK_MS;

  async function classify(path: string, renamed: boolean): Promise<SourceChange | null> {
    const sid = isSidPath(path);
    let isFile = false;
    let isDirectory = false;
    try {
      const info = await stat(join(root, path));
      isFile = info.isFile();
      isDirectory = info.isDirectory();
    } catch (error) {
      if (isMissing(error)) return { kind: 'removed', path };
      // Unknown trouble reading a .sid: let the collection look again and decide.
      return sid ? { kind: 'changed', path } : null;
    }
    if (sid) return isFile ? { kind: renamed ? 'added' : 'changed', path } : null;
    return isDirectory && renamed ? { kind: 'added', path } : null;
  }

  return {
    id,
    kind: 'folder',
    root,

    async available() {
      try {
        return (await stat(root)).isDirectory();
      } catch {
        return false;
      }
    },

    async list(visit) {
      const stopped = (): boolean => visit.stopped?.() === true;
      const report = async (paths: readonly string[]): Promise<void> => {
        const stats = await Promise.all(paths.map((path) => statFile(root, path)));
        const batch = stats.filter((file): file is SourceFile => file !== null);
        if (batch.length > 0) visit.files(batch);
      };
      /** Found and not yet statted. */
      const sidPaths: string[] = [];
      const queue = [''];
      // Folders are appended as they are found; an array iterator visits what is added mid-loop.
      for (const dir of queue) {
        if (stopped()) return;
        let entries;
        try {
          entries = await readdir(join(root, dir), { withFileTypes: true });
        } catch (error) {
          if (dir === '') throw error;
          continue;
        }
        entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
        for (const entry of entries) {
          const path = dir === '' ? entry.name : `${dir}/${entry.name}`;
          if (entry.isDirectory()) {
            visit.folder(path);
            queue.push(path);
          } else if (entry.isFile() && isSidPath(entry.name)) {
            sidPaths.push(path);
          }
        }
        while (sidPaths.length >= STAT_BATCH && !stopped()) {
          await report(sidPaths.splice(0, STAT_BATCH));
        }
      }
      if (sidPaths.length > 0 && !stopped()) await report(sidPaths);
    },

    async stat(path) {
      if (!isSidPath(path)) return null;
      try {
        const info = await stat(await resolveWithinRoot(root, path));
        return info.isFile()
          ? { path, size: info.size, modifiedMs: Math.floor(info.mtimeMs) }
          : null;
      } catch (error) {
        if (error instanceof PathEscapesRootError || isMissing(error)) return null;
        throw error;
      }
    },

    async read(path) {
      return readFile(await resolveWithinRoot(root, path));
    },

    watch(onChanges, onError) {
      let stopped = false;
      let debounce: NodeJS.Timeout | undefined;
      let watcher: FSWatcher | undefined;
      let flushing: Promise<void> = Promise.resolve();
      const pending = new Map<string, { renamed: boolean }>();

      const rootCheck = setInterval(() => void checkRoot(), rootCheckMs);
      rootCheck.unref();

      const stop = (): void => {
        if (stopped) return;
        stopped = true;
        clearTimeout(debounce);
        clearInterval(rootCheck);
        watcher?.close();
        pending.clear();
      };
      const fail = (error: unknown): void => {
        if (stopped) return;
        stop();
        onError(error);
      };

      let identity: { readonly ino: bigint; readonly dev: bigint };
      try {
        const first = statSync(root, { bigint: true });
        identity = { ino: first.ino, dev: first.dev };
        watcher = watchTree(root, { recursive: true }, (event, filename) => {
          if (stopped) return;
          if (filename === null) {
            fail(new Error('the watcher reported a change without a path'));
            return;
          }
          // Windows reports a deleted root by its own absolute path, over and over.
          if (isAbsolute(filename)) {
            void checkRoot();
            return;
          }
          const path = sep === '/' ? filename : filename.split(sep).join('/');
          if (path === '..' || path.startsWith('../')) return;
          const entry = pending.get(path) ?? { renamed: false };
          if (event === 'rename') entry.renamed = true;
          pending.set(path, entry);
          clearTimeout(debounce);
          debounce = setTimeout(flush, debounceMs);
        });
        watcher.on('error', fail);
      } catch (error) {
        setImmediate(() => fail(error));
        return stop;
      }

      // A renamed or replaced root keeps its watcher on the old directory without any event, so
      // compare identities as well as presence.
      async function rootChanged(): Promise<boolean> {
        try {
          const now = await stat(root, { bigint: true });
          return !now.isDirectory() || now.ino !== identity.ino || now.dev !== identity.dev;
        } catch (error) {
          return isMissing(error);
        }
      }
      async function checkRoot(): Promise<void> {
        if (!stopped && (await rootChanged())) {
          fail(new Error(`${root} is gone or is no longer the folder being watched`));
        }
      }

      function flush(): void {
        const batch = [...pending];
        pending.clear();
        flushing = flushing
          .then(async () => {
            // Events from a root that moved away would stat as missing files: report the root, not them.
            if (stopped) return;
            if (await rootChanged()) return checkRoot();
            const changes: SourceChange[] = [];
            for (let from = 0; from < batch.length && !stopped; from += STAT_BATCH) {
              const slice = batch.slice(from, from + STAT_BATCH);
              const found = await Promise.all(
                slice.map(([path, { renamed }]) => classify(path, renamed)),
              );
              for (const change of found) if (change) changes.push(change);
            }
            if (!stopped && changes.length > 0) onChanges(changes);
          })
          .catch(fail);
      }

      return stop;
    },
  };
}

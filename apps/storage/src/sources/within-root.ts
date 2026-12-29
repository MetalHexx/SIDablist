import { realpath } from 'node:fs/promises';
import { isAbsolute, relative, resolve } from 'node:path';

/** A path that would reach outside the root: `..`, an absolute path, or a symlink pointing out. */
export class PathEscapesRootError extends Error {
  constructor(readonly requested: string) {
    super(`${requested} is outside the source's root`);
    this.name = 'PathEscapesRootError';
  }
}

function isInside(root: string, candidate: string): boolean {
  const from = relative(root, candidate);
  return from !== '..' && !from.startsWith('..\\') && !from.startsWith('../') && !isAbsolute(from);
}

/**
 * Resolves `requested` (relative to `root`) to the real path of an existing file or folder, and
 * refuses anything that lands outside the root's real path once symlinks are followed. Rejects with
 * `PathEscapesRootError` for an escape and with the file system's own error (`ENOENT`) when the
 * target does not exist.
 */
export async function resolveWithinRoot(root: string, requested: string): Promise<string> {
  if (requested.includes('\0') || isAbsolute(requested)) {
    throw new PathEscapesRootError(requested);
  }
  const realRoot = await realpath(root);
  const joined = resolve(realRoot, requested);
  if (!isInside(realRoot, joined)) throw new PathEscapesRootError(requested);
  const real = await realpath(joined);
  if (!isInside(realRoot, real)) throw new PathEscapesRootError(requested);
  return real;
}

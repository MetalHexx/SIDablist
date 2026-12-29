import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PathEscapesRootError, resolveWithinRoot } from './within-root.js';

let dir: string;
let root: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-within-'));
  root = join(dir, 'root');
  mkdirSync(join(root, 'a'), { recursive: true });
  writeFileSync(join(root, 'a', 'tune.sid'), 'x');
  writeFileSync(join(root, 'b.sid'), 'x');
  writeFileSync(join(dir, 'secret.sid'), 'x');
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('resolveWithinRoot', () => {
  it('resolves a path beneath the root, and a ".." that stays inside it', async () => {
    const real = realpathSync(root);
    expect(await resolveWithinRoot(root, 'a/tune.sid')).toBe(join(real, 'a', 'tune.sid'));
    expect(await resolveWithinRoot(root, 'a/../b.sid')).toBe(join(real, 'b.sid'));
  });

  it.each(['../secret.sid', 'a/../../secret.sid', '..', 'a/../..'])('refuses %s', async (path) => {
    await expect(resolveWithinRoot(root, path)).rejects.toBeInstanceOf(PathEscapesRootError);
  });

  it('refuses an absolute path, even one that points inside the root', async () => {
    await expect(resolveWithinRoot(root, join(dir, 'secret.sid'))).rejects.toBeInstanceOf(
      PathEscapesRootError,
    );
    await expect(resolveWithinRoot(root, join(root, 'b.sid'))).rejects.toBeInstanceOf(
      PathEscapesRootError,
    );
  });

  it('refuses a symlink that leaves the root, whether to a folder or a file', async () => {
    // A junction needs no privilege on Windows; elsewhere it is a plain symlink.
    symlinkSync(dir, join(root, 'out'), 'junction');
    symlinkSync(join(dir, 'secret.sid'), join(root, 'file.sid'), 'file');
    await expect(resolveWithinRoot(root, 'out/secret.sid')).rejects.toBeInstanceOf(
      PathEscapesRootError,
    );
    await expect(resolveWithinRoot(root, 'file.sid')).rejects.toBeInstanceOf(PathEscapesRootError);
  });

  it('lets a missing file through as the file system error', async () => {
    await expect(resolveWithinRoot(root, 'a/missing.sid')).rejects.toMatchObject({
      code: 'ENOENT',
    });
  });
});

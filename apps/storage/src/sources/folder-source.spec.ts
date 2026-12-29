import {
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFolderSource } from './folder-source.js';
import type { Source, SourceChange, SourceFile } from './source.js';
import { PathEscapesRootError } from './within-root.js';

let dir: string;
let root: string;
const stops: (() => void)[] = [];
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-folder-source-'));
  root = join(dir, 'root');
  mkdirSync(root);
});
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function put(relative: string, content = 'x', base = root): void {
  mkdirSync(dirname(join(base, relative)), { recursive: true });
  writeFileSync(join(base, relative), content);
}

const make = (): Source => createFolderSource({ id: 's1', root, debounceMs: 30, rootCheckMs: 40 });

async function walk(source: Source): Promise<{ folders: string[]; files: SourceFile[][] }> {
  const folders: string[] = [];
  const files: SourceFile[][] = [];
  await source.list({
    folder: (path) => folders.push(path),
    files: (batch) => files.push([...batch]),
  });
  return { folders, files };
}

describe('list', () => {
  it('visits every folder, then every .sid in any case, and nothing else', async () => {
    put('a.sid', 'abc');
    put('B.SID');
    put('notes.txt');
    put('sub/c.Sid');
    put('sub/deeper/d.sid');
    put('empty/readme.md');
    const { folders, files } = await walk(make());
    expect(folders.sort()).toEqual(['empty', 'sub', 'sub/deeper']);
    expect(
      files
        .flat()
        .map((f) => f.path)
        .sort(),
    ).toEqual(['B.SID', 'a.sid', 'sub/c.Sid', 'sub/deeper/d.sid']);
    expect(files.flat().find((f) => f.path === 'a.sid')).toMatchObject({ size: 3 });
    expect(Number.isInteger(files.flat()[0]!.modifiedMs)).toBe(true);
  });

  it('reports a big tree in batches, all of it', async () => {
    for (let i = 0; i < 600; i++) put(`d${i % 7}/t${i}.sid`);
    const { files } = await walk(make());
    expect(files.length).toBeGreaterThan(1);
    expect(files.flat()).toHaveLength(600);
  });

  /** A full batch of files in `a`, and one more file at the bottom of a chain of folders beside it. */
  function putBatchAndChain(): void {
    for (let i = 0; i < 260; i++) put(`a/t${i}.sid`);
    put('b/c/d/last.sid');
  }

  it('reports files while it is still walking folders, so a count can climb from the start', async () => {
    putBatchAndChain();
    const seen: string[] = [];
    await make().list({
      folder: (path) => seen.push(path),
      files: (batch) => seen.push(`${batch.length} files`),
    });
    expect(seen).toEqual(['a', 'b', '250 files', 'b/c', 'b/c/d', '11 files']);
  });

  it('walks and reports nothing more once told to stop', async () => {
    putBatchAndChain();
    const seen: string[] = [];
    let enough = false;
    await make().list({
      folder: (path) => seen.push(path),
      files: (batch) => {
        seen.push(`${batch.length} files`);
        enough = true;
      },
      stopped: () => enough,
    });
    expect(seen).toEqual(['a', 'b', '250 files']);
  });

  it('does not follow a link out of the root', async () => {
    const outside = join(dir, 'outside');
    put('leak.sid', 'x', outside);
    symlinkSync(outside, join(root, 'link'), 'junction');
    put('inside.sid');
    const { folders, files } = await walk(make());
    expect(folders).toEqual([]);
    expect(files.flat().map((f) => f.path)).toEqual(['inside.sid']);
  });

  it('rejects when the root cannot be walked', async () => {
    rmSync(root, { recursive: true });
    await expect(walk(make())).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('available, stat and read', () => {
  it('knows whether the root is there', async () => {
    const source = make();
    expect(await source.available()).toBe(true);
    rmSync(root, { recursive: true });
    expect(await source.available()).toBe(false);
  });

  it('stats a SID file and answers null for anything else', async () => {
    put('a/one.sid', 'abcd');
    put('a/two.txt');
    mkdirSync(join(root, 'dir.sid'));
    const source = make();
    expect(await source.stat('a/one.sid')).toMatchObject({ path: 'a/one.sid', size: 4 });
    for (const path of ['a/two.txt', 'a/missing.sid', 'dir.sid', '../outside.sid']) {
      expect(await source.stat(path)).toBeNull();
    }
  });

  it('reads the bytes of a file under the root and refuses a path that escapes it', async () => {
    put('a/one.sid', 'abcd');
    put('secret.sid', 'nope', dir);
    const source = make();
    expect(Buffer.from(await source.read('a/one.sid')).toString()).toBe('abcd');
    await expect(source.read('../secret.sid')).rejects.toBeInstanceOf(PathEscapesRootError);
    await expect(source.read('a/../../secret.sid')).rejects.toBeInstanceOf(PathEscapesRootError);
    await expect(source.read(join(dir, 'secret.sid'))).rejects.toBeInstanceOf(PathEscapesRootError);
  });
});

describe('watch', () => {
  function watching(source: Source) {
    const batches: (readonly SourceChange[])[] = [];
    const errors: unknown[] = [];
    stops.push(
      source.watch!(
        (changes) => batches.push(changes),
        (error) => errors.push(error),
      ),
    );
    const all = (): SourceChange[] => batches.flat();
    return { batches, errors, all };
  }

  it('reports a burst of file events as one batch, with each file as it ended up', async () => {
    put('edit.sid');
    put('gone.sid');
    put('keep.txt');
    const { batches, all } = watching(make());
    put('new/added.sid');
    put('edit.sid', 'changed');
    unlinkSync(join(root, 'gone.sid'));
    put('keep.txt', 'changed too');
    await vi.waitFor(() => expect(all().length).toBeGreaterThanOrEqual(3), { timeout: 5000 });
    expect(batches).toHaveLength(1);
    const byPath = new Map(all().map((c) => [c.path, c.kind]));
    expect(byPath.get('new/added.sid')).toBe('added');
    expect(byPath.get('new')).toBe('added');
    expect(byPath.get('gone.sid')).toBe('removed');
    expect(byPath.get('edit.sid')).toMatch(/added|changed/);
    expect(byPath.has('keep.txt')).toBe(false);
  });

  it('reports a folder moved away as removed', async () => {
    put('album/one.sid');
    const { all } = watching(make());
    renameSync(join(root, 'album'), join(dir, 'album'));
    await vi.waitFor(() => expect(all()).toContainEqual({ kind: 'removed', path: 'album' }), {
      timeout: 5000,
    });
  });

  it('errors when the root is renamed away, though the watcher saw nothing', async () => {
    const { errors } = watching(make());
    renameSync(root, join(dir, 'away'));
    await vi.waitFor(() => expect(errors).toHaveLength(1), { timeout: 5000 });
  });

  it('reports the root gone, not its files missing, when events arrive from a moved root', async () => {
    put('a.sid');
    // The interval check is out of the way: only the check before reporting can catch this.
    const { batches, errors } = watching(
      createFolderSource({ id: 's1', root, debounceMs: 30, rootCheckMs: 600_000 }),
    );
    const away = join(dir, 'away');
    renameSync(root, away);
    put('a.sid', 'changed', away);
    await vi.waitFor(() => expect(errors).toHaveLength(1), { timeout: 5000 });
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(batches).toEqual([]);
  });

  it('errors when a different folder takes the root place', async () => {
    const { errors } = watching(make());
    renameSync(root, join(dir, 'away'));
    mkdirSync(root);
    await vi.waitFor(() => expect(errors).toHaveLength(1), { timeout: 5000 });
  });

  it('errors for a root that does not exist', async () => {
    rmSync(root, { recursive: true });
    const { errors } = watching(make());
    await vi.waitFor(() => expect(errors).toHaveLength(1), { timeout: 5000 });
  });

  it('stops reporting once stopped', async () => {
    const source = make();
    const batches: unknown[] = [];
    const stop = source.watch!(
      (changes) => batches.push(changes),
      () => undefined,
    );
    stop();
    put('late.sid');
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(batches).toEqual([]);
  });
});

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findRootAbove, findRootsBeneath } from './detect.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-detect-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

const touch = (...parts: string[]): void => {
  const file = join(dir, ...parts);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, 'x');
};

/** Lays out an HVSC root at `at`, with the documents and one section. */
function hvscAt(...at: string[]): void {
  touch(...at, 'DOCUMENTS', 'STIL.txt');
  touch(...at, 'DOCUMENTS', 'Songlengths.md5');
  touch(...at, 'DOCUMENTS', 'HVSC.txt');
  touch(...at, 'MUSICIANS', 'B', 'Somebody', 'a.sid');
}

/** The folders a walk of `dir` would visit. */
const walked = (...folders: string[]): Set<string> =>
  new Set(
    folders.flatMap((folder) => {
      const parts = folder.split('/');
      return parts.map((_, index) => parts.slice(0, index + 1).join('/'));
    }),
  );

describe('findRootsBeneath', () => {
  it('finds HVSC when the added folder is its parent, at any depth', async () => {
    hvscAt('some', 'where', 'C64Music');
    const roots = await findRootsBeneath(
      dir,
      walked('some/where/C64Music/DOCUMENTS', 'some/where/C64Music/MUSICIANS/B/Somebody'),
    );
    expect(roots).toMatchObject([
      { dir: join(dir, 'some', 'where', 'C64Music'), strip: 'some/where/C64Music', add: '' },
    ]);
    expect(roots[0]!.releaseFile).toBe(
      join(dir, 'some', 'where', 'C64Music', 'DOCUMENTS', 'HVSC.txt'),
    );
  });

  it('finds HVSC when the added folder is HVSC itself', async () => {
    hvscAt();
    const roots = await findRootsBeneath(dir, walked('DOCUMENTS', 'MUSICIANS/B/Somebody'));
    expect(roots).toMatchObject([{ dir, strip: '', add: '' }]);
  });

  it('does not take a folder for HVSC by its name', async () => {
    touch('C64Music', 'DEMOS', 'a.sid');
    touch('C64Music', 'GAMES', 'b.sid');
    expect(await findRootsBeneath(dir, walked('C64Music/DEMOS', 'C64Music/GAMES'))).toEqual([]);
  });

  it('needs a section as well as the documents, and both documents', async () => {
    touch('lonely', 'DOCUMENTS', 'STIL.txt');
    touch('lonely', 'DOCUMENTS', 'Songlengths.md5');
    touch('half', 'DOCUMENTS', 'STIL.txt');
    touch('half', 'GAMES', 'a.sid');
    expect(
      await findRootsBeneath(dir, walked('lonely/DOCUMENTS', 'half/DOCUMENTS', 'half/GAMES')),
    ).toEqual([]);
  });
});

describe('findRootAbove', () => {
  it('finds HVSC from one composer folder inside it, and says where the folder sits', async () => {
    hvscAt('C64Music');
    const root = await findRootAbove(join(dir, 'C64Music', 'MUSICIANS', 'B', 'Somebody'));
    expect(root).toMatchObject({
      dir: join(dir, 'C64Music'),
      strip: '',
      add: 'MUSICIANS/B/Somebody',
    });
  });

  it('finds nothing above a folder outside HVSC', async () => {
    touch('elsewhere', 'a.sid');
    expect(await findRootAbove(join(dir, 'elsewhere'))).toBeNull();
  });
});

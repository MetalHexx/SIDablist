import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFolderSource } from '../sources/folder-source.js';
import type { Source } from '../sources/source.js';
import { openDatabase } from '../store.js';
import { catchUp } from './catch-up.js';
import { createWriteTurns } from './slices.js';
import { createTables, type Tables } from './tables.js';

let dir: string;
let db: DatabaseSync;
let tables: Tables;
let source: Source;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-catch-up-'));
  db = openDatabase(':memory:');
  tables = createTables(db);
  tables.insertSource({
    id: 's1',
    kind: 'folder',
    path: dir,
    name: 'music',
    status: 'reading',
    lastCaughtUp: null,
  });
  source = createFolderSource({ id: 's1', root: dir });
});
afterEach(() => {
  db.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function put(relative: string): void {
  mkdirSync(dirname(join(dir, relative)), { recursive: true });
  writeFileSync(join(dir, relative), 'x');
}

const places = (): string[] => tables.placesAfter('s1', 0, 100).map((place) => place.path);
const run = (from: Source, stopped: () => boolean) =>
  catchUp({
    source: from,
    tables,
    turns: createWriteTurns(),
    stopped,
    onBatch: () => undefined,
  });

describe('a catch-up told to stop', () => {
  it('has the source stop walking', async () => {
    put('a/b/c/one.sid');
    const walked: string[] = [];
    const watched: Source = {
      ...source,
      list: (visit) =>
        source.list({
          ...visit,
          folder: (path) => {
            walked.push(path);
            visit.folder(path);
          },
        }),
    };
    expect(await run(watched, () => walked.length > 0)).toBe('stopped');
    expect(walked).toEqual(['a']);
  });

  it('sweeps nothing, even when it is no longer told to stop by the time the listing ends', async () => {
    put('a/one.sid');
    put('two.sid');
    expect(await run(source, () => false)).toBe('done');
    // A source goes offline and comes back while a slow walk is still running.
    let offline = false;
    const flickering: Source = {
      ...source,
      list: async (visit) => {
        offline = true;
        await source.list(visit);
        offline = false;
      },
    };
    expect(await run(flickering, () => offline)).toBe('stopped');
    expect(places().sort()).toEqual(['a/one.sid', 'two.sid']);
  });
});

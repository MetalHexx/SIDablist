import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openProcessStore } from './seed.js';

let dir: string;
let seedPath: string;
const log = { warn: () => undefined, error: () => undefined };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-seed-'));
  seedPath = join(dir, 'seed.json');
  writeFileSync(
    seedPath,
    JSON.stringify({ settings: { theme: 'seeded' }, devices: [{ id: 'd1' }] }),
  );
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function open(dbName: string, mode: string | undefined) {
  return openProcessStore({ dbPath: join(dir, dbName), mode, seedPath, log });
}

describe('openProcessStore seeding', () => {
  it('seeds a new database in development', () => {
    const store = open('a.db', 'development');
    expect(store.load()).toMatchObject({ settings: { theme: 'seeded' }, devices: [{ id: 'd1' }] });
    store.close();
  });

  it('seeds only once: edits survive a restart', () => {
    open('a.db', 'development').close();
    const again = open('a.db', 'development');
    again.save({ devices: [] });
    again.close();
    const third = open('a.db', 'development');
    expect(third.load().devices).toEqual([]);
    third.close();
  });

  it('does not seed an existing database', () => {
    open('a.db', undefined).close();
    const store = open('a.db', 'development');
    expect(store.load().settings).toBeNull();
    store.close();
  });

  it('does not seed outside development', () => {
    const store = open('b.db', 'production');
    expect(store.load().settings).toBeNull();
    store.close();
  });

  it('opens an empty store when the seed is unreadable', () => {
    writeFileSync(seedPath, '{nope');
    const store = open('c.db', 'development');
    expect(store.load().settings).toBeNull();
    store.close();
  });
});

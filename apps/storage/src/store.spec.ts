import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Device, Layout, Settings, WindowState } from '@live-sid/core';
import { createStore, openDatabase, openStore } from './store.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

const settings = { theme: 'light' } as unknown as Settings;
const layout = { view: 'live' } as unknown as Layout;
const window = { x: 1, y: 2 } as unknown as WindowState;
const device = (id: string) => ({ id, name: id }) as unknown as Device;

function logs() {
  const warnings: string[] = [];
  const errors: string[] = [];
  return {
    warnings,
    errors,
    log: { warn: (m: string) => warnings.push(m), error: (m: string) => errors.push(m) },
  };
}

describe('openStore', () => {
  it('creates the full schema and loads nothing from an empty file', () => {
    const path = join(dir, 'a.db');
    openStore(path).close();
    const db = new DatabaseSync(path);
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 4 });
    db.close();
    const store = openStore(path);
    expect(store.load()).toEqual({ settings: null, devices: [], layout: null, window: null });
    store.close();
  });

  it('round-trips every record across a reopen, keeping device order', () => {
    const path = join(dir, 'a.db');
    const first = openStore(path);
    first.save({ settings, layout, window, devices: [device('z'), device('a'), device('m')] });
    first.close();
    const second = openStore(path);
    expect(second.load()).toEqual({
      settings,
      layout,
      window,
      devices: [device('z'), device('a'), device('m')],
    });
    second.close();
  });

  it('merges partial patches and replaces the device list wholesale', () => {
    const store = openStore(':memory:');
    store.save({ settings, devices: [device('a'), device('b')] });
    store.save({ layout, devices: [device('c')] });
    expect(store.load()).toEqual({ settings, layout, window: null, devices: [device('c')] });
    store.close();
  });

  it('applies only the migrations a file has not seen', () => {
    const path = join(dir, 'a.db');
    const db = new DatabaseSync(path);
    db.exec('CREATE TABLE records (key TEXT PRIMARY KEY, json TEXT NOT NULL)');
    db.exec(
      'CREATE TABLE devices (id TEXT PRIMARY KEY, position INTEGER NOT NULL, json TEXT NOT NULL)',
    );
    db.exec(`INSERT INTO records VALUES ('settings', '{"theme":"dark"}')`);
    db.exec('PRAGMA user_version = 1');
    db.close();
    const store = openStore(path);
    expect(store.load().settings).toEqual({ theme: 'dark' });
    store.close();
    const migrated = new DatabaseSync(path);
    const tables = migrated
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map((row) => row['name']);
    expect(tables).toEqual(
      expect.arrayContaining(['sources', 'folders', 'places', 'tunes', 'subtunes']),
    );
    expect(migrated.prepare('PRAGMA user_version').get()).toEqual({ user_version: 4 });
    migrated.close();
  });

  it('serves the settings store and other users from one shared connection', () => {
    const db = openDatabase(join(dir, 'a.db'));
    const store = createStore(db);
    db.prepare(
      "INSERT INTO sources (id, kind, path, name, status) VALUES ('s', 'folder', '/x', 'x', 'watching')",
    ).run();
    store.save({ settings, devices: [device('a')] });
    expect(db.prepare('SELECT COUNT(*) AS n FROM sources').get()).toEqual({ n: 1 });
    expect(store.load()).toMatchObject({ settings, devices: [device('a')] });
    store.close();
    expect(db.isOpen).toBe(false);
  });

  it('loads an unparseable row as null with a warning', () => {
    const path = join(dir, 'a.db');
    openStore(path).close();
    const db = new DatabaseSync(path);
    db.exec(`INSERT INTO records VALUES ('settings', '{nope')`);
    db.exec(`INSERT INTO devices VALUES ('a', 0, '{nope')`);
    db.close();
    const { log, warnings } = logs();
    const store = openStore(path, { log });
    expect(store.load()).toMatchObject({ settings: null, devices: [null] });
    expect(warnings.length).toBeGreaterThan(0);
    store.close();
  });

  it('renames a file that is not a database aside and starts afresh', () => {
    const path = join(dir, 'a.db');
    writeFileSync(path, 'this is definitely not a sqlite database, '.repeat(50));
    const { log, errors } = logs();
    const store = openStore(path, { log });
    expect(store.load().settings).toBeNull();
    store.save({ settings });
    expect(store.load().settings).toEqual(settings);
    store.close();
    expect(errors).toHaveLength(1);
    expect(readdirSync(dir).some((f) => /^a\.db\.corrupt-\d+$/.test(f))).toBe(true);
  });

  it('rolls the whole save back when part of it throws', () => {
    const store = openStore(':memory:');
    store.save({ settings, devices: [device('a')] });
    const unserialisable = { n: 1n } as unknown as Layout;
    expect(() =>
      store.save({
        settings: { theme: 'dark' } as unknown as Settings,
        devices: [],
        layout: unserialisable,
      }),
    ).toThrow();
    expect(store.load()).toMatchObject({ settings, devices: [device('a')], layout: null });
    store.save({ layout });
    expect(store.load().layout).toEqual(layout);
    store.close();
  });

  it('closes more than once without complaint', () => {
    const store = openStore(':memory:');
    store.close();
    expect(() => store.close()).not.toThrow();
  });
});

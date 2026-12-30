import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Device, Layout, Settings, WindowState } from '@live-sid/core';
import { MEMBER_NODES, memberBit } from './index/groupings.js';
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

/** Takes the place counts back out, to stand in for a database from before they existed. */
const DROP_PLACE_COUNTS =
  'DROP TRIGGER places_counted_on_insert; DROP TRIGGER places_counted_on_delete; DROP TRIGGER places_counted_on_update; DROP TABLE place_counts';
/** The same for the search index. */
const DROP_SEARCH = 'DROP TABLE search; DROP TABLE search_tunes';

describe('openStore', () => {
  it('creates the full schema and loads nothing from an empty file', () => {
    const path = join(dir, 'a.db');
    openStore(path).close();
    const db = new DatabaseSync(path);
    expect(db.prepare('PRAGMA user_version').get()).toEqual({ user_version: 11 });
    db.close();
    const store = openStore(path);
    expect(store.load()).toEqual({ settings: null, devices: [], layout: null, window: null });
    store.close();
  });

  it('counts places by source and read state as they are added, moved and removed', () => {
    const path = join(dir, 'a.db');
    openStore(path).close();
    const db = new DatabaseSync(path);
    const counts = (): unknown =>
      db
        .prepare(
          'SELECT source, read_state, n FROM place_counts WHERE n > 0 ORDER BY source, read_state',
        )
        .all()
        .map((row) => [row['source'], row['read_state'], row['n']]);
    const add = db.prepare(
      "INSERT INTO places (source, folder, file_name, path, size, modified_ms, read_state) VALUES (?, 1, 'f', ?, 1, 1, ?)",
    );
    add.run('a', 'p1', 'pending');
    add.run('a', 'p2', 'pending');
    add.run('b', 'p1', 'read');
    expect(counts()).toEqual([
      ['a', 'pending', 2],
      ['b', 'read', 1],
    ]);

    db.exec("UPDATE places SET read_state = 'read' WHERE source = 'a' AND path = 'p1'");
    db.exec("UPDATE places SET file_name = 'g' WHERE source = 'a' AND path = 'p2'");
    expect(counts()).toEqual([
      ['a', 'pending', 1],
      ['a', 'read', 1],
      ['b', 'read', 1],
    ]);

    db.exec("DELETE FROM places WHERE source = 'a'");
    expect(counts()).toEqual([['b', 'read', 1]]);

    db.exec(DROP_PLACE_COUNTS);
    db.exec(DROP_SEARCH);
    db.exec('PRAGMA user_version = 7');
    db.close();
    openStore(path).close();
    const again = new DatabaseSync(path);
    expect(again.prepare('SELECT source, read_state, n FROM place_counts').all()).toEqual([
      { source: 'b', read_state: 'read', n: 1 },
    ]);
    again.close();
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
    expect(migrated.prepare('PRAGMA user_version').get()).toEqual({ user_version: 11 });
    migrated.close();
  });

  it('brings an earlier index up: a root node per grouping, a bit per node, the folder of each tune', () => {
    const path = join(dir, 'a.db');
    openStore(path).close();
    // Take the file back to the schema the collection index first had: the single-column sort
    // indexes, no sort-key columns for membership, no roots.
    const db = new DatabaseSync(path);
    const sortColumns = [
      'title',
      'composer',
      'artist',
      'year',
      'group',
      'folder',
      'length',
      'bpm',
      'key',
      'chip',
      'clock',
      'subtunes',
      'sids',
    ];
    for (const name of sortColumns) {
      db.exec(`DROP INDEX tunes_by_${name}; DROP INDEX tunes_by_${name}_desc`);
    }
    db.exec('ALTER TABLE tunes DROP COLUMN sk_members; ALTER TABLE tunes DROP COLUMN sk_folder_id');
    for (const name of sortColumns) db.exec(`CREATE INDEX tunes_by_${name} ON tunes (sk_${name})`);
    db.exec('DELETE FROM index_nodes; DELETE FROM index_members');

    // h1 is in a node of every grouping with buckets, in each of their buckets, and in a composer
    // and a source; h2 is in a composer only. A place of h1 is in folder 11 and a later one in 12.
    const nodes = [
      ...MEMBER_NODES.flatMap(({ grouping, value }) => (value === null ? [] : [[grouping, value]])),
      ['composers', 'a'],
      ['groups', 'b'],
      ['years', '1990'],
      ['covers', 'c'],
      ['sources', 'src'],
    ] as const;
    nodes.forEach(([grouping, value], index) => {
      db.prepare('INSERT INTO index_nodes VALUES (?, ?, 0, ?, ?, 1)').run(
        index + 1,
        grouping,
        value,
        value,
      );
      db.prepare('INSERT INTO index_members VALUES (?, ?, ?)').run(
        index + 1,
        'h1',
        grouping === 'sources' ? 5 : 0,
      );
    });
    db.exec(`INSERT INTO index_members SELECT id, 'h2', 0 FROM index_nodes WHERE value = 'a'`);
    db.exec(`INSERT INTO tunes (sid_hash, readable, title, composer, released) VALUES
      ('h1', 1, 't', 'c', 'r'), ('h2', 1, 't', 'c', 'r'), ('h3', 1, 't', 'c', 'r')`);
    const place = (id: number, hash: string, folder: number, state: string): void => {
      db.prepare(
        "INSERT INTO places (id, source, folder, file_name, path, size, modified_ms, sid_hash, read_state) VALUES (?, 'src', ?, 'f', ?, 1, 1, ?, ?)",
      ).run(id, folder, `p${id}`, hash, state);
    };
    place(5, 'h1', 11, 'read');
    place(6, 'h1', 12, 'read');
    place(7, 'h2', 13, 'pending');
    db.exec(DROP_PLACE_COUNTS);
    db.exec(DROP_SEARCH);
    db.exec('PRAGMA user_version = 5');
    db.close();

    openStore(path).close();
    const check = new DatabaseSync(path);
    const roots = check
      .prepare("SELECT grouping, count FROM index_nodes WHERE parent = -1 AND value = ''")
      .all()
      .map((row) => [row['grouping'], row['count']]);
    expect(roots.sort()).toEqual([
      ['bpm', 1],
      ['chip', 1],
      ['composers', 2],
      ['covers', 1],
      ['groups', 1],
      ['key', 1],
      ['length', 1],
      ['years', 1],
    ]);
    const rootMembers = check
      .prepare(
        `SELECT n.grouping, m.sid_hash FROM index_members m JOIN index_nodes n ON n.id = m.node
         WHERE n.parent = -1 AND n.grouping = 'composers' ORDER BY m.sid_hash`,
      )
      .all()
      .map((row) => row['sid_hash']);
    expect(rootMembers).toEqual(['h1', 'h2']);

    const keys = (hash: string) =>
      check.prepare('SELECT sk_members, sk_folder_id FROM tunes WHERE sid_hash = ?').get(hash);
    // Every bit of MEMBER_NODES: the eight roots and the bucket of each grouping's own.
    expect(keys('h1')).toEqual({ sk_members: 2 ** MEMBER_NODES.length - 1, sk_folder_id: 11 });
    expect(keys('h2')).toEqual({
      sk_members: memberBit('composers', [])!,
      sk_folder_id: null,
    });
    expect(keys('h3')).toEqual({ sk_members: 0, sk_folder_id: null });
    check.close();
  });

  it('gives a blank title sort key the name of the first file read, as the index would', () => {
    const path = join(dir, 'a.db');
    openStore(path).close();
    const db = new DatabaseSync(path);
    db.exec(`INSERT INTO tunes (sid_hash, readable, title, composer, released, sk_title) VALUES
      ('blank', 1, '', '', '', ''), ('titled', 1, 't', '', '', 't'), ('unplaced', 1, '', '', '', ''),
      ('broken', 0, 'Gone.sid', '', '', 'gone.sid')`);
    const place = db.prepare(
      "INSERT INTO places (source, folder, file_name, path, size, modified_ms, sid_hash, read_state) VALUES ('s', 1, ?, ?, 1, 1, ?, ?)",
    );
    place.run('Unread.sid', '0', 'blank', 'pending');
    place.run('Ärger.SID', '1', 'blank', 'read');
    place.run('later.sid', '2', 'blank', 'read');
    place.run('other.sid', '3', 'titled', 'read');
    place.run('Kept.sid', '4', 'broken', 'read');
    db.exec(DROP_SEARCH);
    db.exec('PRAGMA user_version = 8');
    db.close();

    openStore(path).close();
    const check = new DatabaseSync(path);
    expect(check.prepare('SELECT sid_hash, sk_title FROM tunes ORDER BY sid_hash').all()).toEqual([
      { sid_hash: 'blank', sk_title: 'ärger.sid' },
      { sid_hash: 'broken', sk_title: 'kept.sid' },
      { sid_hash: 'titled', sk_title: 't' },
      { sid_hash: 'unplaced', sk_title: '' },
    ]);
    check.close();
  });

  it('takes <?> out of the sort keys already stored, and leaves the rest', () => {
    const path = join(dir, 'a.db');
    openStore(path).close();
    const db = new DatabaseSync(path);
    const tune = db.prepare(
      'INSERT INTO tunes (sid_hash, readable, title, composer, released, start_song, sk_title, sk_composer, sk_artist) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)',
    );
    tune.run('composer', 't', '<?>', '', 1, 't', '<?>', '');
    tune.run('fallback', 't', 'c', '', 2, 't', 'c', '<?>');
    tune.run('kept', 't', 'D. Ritter <?>', '', 1, 't <?>', 'd. ritter <?>', 'z <?>');
    tune.run('nobody', 't', 'c', '', 1, 't', 'c', '<?>');
    tune.run('start', 't', 'c', '', 2, 't', 'c', '<?>');
    tune.run('title', '<?>', 'c', '', 1, '<?>', 'c', '');
    tune.run('unplaced', '<?>', 'c', '', 1, '<?>', 'c', '');
    const cover = db.prepare(
      "INSERT INTO subtune_covers (sid_hash, subtune, position, song, artist) VALUES (?, ?, ?, '', ?)",
    );
    cover.run('fallback', 1, 0, '<?>');
    cover.run('fallback', 2, 0, '<?>');
    cover.run('fallback', 3, 0, 'Third');
    cover.run('nobody', 1, 0, '<?>');
    cover.run('nobody', 2, 0, '');
    cover.run('start', 1, 0, 'First');
    cover.run('start', 2, 0, '<?>');
    cover.run('start', 2, 1, 'Ärger');
    const place = db.prepare(
      "INSERT INTO places (source, folder, file_name, path, size, modified_ms, sid_hash, read_state) VALUES ('s', 1, ?, ?, 1, 1, 'title', ?)",
    );
    place.run('Unread.sid', '0', 'pending');
    place.run('Über.SID', '1', 'read');
    place.run('later.sid', '2', 'read');
    db.exec(DROP_SEARCH);
    db.exec('PRAGMA user_version = 9');
    db.close();

    openStore(path).close();
    const check = new DatabaseSync(path);
    expect(
      check
        .prepare('SELECT sid_hash, sk_title, sk_composer, sk_artist FROM tunes ORDER BY sid_hash')
        .all()
        .map((row) => Object.values(row)),
    ).toEqual([
      ['composer', 't', '', ''],
      ['fallback', 't', 'c', 'third'],
      ['kept', 't <?>', 'd. ritter <?>', 'z <?>'],
      ['nobody', 't', 'c', ''],
      ['start', 't', 'c', 'ärger'],
      ['title', 'über.sid', 'c', ''],
      ['unplaced', '', 'c', ''],
    ]);
    check.close();
  });

  it('adds the search tables empty to a library from before search', () => {
    const path = join(dir, 'a.db');
    openStore(path).close();
    const db = new DatabaseSync(path);
    db.exec(`INSERT INTO tunes (sid_hash, readable, title, composer, released) VALUES
      ('h', 1, 't', 'c', 'r')`);
    db.exec(DROP_SEARCH);
    db.exec('PRAGMA user_version = 10');
    db.close();

    openStore(path).close();
    const check = new DatabaseSync(path);
    expect(check.prepare('SELECT COUNT(*) AS n FROM search_tunes').get()).toEqual({ n: 0 });
    expect(check.prepare("SELECT rowid FROM search WHERE search MATCH 't'").all()).toEqual([]);
    check.close();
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

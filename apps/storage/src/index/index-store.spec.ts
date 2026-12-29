import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { TuneIndexRecord } from '@sidablist/analysis';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MASTER_AND_SERVANT, RSID_12345, sidBytes, withHeader } from '../__fixtures__/sids.js';
import { createCollection, type Collection } from '../collection/collection.js';
import { windows1252Bytes } from '../hvsc/__fixtures__/documents.js';
import { openDatabase } from '../store.js';
import { memberBit, type Grouping } from './groupings.js';
import { deriveScan } from './scan-records.js';

const silent = { warn: () => undefined, error: () => undefined };
const fast = {
  log: silent,
  offlinePollMs: 40,
  watchRetryMs: 40,
  changedIntervalMs: 10,
  progressIntervalMs: 5,
  folderWatch: { debounceMs: 30, rootCheckMs: 40 },
};
const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex');

let base: string;
let root: string;
const cleanups: (() => void)[] = [];
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'storage-index-'));
  root = join(base, 'music');
  mkdirSync(root);
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function put(path: string, bytes: Uint8Array | string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
}

function open(): { db: DatabaseSync; collection: Collection } {
  const db = openDatabase(':memory:');
  const collection = createCollection(db, fast);
  cleanups.push(() => {
    collection.close();
    if (db.isOpen) db.close();
  });
  return { db, collection };
}

const waitFor = (check: () => void): Promise<void> =>
  vi.waitFor(check, { timeout: 8000, interval: 15 });

async function settled(collection: Collection, index = 0): Promise<void> {
  await waitFor(() => {
    const source = collection.sources()[index];
    expect(source?.status).toBe('watching');
    expect(source?.read).toBe(source?.total);
  });
}

/** A grouping's nodes under its root, as `parent > child` value paths with their counts. */
function nodes(db: DatabaseSync, grouping: Grouping): Record<string, number> {
  const rows = db
    .prepare('SELECT id, parent, value, count FROM index_nodes WHERE grouping = ? AND parent >= 0')
    .all(grouping);
  const byId = new Map(rows.map((row) => [Number(row['id']), row]));
  const pathOf = (row: Record<string, unknown>): string => {
    const parent = byId.get(Number(row['parent']));
    return parent === undefined
      ? String(row['value'])
      : `${pathOf(parent)} > ${String(row['value'])}`;
  };
  return Object.fromEntries(rows.map((row) => [pathOf(row), Number(row['count'])]));
}

/** Every node's count is its member rows, and no node is empty or missing. */
function expectConsistent(db: DatabaseSync): void {
  const counted = db
    .prepare(
      `SELECT n.id AS id, n.count AS count, COUNT(m.node) AS members
       FROM index_nodes n LEFT JOIN index_members m ON m.node = n.id GROUP BY n.id`,
    )
    .all();
  for (const row of counted) {
    expect(Number(row['count'])).toBe(Number(row['members']));
    expect(Number(row['count'])).toBeGreaterThan(0);
  }
  const orphans = db
    .prepare(
      'SELECT COUNT(*) AS n FROM index_members WHERE node NOT IN (SELECT id FROM index_nodes)',
    )
    .get();
  expect(Number(orphans?.['n'])).toBe(0);
}

/**
 * Each tune's `sk_members` is the bits of the roots and buckets it is a member of, and its
 * `sk_folder_id` the folder of its first place.
 */
function expectKeysFollowMembers(db: DatabaseSync): void {
  const tunes = db.prepare('SELECT sid_hash, sk_members, sk_folder_id FROM tunes').all();
  expect(tunes.length).toBeGreaterThan(0);
  for (const tune of tunes) {
    const nodes = db
      .prepare(
        `SELECT n.grouping, n.parent, n.value FROM index_members m JOIN index_nodes n ON n.id = m.node
         WHERE m.sid_hash = ? AND m.place = 0 AND n.parent <= 0`,
      )
      .all(tune['sid_hash']);
    const bits = nodes.map(
      (node) =>
        memberBit(
          node['grouping'] as Grouping,
          node['parent'] === -1 ? [] : [String(node['value'])],
        ) ?? 0,
    );
    expect(Number(tune['sk_members'])).toBe(bits.reduce((sum, bit) => sum + bit, 0));
    const folder = db
      .prepare(
        "SELECT folder FROM places WHERE sid_hash = ? AND read_state = 'read' ORDER BY id LIMIT 1",
      )
      .get(tune['sid_hash']);
    expect(tune['sk_folder_id']).toBe(folder?.['folder'] ?? null);
  }
}

const FIVE = (() => {
  const bytes = Uint8Array.from(sidBytes(MASTER_AND_SERVANT));
  bytes.set([0, 5, 0, 1], 14);
  return bytes;
})();
const OTHER_FIVE = withHeader(FIVE, { title: 'Other' });
const HVSC_DIR = 'MUSICIANS/B/Bjerregaard_Johannes';
const STIL = `/${HVSC_DIR}/Depeche_Mode_Songs.sid
(#1)
 AUTHOR: Guest Author
  TITLE: Black Celebration [from Black Celebration]
 ARTIST: Depeche Mode
(#2)
  TITLE: BLACK CELEBRATION
 ARTIST: Depeche Mode
(#3)
  TITLE: Flexible
 ARTIST: Depeche Mode
(#4)
  TITLE: Fade to Grey [from Visage]
 ARTIST: Visage

/${HVSC_DIR}/Other.sid
(#1)
  TITLE: Flexible
 ARTIST: Depeche Mode
`;

function writeHvsc(hvscRoot: string): void {
  put(join(hvscRoot, 'DOCUMENTS', 'HVSC.txt'), 'High Voltage SID Collection\nRelease 86\n');
  put(join(hvscRoot, 'DOCUMENTS', 'STIL.txt'), windows1252Bytes(STIL));
  put(
    join(hvscRoot, 'DOCUMENTS', 'Songlengths.md5'),
    `[Database]\n; /${HVSC_DIR}/Depeche_Mode_Songs.sid\n${md5(FIVE)}=4:51 3:20 3:14 2:35 1:12\n`,
  );
  put(join(hvscRoot, ...HVSC_DIR.split('/'), 'Depeche_Mode_Songs.sid'), FIVE);
  put(join(hvscRoot, ...HVSC_DIR.split('/'), 'Other.sid'), OTHER_FIVE);
}

describe('membership and counts on a collection', () => {
  it('files tunes under every grouping, ancestors included', async () => {
    const hvsc = join(base, 'C64Music');
    writeHvsc(hvsc);
    const { db, collection } = open();

    await collection.addFolder(hvsc);
    await waitFor(() => {
      expect(nodes(db, 'covers')['Depeche Mode > flexible']).toBe(2);
    });
    await settled(collection);

    expect(nodes(db, 'composers')).toEqual({ 'Attila Fekete (Izzy)': 2, 'Guest Author': 1 });
    expect(nodes(db, 'groups')).toEqual({ 'Singular Crew': 2 });
    expect(nodes(db, 'years')).toEqual({ '1998': 2 });
    expect(nodes(db, 'length')).toEqual({ '2:00': 1 });
    expect(nodes(db, 'covers')).toEqual({
      'Depeche Mode': 2,
      'Depeche Mode > black celebration': 1,
      'Depeche Mode > flexible': 2,
      Visage: 1,
      'Visage > fade to grey': 1,
    });
    const sourceId = collection.sources()[0]!.id;
    expect(nodes(db, 'sources')).toEqual({
      [sourceId]: 2,
      [`${sourceId} > MUSICIANS`]: 2,
      [`${sourceId} > MUSICIANS > B`]: 2,
      [`${sourceId} > MUSICIANS > B > Bjerregaard_Johannes`]: 2,
    });
    expect(Object.values(nodes(db, 'chip')).every((n) => n === 2)).toBe(true);
    expectConsistent(db);
  });

  it('keeps a root node per grouping holding each of its tunes once, and drops it with the last', async () => {
    const hvsc = join(base, 'C64Music');
    writeHvsc(hvsc);
    const { db, collection } = open();
    await collection.addFolder(hvsc);
    await settled(collection);
    await waitFor(() => expect(nodes(db, 'covers')['Depeche Mode']).toBe(2));

    const roots = (): Record<string, number> =>
      Object.fromEntries(
        db
          .prepare("SELECT grouping, count FROM index_nodes WHERE parent = -1 AND value = ''")
          .all()
          .map((row) => [String(row['grouping']), Number(row['count'])]),
      );
    // Composers is two tunes under three nodes (one has a STIL author as well): the root counts them once.
    expect(roots()).toMatchObject({ composers: 2, groups: 2, years: 2, covers: 2, length: 1 });
    expect(roots()['sources']).toBeUndefined();
    expectConsistent(db);
    expectKeysFollowMembers(db);

    await collection.removeSource(collection.sources()[0]!.id);
    await waitFor(() => expect(roots()).toEqual({}));
  });

  it('keeps a song node to the files with that song, inside its artist', async () => {
    const hvsc = join(base, 'C64Music');
    writeHvsc(hvsc);
    const { db, collection } = open();
    await collection.addFolder(hvsc);
    await settled(collection);
    await waitFor(() => expect(nodes(db, 'covers')['Depeche Mode']).toBe(2));

    const covers = nodes(db, 'covers');
    expect(covers['Depeche Mode > black celebration']).toBe(1);
    expect(covers['Depeche Mode > black celebration']).toBeLessThan(covers['Depeche Mode']!);
    const members = (path: string): string[] =>
      db
        .prepare(
          `SELECT m.sid_hash AS hash FROM index_members m JOIN index_nodes s ON s.id = m.node
           JOIN index_nodes a ON a.id = s.parent
           WHERE a.value = 'Depeche Mode' AND s.value = ? ORDER BY m.sid_hash`,
        )
        .all(path)
        .map((row) => String(row['hash']));
    expect(members('black celebration')).toEqual([md5(FIVE)]);
    expect(members('flexible')).toEqual([md5(FIVE), md5(OTHER_FIVE)].sort());
  });

  it('keeps sort keys on the tune', async () => {
    const hvsc = join(base, 'C64Music');
    writeHvsc(hvsc);
    const { db, collection } = open();
    await collection.addFolder(hvsc);
    await settled(collection);
    await waitFor(() => expect(nodes(db, 'length')['2:00']).toBe(1));

    expect(db.prepare('SELECT * FROM tunes WHERE sid_hash = ?').get(md5(FIVE))).toMatchObject({
      sk_title: 'master & servant',
      sk_composer: 'attila fekete (izzy)',
      sk_artist: 'depeche mode',
      sk_year: '1998',
      sk_group: 'singular crew',
      sk_folder: 'c64music/musicians/b/bjerregaard_johannes',
      sk_length: 291_000,
      sk_subtunes: 5,
      sk_sids: 1,
    });
  });

  it('follows an add, a change, a delete and a source removal', async () => {
    const tune = (title: string, author: string, released: string): Uint8Array =>
      withHeader(sidBytes(MASTER_AND_SERVANT), { title, author, released });
    put(join(root, 'a.sid'), tune('a', 'Rob Hubbard & Ben Daglish', '1987 Hewson'));
    put(join(root, 'b.sid'), tune('b', '<?>', '198? Ocean'));
    put(join(root, 'sub', 'c.sid'), tune('c', 'Rob Hubbard & Ben Daglish', '1987 Hewson'));
    const { db, collection } = open();

    await collection.addFolder(root);
    await settled(collection);
    await waitFor(() => expect(nodes(db, 'composers')).toEqual({ 'Rob Hubbard & Ben Daglish': 2 }));
    expect(nodes(db, 'groups')).toEqual({ Hewson: 2, Ocean: 1 });
    expect(nodes(db, 'years')).toEqual({ '1987': 2 });
    expectConsistent(db);

    put(join(root, 'd.sid'), tune('d', 'Jeroen Tel', '1991 Maniacs of Noise'));
    await waitFor(() => {
      expect(nodes(db, 'composers')).toEqual({ 'Rob Hubbard & Ben Daglish': 2, 'Jeroen Tel': 1 });
    });
    expect(nodes(db, 'groups')['Maniacs of Noise']).toBe(1);

    put(join(root, 'a.sid'), tune('a', 'Jeroen Tel', '1987 Hewson'));
    await waitFor(() => {
      expect(nodes(db, 'composers')).toEqual({ 'Rob Hubbard & Ben Daglish': 1, 'Jeroen Tel': 2 });
    });

    unlinkSync(join(root, 'sub', 'c.sid'));
    await waitFor(() => expect(nodes(db, 'composers')).toEqual({ 'Jeroen Tel': 2 }));
    expect(nodes(db, 'years')).toEqual({ '1987': 1, '1991': 1 });
    expectConsistent(db);

    await collection.removeSource(collection.sources()[0]!.id);
    await waitFor(() => {
      expect(db.prepare('SELECT COUNT(*) AS n FROM index_nodes').get()).toEqual({ n: 0 });
    });
    expect(db.prepare('SELECT COUNT(*) AS n FROM index_members').get()).toEqual({ n: 0 });
  });
});

describe('the Sources grouping', () => {
  it('sorts an unreadable tune by the name of a file it still has', async () => {
    const broken = sidBytes(MASTER_AND_SERVANT).slice(0, 30);
    put(join(root, 'aaa.sid'), broken);
    put(join(root, 'mmm.sid'), broken);
    const { db, collection } = open();
    await collection.addFolder(root);
    await settled(collection);
    const key = () => db.prepare('SELECT sk_title FROM tunes').get();
    await waitFor(() => expect(key()).toEqual({ sk_title: 'aaa.sid' }));

    unlinkSync(join(root, 'aaa.sid'));
    await waitFor(() => expect(key()).toEqual({ sk_title: 'mmm.sid' }));
  });

  it('counts places, so a source node matches SourceInfo.tunes and a duplicate counts per place', async () => {
    put(join(root, 'x', 'one.sid'), sidBytes(MASTER_AND_SERVANT));
    put(join(root, 'y', 'copy.sid'), sidBytes(MASTER_AND_SERVANT));
    put(join(root, 'top.sid'), sidBytes(RSID_12345));
    put(join(root, 'broken.sid'), sidBytes(MASTER_AND_SERVANT).slice(0, 30));
    const { db, collection } = open();

    await collection.addFolder(root);
    await settled(collection);
    const info = collection.sources()[0]!;
    const id = info.id;
    await waitFor(() => expect(nodes(db, 'sources')[id]).toBe(info.tunes));

    expect(nodes(db, 'sources')).toMatchObject({ [id]: 4, [`${id} > x`]: 1, [`${id} > y`]: 1 });
    expect(nodes(db, 'composers')['Attila Fekete (Izzy)']).toBe(1);

    unlinkSync(join(root, 'y', 'copy.sid'));
    await waitFor(() => expect(nodes(db, 'sources')[id]).toBe(3));
    expect(nodes(db, 'sources')[`${id} > y`]).toBeUndefined();
    expect(nodes(db, 'composers')['Attila Fekete (Izzy)']).toBe(1);
    expect(collection.sources()[0]!.tunes).toBe(3);

    put(join(root, 'z', 'again.sid'), sidBytes(MASTER_AND_SERVANT));
    await waitFor(() => expect(nodes(db, 'sources')[`${id} > z`]).toBe(1));
    expect(nodes(db, 'sources')[id]).toBe(collection.sources()[0]!.tunes);
    expectConsistent(db);
  });
});

function record(overrides: Partial<TuneIndexRecord> = {}): TuneIndexRecord {
  return {
    sidHash: md5(sidBytes(MASTER_AND_SERVANT)),
    subtune: 1,
    loopStartFrame: 0,
    loopPeriodFrames: 6700,
    endedAtFrame: null,
    sectionBoundaries: [],
    detectedMoments: [],
    tonic: 0,
    mode: 'minor',
    camelot: '5A',
    tuningReferenceHz: 440,
    tuningCents: 0,
    keyConfidence: 'strong',
    scalePitchClasses: [],
    beatGrid: { beatFrames: 20, beatOneFrame: 0, startFrame: 0, endFrame: null },
    beatConfidence: 'strong',
    callsPerFrame: 1,
    exactCallsPerFrame: 1,
    timingMode: 'exact',
    formatVersion: 7,
    computedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  } as TuneIndexRecord;
}

describe('scan records', () => {
  it('derives BPM from the grid at the tune clock and key from its confidence', () => {
    expect(deriveScan(record(), false)).toEqual({ bpm: 150.4, camelot: '5A' });
    expect(deriveScan(record(), true)).toEqual({ bpm: 179.5, camelot: '5A' });
    expect(deriveScan(record({ exactCallsPerFrame: 2 }), false).bpm).toBe(300.8);
    expect(deriveScan(record({ beatConfidence: 'none' }), false).bpm).toBeNull();
    expect(deriveScan(record({ beatGrid: null }), false).bpm).toBeNull();
    expect(deriveScan(record({ keyConfidence: 'none' }), false).camelot).toBeNull();
  });

  it('moves a tune into its BPM and Key nodes and updates its sort keys', async () => {
    put(join(root, 'ms.sid'), sidBytes(MASTER_AND_SERVANT));
    const { db, collection } = open();
    const changes = vi.fn();
    collection.onCollectionChanged(changes);
    await collection.addFolder(root);
    await settled(collection);
    const hash = md5(sidBytes(MASTER_AND_SERVANT));
    expect(nodes(db, 'bpm')).toEqual({});
    changes.mockClear();

    collection.putScanRecord(record());

    expect(nodes(db, 'bpm')).toEqual({ '150': 1 });
    expect(nodes(db, 'key')).toEqual({ '5A': 1 });
    expect(db.prepare('SELECT sk_bpm, sk_key FROM tunes WHERE sid_hash = ?').get(hash)).toEqual({
      sk_bpm: 150.4,
      sk_key: 10,
    });
    await waitFor(() => expect(changes).toHaveBeenCalled());
    expect(collection.getScanRecord(hash, 1)).toEqual(record());
    expect(collection.getScanRecord(hash, 2)).toBeNull();

    collection.putScanRecord(record({ camelot: '8B', beatGrid: null, beatConfidence: 'none' }));
    expect(nodes(db, 'bpm')).toEqual({});
    expect(nodes(db, 'key')).toEqual({ '8B': 1 });
    expect(db.prepare('SELECT sk_bpm, sk_key FROM tunes WHERE sid_hash = ?').get(hash)).toEqual({
      sk_bpm: null,
      sk_key: 17,
    });
    expectConsistent(db);
    expectKeysFollowMembers(db);

    unlinkSync(join(root, 'ms.sid'));
    await waitFor(() => expect(nodes(db, 'key')).toEqual({}));
    expect(collection.getScanRecord(hash, 1)).not.toBeNull();
    expectConsistent(db);
  });
});

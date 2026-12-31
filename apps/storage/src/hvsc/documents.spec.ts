import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { ALL_NODE } from '@live-sid/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCollection, type Collection } from '../collection/collection.js';
import { MASTER_AND_SERVANT, sidBytes, withHeader, withTitle } from '../__fixtures__/sids.js';
import { openDatabase } from '../store.js';
import { SONGLENGTHS_EXCERPT, STIL_EXCERPT, windows1252Bytes } from './__fixtures__/documents.js';

const COMPOSER = 'MUSICIANS/B/Bjerregaard_Johannes';
const TUNE = `${COMPOSER}/Depeche_Mode_Songs.sid`;
const md5 = (bytes: Uint8Array): string => createHash('md5').update(bytes).digest('hex');

/** A five-subtune PSID: the Master and Servant file with its song count raised. */
function fiveSubtunes(): Uint8Array {
  const bytes = Uint8Array.from(sidBytes(MASTER_AND_SERVANT));
  bytes.set([0, 5, 0, 1], 14);
  return bytes;
}

const STIL_FIVE = `/${TUNE}
COMMENT: See Thunder_Force.sid for more info.
${[1, 2, 3, 4, 5]
  .map((n) => `(#${n})\n  TITLE: Song ${n} [from Album ${n}]\n ARTIST: Depeche Mode\n`)
  .join('')}
`;
const FIVE_LENGTHS_MS = [291_000, 200_000, 194_000, 155_000, 72_000];

const silent = { warn: () => undefined, error: () => undefined };
const fast = {
  log: silent,
  offlinePollMs: 40,
  watchRetryMs: 40,
  changedIntervalMs: 10,
  progressIntervalMs: 5,
  folderWatch: { debounceMs: 30, rootCheckMs: 40 },
};

let base: string;
const cleanups: (() => void)[] = [];
beforeEach(() => {
  base = mkdtempSync(join(tmpdir(), 'storage-hvsc-'));
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0).reverse()) cleanup();
  rmSync(base, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

function put(path: string, bytes: Uint8Array | string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, bytes);
}

/** Writes an HVSC root at `root` holding the five-subtune tune, and returns the tune's hash. */
function writeHvsc(
  root: string,
  options: {
    release?: number;
    stil?: Uint8Array | string;
    songlengths?: string;
    tune?: Uint8Array;
  } = {},
): string {
  const tune = options.tune ?? fiveSubtunes();
  const hash = md5(fiveSubtunes());
  put(
    join(root, 'DOCUMENTS', 'HVSC.txt'),
    `High Voltage SID Collection\nRelease ${options.release ?? 86}\n`,
  );
  put(join(root, 'DOCUMENTS', 'STIL.txt'), options.stil ?? windows1252Bytes(STIL_FIVE));
  put(
    join(root, 'DOCUMENTS', 'Songlengths.md5'),
    options.songlengths ?? `[Database]\n; /${TUNE}\n${hash}=4:51 3:20 3:14 2:35 1:12\n`,
  );
  put(join(root, ...TUNE.split('/')), tune);
  return hash;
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

async function settled(collection: Collection, index = 0): Promise<void> {
  await vi.waitFor(
    () => {
      const source = collection.sources()[index];
      expect(source?.status).toBe('watching');
      expect(source?.read).toBe(source?.total);
    },
    { timeout: 8000, interval: 15 },
  );
}

const subtunesOf = (db: DatabaseSync, hash: string) =>
  db
    .prepare(
      `SELECT subtune, length_ms, stil_title, stil_artist, stil_composer, stil_comment
       FROM subtunes WHERE sid_hash = ? ORDER BY subtune`,
    )
    .all(hash);
const coversOf = (db: DatabaseSync, hash: string) =>
  db
    .prepare(
      'SELECT subtune, song, album, artist FROM subtune_covers WHERE sid_hash = ? ORDER BY subtune, position',
    )
    .all(hash);

describe('joining a tune to HVSC', () => {
  it.each([
    ['its parent', (root: string) => dirname(root)],
    ['itself', (root: string) => root],
    ['one composer folder inside it', (root: string) => join(root, ...COMPOSER.split('/'))],
  ])('joins by hash and by path when the added folder is %s', async (_name, folder) => {
    const root = join(base, 'C64Music');
    const hash = writeHvsc(root);
    const { db, collection } = open();

    await collection.addFolder(folder(root));
    await settled(collection);

    const subtunes = subtunesOf(db, hash);
    expect(subtunes.map((row) => row['length_ms'])).toEqual(FIVE_LENGTHS_MS);
    expect(subtunes.map((row) => row['stil_title'])).toEqual(
      [1, 2, 3, 4, 5].map((n) => `Song ${n}`),
    );
    expect(subtunes.every((row) => row['stil_artist'] === 'Depeche Mode')).toBe(true);
    expect(coversOf(db, hash)[0]).toEqual({
      subtune: 1,
      song: 'Song 1',
      album: 'Album 1',
      artist: 'Depeche Mode',
    });
    expect(db.prepare('SELECT path FROM tune_hvsc WHERE sid_hash = ?').get(hash)).toEqual({
      path: `/${TUNE}`,
    });
    // The whole-file comment goes to the start subtune of a multi-subtune file, and only there.
    expect(subtunes.map((row) => row['stil_comment'])).toEqual([
      'See Thunder_Force.sid for more info.',
      null,
      null,
      null,
      null,
    ]);
  });

  it('matches a rip whose bytes differ by path alone, keeping its embedded lengths', async () => {
    const root = join(base, 'C64Music');
    writeHvsc(root, { tune: withTitle(fiveSubtunes(), 'Other rip') });
    const { db, collection } = open();

    await collection.addFolder(root);
    await settled(collection);

    const ripHash = md5(withTitle(fiveSubtunes(), 'Other rip'));
    const subtunes = subtunesOf(db, ripHash);
    expect(subtunes.map((row) => row['stil_title'])).toEqual(
      [1, 2, 3, 4, 5].map((n) => `Song ${n}`),
    );
    expect(subtunes.every((row) => row['length_ms'] === null)).toBe(true);
  });

  it('gives a renamed copy in a non-HVSC folder its STIL data by hash, even after HVSC is gone', async () => {
    const root = join(base, 'C64Music');
    const hash = writeHvsc(root);
    put(join(base, 'loose', 'renamed copy.sid'), fiveSubtunes());
    const { db, collection } = open();

    const hvsc = await collection.addFolder(root);
    await settled(collection);
    await collection.removeSource(hvsc.id);
    await vi.waitFor(
      () => expect(db.prepare('SELECT COUNT(*) AS n FROM tunes').get()).toEqual({ n: 0 }),
      { timeout: 8000, interval: 15 },
    );

    await collection.addFolder(join(base, 'loose'));
    await settled(collection);

    expect(subtunesOf(db, hash).map((row) => row['stil_title'])).toEqual(
      [1, 2, 3, 4, 5].map((n) => `Song ${n}`),
    );
    expect(subtunesOf(db, hash).map((row) => row['length_ms'])).toEqual(FIVE_LENGTHS_MS);
  });

  it('takes no HVSC path from a place that failed to read', { timeout: 20_000 }, async () => {
    const root = join(base, 'C64Music');
    // Songlengths does not list this rip, so only a place inside HVSC gives it a path.
    const rip = withTitle(fiveSubtunes(), 'Other rip');
    writeHvsc(root, { tune: rip });
    put(join(base, 'loose', 'copy.sid'), rip);
    const { db, collection } = open();
    const hvscPath = () =>
      db.prepare('SELECT path FROM tune_hvsc WHERE sid_hash = ?').get(md5(rip));

    await collection.addFolder(root);
    await settled(collection);
    await collection.addFolder(join(base, 'loose'));
    await settled(collection, 1);
    expect(hvscPath()).toEqual({ path: `/${TUNE}` });

    // Past the reader's size limit, so the copy inside HVSC fails to read.
    put(join(root, ...TUNE.split('/')), new Uint8Array(4 * 1024 * 1024 + 1));

    await vi.waitFor(() => expect(hvscPath()).toBeUndefined(), { timeout: 8000, interval: 15 });
    expect(subtunesOf(db, md5(rip)).every((row) => row['stil_title'] === null)).toBe(true);
    expect(coversOf(db, md5(rip))).toEqual([]);
  });

  it('re-joins tunes already read when the documents land later, inside the batch transaction', async () => {
    const root = join(base, 'C64Music');
    const hash = writeHvsc(root);
    put(join(base, 'loose', 'copy.sid'), fiveSubtunes());
    const { db, collection } = open();
    const hooked: { hashes: readonly string[]; inTransaction: boolean }[] = [];
    collection.onTunesChanged((hashes, tx) => {
      hooked.push({ hashes, inTransaction: tx.isTransaction });
    });
    const changes = vi.fn();
    collection.onCollectionChanged(changes);

    await collection.addFolder(join(base, 'loose'));
    await settled(collection);
    expect(subtunesOf(db, hash).every((row) => row['stil_title'] === null)).toBe(true);
    hooked.length = 0;
    changes.mockClear();

    await collection.addFolder(root);
    await settled(collection, 1);

    expect(subtunesOf(db, hash).map((row) => row['stil_title'])).toEqual(
      [1, 2, 3, 4, 5].map((n) => `Song ${n}`),
    );
    expect(hooked.some((call) => call.hashes.includes(hash) && call.inTransaction)).toBe(true);
    await vi.waitFor(() => expect(changes).toHaveBeenCalled());
  });
});

describe("a composer's own song", () => {
  const stil = windows1252Bytes(`/${TUNE}
(#1)
  TITLE: Old Tune
 ARTIST: jo bjerre
(#2)
  TITLE: Theirs
 ARTIST: Depeche Mode
(#3)
  TITLE: Ours
 ARTIST: Jo Bjerre & Someone
(#4)
 AUTHOR: Guest Writer
  TITLE: Guest Song
 ARTIST: Guest Writer
(#5)
  TITLE: Earlier
 ARTIST: Jo Bjerre
  TITLE: Borrowed
 ARTIST: Kraftwerk
`);
  /** The header names the composer with a handle, which the artist credit leaves out. */
  const tune = (): Uint8Array => withHeader(fiveSubtunes(), { author: 'Jo Bjerre (JB)' });
  const artistsByCover = [
    ['Old Tune', ''],
    ['Theirs', 'Depeche Mode'],
    ['Ours', 'Jo Bjerre & Someone'],
    ['Guest Song', ''],
    ['Earlier', ''],
    ['Borrowed', 'Kraftwerk'],
  ];
  const covers = (db: DatabaseSync) =>
    coversOf(db, md5(tune())).map((row) => [row['song'], row['artist']]);

  it('is not a cover, and is still found by its name', async () => {
    const root = join(base, 'C64Music');
    writeHvsc(root, { stil, tune: tune() });
    const { db, collection } = open();

    await collection.addFolder(root);
    await settled(collection);

    expect(covers(db)).toEqual(artistsByCover);
    expect(subtunesOf(db, md5(tune())).map((row) => row['stil_artist'])).toEqual([
      null,
      'Depeche Mode',
      'Jo Bjerre & Someone',
      null,
      null,
    ]);
    // The artists with a place under Covers.
    expect(
      db
        .prepare("SELECT label FROM index_nodes WHERE grouping = 'covers' AND parent = 0")
        .all()
        .map((row) => row['label'])
        .sort(),
    ).toEqual(['Depeche Mode', 'Jo Bjerre & Someone', 'Kraftwerk']);
    await vi.waitFor(() => {
      const found = collection.rows({
        node: ALL_NODE,
        search: '"old tune"',
        sort: null,
        offset: 0,
        limit: 10,
      });
      expect(found.total).toBe(1);
    });
  });

  it(
    'stops being one in a library from before, at the next start',
    { timeout: 20_000 },
    async () => {
      const dbPath = join(base, 'library.db');
      const root = join(base, 'C64Music');
      writeHvsc(root, { stil, tune: tune() });
      const first = openDatabase(dbPath);
      const before = createCollection(first, fast);
      await before.addFolder(root);
      await settled(before);
      // As the version before left it: the composer credited as the artist.
      first.exec(`
      UPDATE subtune_covers SET artist = 'Jo Bjerre' WHERE artist = '';
      DELETE FROM hvsc_documents WHERE name = 'join';
      PRAGMA user_version = 12`);
      before.close();
      first.close();

      const db = openDatabase(dbPath);
      const collection = createCollection(db, fast);
      cleanups.push(() => {
        collection.close();
        db.close();
      });
      collection.resume();

      await vi.waitFor(() => expect(covers(db)).toEqual(artistsByCover), { timeout: 8000 });
    },
  );
});

describe('a re-join cut short', () => {
  it('is finished at the next start', { timeout: 20_000 }, async () => {
    const dbPath = join(base, 'library.db');
    const hash = md5(fiveSubtunes());
    put(join(base, 'loose', 'copy.sid'), fiveSubtunes());
    // HVSC's documents and no tune of its own, so only the re-join can bring them to the copy.
    const root = join(base, 'C64Music');
    writeHvsc(root);
    rmSync(join(root, ...TUNE.split('/')));

    const first = openDatabase(dbPath);
    const before = createCollection(first, fast);
    await before.addFolder(join(base, 'loose'));
    await settled(before);
    let cut = false;
    before.onTunesChanged(() => {
      cut = true;
      throw new Error('the app quit here');
    });
    await before.addFolder(root);
    await vi.waitFor(() => expect(cut).toBe(true), { timeout: 8000, interval: 15 });
    expect(subtunesOf(first, hash).every((row) => row['stil_title'] === null)).toBe(true);
    before.close();
    first.close();

    const db = openDatabase(dbPath);
    const collection = createCollection(db, fast);
    cleanups.push(() => {
      collection.close();
      db.close();
    });
    collection.resume();

    await vi.waitFor(
      () =>
        expect(subtunesOf(db, hash).map((row) => row['stil_title'])).toEqual(
          [1, 2, 3, 4, 5].map((n) => `Song ${n}`),
        ),
      { timeout: 8000 },
    );
    expect(
      db.prepare("SELECT COUNT(*) AS n FROM hvsc_documents WHERE name = 'join'").get(),
    ).toEqual({ n: 0 });
  });
});

describe('the stored documents', () => {
  it('decodes Windows-1252 and keeps the real excerpt entries', async () => {
    const root = join(base, 'C64Music');
    writeHvsc(root, { stil: windows1252Bytes(STIL_EXCERPT), songlengths: SONGLENGTHS_EXCERPT });
    const { db, collection } = open();

    await collection.addFolder(root);
    await settled(collection);

    expect(
      db
        .prepare(
          "SELECT author FROM hvsc_stil WHERE path = '/GAMES/S-Z/Wastelands.sid' AND subtune = 2",
        )
        .get(),
    ).toEqual({ author: 'Tamo Köhler' });
    expect(
      db
        .prepare('SELECT lengths_ms FROM hvsc_songlengths WHERE md5 = ?')
        .get('c7c299ce06ec5ccffb2261fb11b42a73'),
    ).toEqual({ lengths_ms: '273108' });
    expect(
      db.prepare("SELECT release, state FROM hvsc_documents WHERE name = 'stil'").get(),
    ).toEqual({
      release: 86,
      state: 'read',
    });
  });

  it('replaces an older release by a newer one and ignores an older one coming later', async () => {
    const { db, collection } = open();
    const first = join(base, 'old', 'C64Music');
    writeHvsc(first, {
      release: 85,
      songlengths: `[Database]\n; /A/old.sid\n${'a'.repeat(32)}=1:00\n`,
    });
    const second = join(base, 'new', 'C64Music');
    writeHvsc(second, {
      release: 86,
      songlengths: `[Database]\n; /A/new.sid\n${'b'.repeat(32)}=2:00\n`,
    });
    const third = join(base, 'older', 'C64Music');
    writeHvsc(third, {
      release: 84,
      songlengths: `[Database]\n; /A/ancient.sid\n${'c'.repeat(32)}=3:00\n`,
    });
    const md5s = (): string[] =>
      db
        .prepare('SELECT md5 FROM hvsc_songlengths ORDER BY md5')
        .all()
        .map((row) => String(row['md5'])[0]!);

    await collection.addFolder(first);
    await settled(collection, 0);
    expect(md5s()).toEqual(['a']);
    await collection.addFolder(second);
    await settled(collection, 1);
    expect(md5s()).toEqual(['b']);
    await collection.addFolder(third);
    await settled(collection, 2);
    expect(md5s()).toEqual(['b']);
  });

  it('records documents it cannot read as unreadable, and carries on reading tunes', async () => {
    const root = join(base, 'C64Music');
    writeHvsc(root, {
      stil: new Uint8Array([0, 1, 2, 3, 255, 254, 10, 40, 35, 0, 47]),
      songlengths: '\u0000\u0000not songlengths at all',
    });
    const { db, collection } = open();

    await collection.addFolder(root);
    await settled(collection);

    expect(
      db
        .prepare('SELECT name, state FROM hvsc_documents WHERE name <> ? ORDER BY name')
        .all('release'),
    ).toEqual([
      { name: 'songlengths', state: 'unreadable' },
      { name: 'stil', state: 'unreadable' },
    ]);
    expect(collection.sources()[0]).toMatchObject({ tunes: 1 });
    expect(subtunesOf(db, md5(fiveSubtunes())).every((row) => row['stil_title'] === null)).toBe(
      true,
    );
  });
});

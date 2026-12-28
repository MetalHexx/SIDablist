import { existsSync, renameSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { StoredPatch } from '@live-sid/core';

/** What the database held, parsed but not validated: `null` where a record is missing or unreadable. */
export interface RawSnapshot {
  readonly settings: unknown;
  readonly devices: readonly unknown[];
  readonly layout: unknown;
  readonly window: unknown;
}

export interface Store {
  load(): RawSnapshot;
  /** Atomic: either every part of the patch is written or none is. */
  save(patch: StoredPatch): void;
  /** Idempotent. */
  close(): void;
}

export interface StoreLog {
  warn(message: string): void;
  error(message: string): void;
}

export interface OpenStoreOptions {
  readonly log?: StoreLog;
}

/** Applied in order; `PRAGMA user_version` is the count already applied. Append, never edit. */
const MIGRATIONS: readonly string[] = [
  `CREATE TABLE records (key TEXT PRIMARY KEY, json TEXT NOT NULL);
   CREATE TABLE devices (id TEXT PRIMARY KEY, position INTEGER NOT NULL, json TEXT NOT NULL);`,
];

const RECORD_KEYS = ['settings', 'layout', 'window'] as const;

// SQLITE_CORRUPT and SQLITE_NOTADB: the file is there but is not a usable database.
const UNUSABLE_FILE_CODES: readonly unknown[] = [11, 26];

function openAndMigrate(path: string): DatabaseSync {
  const db = new DatabaseSync(path);
  try {
    db.exec('PRAGMA journal_mode = WAL');
    const row = db.prepare('PRAGMA user_version').get();
    const applied = Number(row?.['user_version'] ?? 0);
    for (let version = applied; version < MIGRATIONS.length; version++) {
      db.exec('BEGIN');
      try {
        db.exec(MIGRATIONS[version]!);
        db.exec(`PRAGMA user_version = ${version + 1}`);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

function setAside(path: string): string {
  const aside = `${path}.corrupt-${Date.now()}`;
  renameSync(path, aside);
  // A leftover journal belongs to the old file and would corrupt its replacement.
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(path + suffix)) renameSync(path + suffix, aside + suffix);
  }
  return aside;
}

function openDatabase(path: string, log: StoreLog | undefined): DatabaseSync {
  try {
    return openAndMigrate(path);
  } catch (error) {
    const code = (error as { errcode?: unknown }).errcode;
    if (path === ':memory:' || !UNUSABLE_FILE_CODES.includes(code)) throw error;
    const aside = setAside(path);
    log?.error(`${path} is not a usable database; moved it to ${aside} and started a new one`);
    return openAndMigrate(path);
  }
}

/** Opens (creating and migrating if need be) the database at `path`; `':memory:'` is allowed. */
export function openStore(path: string, options: OpenStoreOptions = {}): Store {
  const { log } = options;
  const db = openDatabase(path, log);
  let closed = false;

  const parse = (json: string, what: string): unknown => {
    try {
      return JSON.parse(json) as unknown;
    } catch {
      log?.warn(`${what} holds unreadable JSON; loading it as missing`);
      return null;
    }
  };

  const readRecord = db.prepare('SELECT json FROM records WHERE key = ?');
  const readDevices = db.prepare('SELECT id, json FROM devices ORDER BY position');
  const writeRecord = db.prepare(
    'INSERT INTO records (key, json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json',
  );
  const clearDevices = db.prepare('DELETE FROM devices');
  const writeDevice = db.prepare('INSERT INTO devices (id, position, json) VALUES (?, ?, ?)');

  return {
    load() {
      const record = (key: (typeof RECORD_KEYS)[number]): unknown => {
        const row = readRecord.get(key);
        return row === undefined ? null : parse(String(row['json']), `record ${key}`);
      };
      return {
        settings: record('settings'),
        devices: readDevices
          .all()
          .map((row) => parse(String(row['json']), `device ${String(row['id'])}`)),
        layout: record('layout'),
        window: record('window'),
      };
    },

    save(patch) {
      db.exec('BEGIN');
      try {
        for (const key of RECORD_KEYS) {
          const value = patch[key];
          if (value !== undefined) writeRecord.run(key, JSON.stringify(value));
        }
        if (patch.devices !== undefined) {
          clearDevices.run();
          patch.devices.forEach((device, position) => {
            writeDevice.run(device.id, position, JSON.stringify(device));
          });
        }
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },

    close() {
      if (closed) return;
      closed = true;
      db.close();
    },
  };
}

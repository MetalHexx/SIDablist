import { existsSync, readFileSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import type { StoredPatch, StoredSnapshot } from '@live-sid/core';
import { createStore, openDatabase, type Store, type StoreLog } from './store.js';

export interface ProcessStoreOptions {
  readonly dbPath: string;
  readonly mode: string | undefined;
  /** A JSON file shaped like `StoredSnapshot`. */
  readonly seedPath: string | undefined;
  readonly log: StoreLog;
}

/** The settings store, plus the one connection it shares with the collection. */
export interface ProcessStore extends Store {
  readonly database: DatabaseSync;
}

/**
 * Opens the store, and in development seeds it from `seedPath` when (and only when) the database
 * did not exist yet, so a developer's later edits are never overwritten. `close()` closes the
 * shared `database`, so close whatever else uses it first.
 */
export function openProcessStore(options: ProcessStoreOptions): ProcessStore {
  const { dbPath, mode, seedPath, log } = options;
  const isNew = !existsSync(dbPath);
  const database = openDatabase(dbPath, log);
  const store: ProcessStore = { ...createStore(database, { log }), database };
  if (!isNew || mode !== 'development' || !seedPath) return store;
  try {
    const seed = JSON.parse(readFileSync(seedPath, 'utf8')) as Partial<StoredSnapshot>;
    const patch: StoredPatch = {
      ...(seed.settings ? { settings: seed.settings } : {}),
      ...(seed.devices ? { devices: seed.devices } : {}),
      ...(seed.layout ? { layout: seed.layout } : {}),
      ...(seed.window ? { window: seed.window } : {}),
    };
    store.save(patch);
    log.warn(`seeded a new database from ${seedPath}`);
  } catch (error) {
    log.error(
      `could not apply seed ${seedPath}: ${error instanceof Error ? error.message : error}`,
    );
  }
  return store;
}

import { existsSync, readFileSync } from 'node:fs';
import type { StoredPatch, StoredSnapshot } from '@live-sid/core';
import { openStore, type Store, type StoreLog } from './store.js';

export interface ProcessStoreOptions {
  readonly dbPath: string;
  readonly mode: string | undefined;
  /** A JSON file shaped like `StoredSnapshot`. */
  readonly seedPath: string | undefined;
  readonly log: StoreLog;
}

/**
 * Opens the store, and in development seeds it from `seedPath` when (and only when) the database
 * did not exist yet, so a developer's later edits are never overwritten.
 */
export function openProcessStore(options: ProcessStoreOptions): Store {
  const { dbPath, mode, seedPath, log } = options;
  const isNew = !existsSync(dbPath);
  const store = openStore(dbPath, { log });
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

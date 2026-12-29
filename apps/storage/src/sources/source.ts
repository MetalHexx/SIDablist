import type { SourceId } from '@live-sid/core';

/** A `.sid` file under a source's root. */
export interface SourceFile {
  /** Relative to the root, `/`-separated, with no leading slash. */
  readonly path: string;
  readonly size: number;
  /** Whole milliseconds, so two reads of one file compare equal. */
  readonly modifiedMs: number;
}

/**
 * One thing the source saw happen. A move is `removed` plus `added`. A `path` that does not end in
 * `.sid` is a folder: `added` when one appeared, `removed` when something that is not a file is gone.
 */
export interface SourceChange {
  readonly kind: 'added' | 'changed' | 'removed';
  readonly path: string;
}

/**
 * Where SID files live. Source-agnostic: the collection knows nothing of how a source reaches its
 * files, and a source's own data shapes stop at this interface.
 */
export interface Source {
  readonly id: SourceId;
  readonly kind: 'folder';
  readonly root: string;
  /** Whether the root can be reached right now. Never rejects. */
  available(): Promise<boolean>;
  /**
   * Walks the tree, reporting every folder below the root (the root itself is not visited) and
   * every `*.sid` (case-insensitive), the files in batches while the walk goes on: a batch may come
   * before folders still to be walked. `stopped` is asked between folders and batches; once it
   * answers true the call resolves early, and what was reported is only part of the tree. Rejects
   * when the root itself cannot be walked.
   */
  list(visit: {
    folder(path: string): void;
    files(batch: readonly SourceFile[]): void;
    stopped?(): boolean;
  }): Promise<void>;
  /** `null` when the path is not a `.sid` file under the root any more, or leads outside it. */
  stat(path: string): Promise<SourceFile | null>;
  /** Rejects for a path that escapes the root, and for a file that cannot be read. */
  read(path: string): Promise<Uint8Array>;
  /**
   * Absent when the source cannot report changes; the collection then catches up on start and on
   * demand. `onError` means the watch is dead: the root is gone or the watcher failed. Returns the
   * function that stops watching.
   */
  watch?(
    onChanges: (changes: readonly SourceChange[]) => void,
    onError: (error: unknown) => void,
  ): () => void;
}

/** Whether a source path names a SID file: the extension, in any case. */
export const isSidPath = (path: string): boolean => /\.sid$/i.test(path);

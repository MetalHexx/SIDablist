/**
 * Undo and redo over the arrangement. The entries are whole arrangements, which share what they have
 * in common because an edit keeps what it did not touch.
 */
import type { Arrangement } from './types.js';

/** The most steps back that are kept. */
export const HISTORY_LIMIT = 500;

export interface History {
  /** Oldest first: the last is what undo goes back to. */
  readonly past: readonly Arrangement[];
  /** Nearest first: the first is what redo goes forward to. */
  readonly future: readonly Arrangement[];
}

export interface HistoryStep {
  readonly arranged: Arrangement;
  readonly history: History;
}

/**
 * Records an edit by the arrangement it was made to, which drops whatever had been undone. Only for
 * an edit that changed something: one that returned its own arrangement is not a step.
 */
export function noteEdit(history: History, before: Arrangement): History {
  return { past: [...history.past, before].slice(-HISTORY_LIMIT), future: [] };
}

/** One step back from `now`; null when there is none. */
export function undoStep(history: History, now: Arrangement): HistoryStep | null {
  const arranged = history.past.at(-1);
  if (arranged === undefined) return null;
  return {
    arranged,
    history: { past: history.past.slice(0, -1), future: [now, ...history.future] },
  };
}

/** One step forward from `now`; null when there is none. */
export function redoStep(history: History, now: Arrangement): HistoryStep | null {
  const [arranged, ...future] = history.future;
  if (arranged === undefined) return null;
  return { arranged, history: { past: [...history.past, now], future } };
}

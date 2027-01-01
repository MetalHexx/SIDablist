import { tuneId, type TuneKey } from '@live-sid/core';
import type { ReplayRequest, ReplayResult } from '@sidablist/core';
import type { AnalysisReply, AnalysisRequest } from '../analysis/protocol.js';
import { handleWork } from '../work/handle-work.js';
import { answerOf, replayRunnerOver, type WorkPool } from '../work/work-pool.js';

/** Spec-only. A `WorkPool` with no thread. */
export interface InlineWorkPool extends WorkPool {
  /** Lets the scans of this tune that are held go on. */
  release(tune: TuneKey): void;
}

interface Waiting {
  readonly owner: object | null;
  reject(error: Error): void;
}

/**
 * Spec-only. The pool's work on the calling thread a microtask later, through the worker's own
 * `handleWork`. With `holdScans` a scan waits until `release`.
 */
export function createInlineWorkPool(options: { holdScans?: boolean } = {}): InlineWorkPool {
  const waiting = new Set<Waiting>();
  const held = new Map<string, Set<() => void>>();
  let nextId = 1;
  let disposed = false;

  /** Runs `start` once it may go, unless what waits for it was rejected meanwhile. */
  function queue(
    request: (id: number) => AnalysisRequest,
    owner: object | null,
    hold: string | null,
  ): Promise<AnalysisReply> {
    return new Promise<AnalysisReply>((resolve, reject) => {
      if (disposed) {
        reject(new Error('the work pool was disposed'));
        return;
      }
      const entry: Waiting = { owner, reject };
      waiting.add(entry);
      const start = (): void => {
        if (!waiting.has(entry)) return;
        handleWork(request(nextId++), (reply) => {
          waiting.delete(entry);
          resolve(reply);
        });
      };
      if (hold === null) queueMicrotask(start);
      else held.set(hold, (held.get(hold) ?? new Set()).add(start));
    });
  }

  async function replayFor(
    request: Omit<ReplayRequest, 'id'>,
    owner: object | null,
  ): Promise<ReplayResult> {
    const reply = await queue((id) => ({ kind: 'replay', id, request }), owner, null);
    return answerOf(reply, 'replayed').result;
  }

  function fail(which: (entry: Waiting) => boolean, reason: string): void {
    for (const entry of [...waiting].filter(which)) {
      waiting.delete(entry);
      entry.reject(new Error(reason));
    }
  }

  return {
    async open(bytes, subtune, about) {
      const reply = await queue((id) => ({ kind: 'open', id, bytes, subtune, about }), null, null);
      return answerOf(reply, 'opened').tune;
    },

    async scan(tune, bytes) {
      const identity = { sidHash: tune.sidHash, subtune: tune.subtune };
      const reply = await queue(
        (id) => ({ kind: 'index', id, bytes, identity }),
        null,
        options.holdScans === true ? tuneId(tune) : null,
      );
      return answerOf(reply, 'indexed').record;
    },

    replay: (request) => replayFor(request, null),

    hurry() {
      // there is no queue to reorder
    },

    replayRunner() {
      const owner = {};
      return replayRunnerOver(
        (request) => replayFor(request, owner),
        () => fail((entry) => entry.owner === owner, 'the replay runner was disposed'),
      );
    },

    ping: () => Promise.resolve(!disposed),

    release(tune) {
      const id = tuneId(tune);
      const starts = held.get(id) ?? [];
      held.delete(id);
      for (const start of starts) queueMicrotask(start);
    },

    dispose() {
      disposed = true;
      held.clear();
      fail(() => true, 'the work pool was disposed');
    },
  };
}

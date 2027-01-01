import { Worker } from 'node:worker_threads';
import { tuneId, type TuneKey } from '@live-sid/core';
import type { TuneIndexRecord } from '@sidablist/analysis';
import type { EngineLog, ReplayRequest, ReplayResult, ReplayRunner } from '@sidablist/core';
import type { OpenTuneAbout, OpenedTune } from '@sidablist/dj';
import type { AnalysisReply, AnalysisRequest } from '../analysis/protocol.js';

/** `now`: something waits for it. `ahead`: to have ready. */
export type Urgency = 'now' | 'ahead';

/** Opens, replays and scans on threads of its own, what is waited for going first. */
export interface WorkPool {
  /** The DJ library's `openTune`. */
  open(
    bytes: Uint8Array,
    subtune: number,
    about: OpenTuneAbout,
    urgency: Urgency,
  ): Promise<OpenedTune>;
  /** The whole `indexTune`. */
  scan(tune: TuneKey, bytes: Uint8Array, urgency: Urgency): Promise<TuneIndexRecord>;
  /** Core's `replayToFrame`. */
  replay(request: Omit<ReplayRequest, 'id'>, urgency: Urgency): Promise<ReplayResult>;
  /** Something now waits for this tune: its jobs asked for ahead count as `now` from here, queued or running. */
  hurry(tune: TuneKey): void;
  /** A deck's `HeavyWork.replayRunner`. Its `dispose` drops that deck's jobs and ends no thread. */
  replayRunner(): ReplayRunner;
  /** True when the opening thread answered within `timeoutMs`. */
  ping(timeoutMs?: number): Promise<boolean>;
  /** Ends every thread and rejects what waits. */
  dispose(): void;
}

/** How long `ping` waits before it says the worker is not there. */
const PING_TIMEOUT_MS = 5000;
/** How long a heavy thread has nothing to do before it is ended. */
const IDLE_END_MS = 10_000;

/**
 * How many threads scan and replay at most. Every thread shares the process's raised priority, so
 * scans compete with the thread that plays, and the limit is a measurement, not a preference. With
 * eight decks playing: no late frame with 8 scans on 24 logical cores, with 4 on 8, or with 1 on 4;
 * but 9 late frames in 12 s with 16 on 24, and 266 in 10 s with 3 on 4. `floor(cores / 3)` stays on
 * the safe side of every one.
 */
export function heavyThreads(cores: number): number {
  return Math.min(8, Math.max(1, Math.floor(cores / 3)));
}

/** The reply of the wanted kind; anything else is thrown with the reason it carries. */
export function answerOf<K extends AnalysisReply['kind']>(
  reply: AnalysisReply,
  kind: K,
): Extract<AnalysisReply, { kind: K }> {
  if (reply.kind === kind) return reply as Extract<AnalysisReply, { kind: K }>;
  throw new Error('error' in reply ? reply.error : `unexpected reply ${reply.kind}`);
}

/**
 * A `ReplayRunner` over `replay`. A caller's request id stays its own and a failure is an answer,
 * so `run` never rejects. `drop` fails what this runner still waits for.
 */
export function replayRunnerOver(
  replay: (request: Omit<ReplayRequest, 'id'>) => Promise<ReplayResult>,
  drop: () => void,
): ReplayRunner {
  let disposed = false;
  return {
    run({ id, ...request }) {
      if (disposed) {
        return Promise.resolve({ id, ok: false, error: 'the replay runner was disposed' });
      }
      return replay(request).then(
        (result) => ({ id, ok: true as const, result }),
        (error: unknown) => ({ id, ok: false as const, error: describe(error) }),
      );
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      drop();
    },
  };
}

/** A request that is answered once, under an id of the pool's. */
type JobRequest = Exclude<AnalysisRequest, { kind: 'scan' }>;

interface Job {
  readonly request: JobRequest;
  /** The `tuneId` that `hurry` finds it by; only a scan says which tune it is for. */
  readonly tune: string | null;
  /** The replay runner that asked, so that it can drop what it asked for. */
  readonly owner: object | null;
  urgency: Urgency;
  resolve(reply: AnalysisReply): void;
  reject(error: Error): void;
}

interface Thread {
  readonly worker: Worker;
  job: Job | null;
  idle: ReturnType<typeof setTimeout> | undefined;
  /** Ended or stopped: nothing it still says counts. */
  gone: boolean;
}

/** Threads that share one queue. */
interface Lane {
  readonly now: Job[];
  readonly ahead: Job[];
  readonly threads: Set<Thread>;
  readonly max: number;
  /** A `now` job that finds no thread free takes one that only works ahead. */
  readonly takes: boolean;
  /** Null keeps its threads however long they are idle. */
  readonly idleEndMs: number | null;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function createWorkPool(options: {
  /** The built `analysis.worker.js`. */
  readonly workerUrl: URL;
  /** Logical cores: `os.availableParallelism()`. */
  readonly cores: number;
  readonly log?: EngineLog;
}): WorkPool {
  const { workerUrl, log } = options;
  const opener: Lane = {
    now: [],
    ahead: [],
    threads: new Set(),
    max: 1,
    takes: false,
    idleEndMs: null,
  };
  const heavy: Lane = {
    now: [],
    ahead: [],
    threads: new Set(),
    max: heavyThreads(options.cores),
    takes: true,
    idleEndMs: IDLE_END_MS,
  };
  const lanes = [opener, heavy];
  let nextId = 1;
  let disposed = false;

  function end(lane: Lane, thread: Thread): void {
    thread.gone = true;
    thread.job = null;
    clearTimeout(thread.idle);
    lane.threads.delete(thread);
    void thread.worker.terminate();
  }

  /** A thread that stopped by itself: its job fails, and the next job that needs one starts another. */
  function lose(lane: Lane, thread: Thread, reason: string): void {
    if (thread.gone) return;
    const { job } = thread;
    end(lane, thread);
    log?.error(reason);
    job?.reject(new Error(reason));
    pump(lane);
  }

  /** Arms the end of a thread with nothing to do. The last one of its lane stays. */
  function rest(lane: Lane, thread: Thread): void {
    if (lane.idleEndMs === null || thread.gone || thread.job !== null) return;
    thread.idle = setTimeout(() => {
      if (lane.threads.size > 1 && thread.job === null) end(lane, thread);
    }, lane.idleEndMs);
  }

  function onReply(lane: Lane, thread: Thread, reply: AnalysisReply): void {
    const { job } = thread;
    if (thread.gone || job === null || reply.kind === 'scan' || reply.id !== job.request.id) return;
    thread.job = null;
    job.resolve(reply);
    pump(lane);
    rest(lane, thread);
  }

  function start(lane: Lane): Thread {
    const worker = new Worker(workerUrl);
    const thread: Thread = { worker, job: null, idle: undefined, gone: false };
    worker.on('message', (reply: AnalysisReply) => onReply(lane, thread, reply));
    worker.on('error', (error) =>
      lose(lane, thread, `the analysis worker failed: ${describe(error)}`),
    );
    worker.on('exit', () => lose(lane, thread, 'the analysis worker stopped'));
    lane.threads.add(thread);
    return thread;
  }

  const freeThread = (lane: Lane): Thread | undefined =>
    [...lane.threads].find((thread) => thread.job === null);

  const hasRoom = (lane: Lane): boolean =>
    freeThread(lane) !== undefined || lane.threads.size < lane.max;

  /** Gives the first job of `queue` to a free thread, or to a new one. The caller saw there is room. */
  function assign(lane: Lane, queue: Job[]): void {
    const job = queue.shift();
    if (job === undefined) return;
    try {
      const thread = freeThread(lane) ?? start(lane);
      clearTimeout(thread.idle);
      thread.job = job;
      try {
        thread.worker.postMessage(job.request);
      } catch (error) {
        thread.job = null;
        throw error;
      }
    } catch (error) {
      job.reject(new Error(`the analysis worker could not take the job: ${describe(error)}`));
    }
  }

  /** Hands out what waits: `now` jobs first, then `ahead` ones, one at a time. */
  function pump(lane: Lane): void {
    if (disposed) return;
    while (lane.now.length > 0) {
      if (hasRoom(lane)) {
        assign(lane, lane.now);
        continue;
      }
      const taken = lane.takes
        ? [...lane.threads].find((thread) => thread.job?.urgency === 'ahead')
        : undefined;
      if (taken?.job == null) return;
      lane.ahead.unshift(taken.job);
      end(lane, taken);
    }
    while (
      lane.ahead.length > 0 &&
      hasRoom(lane) &&
      ![...lane.threads].some((thread) => thread.job?.urgency === 'ahead')
    ) {
      assign(lane, lane.ahead);
    }
  }

  function submit(
    lane: Lane,
    request: (id: number) => JobRequest,
    about: Pick<Job, 'tune' | 'owner' | 'urgency'>,
  ): Promise<AnalysisReply> {
    return new Promise<AnalysisReply>((resolve, reject) => {
      if (disposed) {
        reject(new Error('the work pool was disposed'));
        return;
      }
      lane[about.urgency].push({ ...about, request: request(nextId++), resolve, reject });
      pump(lane);
    });
  }

  async function replayFor(
    request: Omit<ReplayRequest, 'id'>,
    urgency: Urgency,
    owner: object | null,
  ): Promise<ReplayResult> {
    const reply = await submit(heavy, (id) => ({ kind: 'replay', id, request }), {
      tune: null,
      owner,
      urgency,
    });
    return answerOf(reply, 'replayed').result;
  }

  /** Fails what a replay runner asked for. A thread already at it finishes, and is not ended. */
  function drop(owner: object): void {
    const dropped = new Error('the replay runner was disposed');
    for (const queue of [heavy.now, heavy.ahead]) {
      for (const job of queue.filter((queued) => queued.owner === owner)) {
        queue.splice(queue.indexOf(job), 1);
        job.reject(dropped);
      }
    }
    for (const { job } of heavy.threads) if (job?.owner === owner) job.reject(dropped);
  }

  try {
    start(opener);
  } catch (error) {
    log?.error(`the analysis worker could not start: ${describe(error)}`);
  }

  return {
    async open(bytes, subtune, about, urgency) {
      const reply = await submit(opener, (id) => ({ kind: 'open', id, bytes, subtune, about }), {
        tune: null,
        owner: null,
        urgency,
      });
      return answerOf(reply, 'opened').tune;
    },

    async scan(tune, bytes, urgency) {
      const identity = { sidHash: tune.sidHash, subtune: tune.subtune };
      const reply = await submit(heavy, (id) => ({ kind: 'index', id, bytes, identity }), {
        tune: tuneId(tune),
        owner: null,
        urgency,
      });
      return answerOf(reply, 'indexed').record;
    },

    replay: (request, urgency) => replayFor(request, urgency, null),

    hurry(tune) {
      const id = tuneId(tune);
      for (const job of heavy.ahead.filter((queued) => queued.tune === id)) {
        heavy.ahead.splice(heavy.ahead.indexOf(job), 1);
        job.urgency = 'now';
        heavy.now.push(job);
      }
      for (const { job } of heavy.threads) if (job?.tune === id) job.urgency = 'now';
      pump(heavy);
    },

    replayRunner() {
      const owner = {};
      return replayRunnerOver(
        (request) => replayFor(request, 'now', owner),
        () => drop(owner),
      );
    },

    async ping(timeoutMs = PING_TIMEOUT_MS) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const timeout = new Promise<boolean>((resolve) => {
        timer = setTimeout(() => resolve(false), timeoutMs);
      });
      const answered = submit(opener, (id) => ({ kind: 'ping', id }), {
        tune: null,
        owner: null,
        urgency: 'now',
      }).then(
        (reply) => reply.kind === 'pong',
        () => false,
      );
      try {
        return await Promise.race([answered, timeout]);
      } finally {
        clearTimeout(timer);
      }
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      const disposedError = new Error('the work pool was disposed');
      for (const lane of lanes) {
        const waiting = [...lane.now.splice(0), ...lane.ahead.splice(0)];
        for (const thread of [...lane.threads]) {
          if (thread.job !== null) waiting.push(thread.job);
          end(lane, thread);
        }
        for (const job of waiting) job.reject(disposedError);
      }
    },
  };
}

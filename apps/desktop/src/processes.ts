import {
  MessageChannelMain,
  utilityProcess,
  type MessagePortMain,
  type UtilityProcess,
} from 'electron';
import { mainError, mainLog, relayOutput } from './log.js';
import type { UtilityName } from './mode.js';

/** A crashed process is forked again no sooner than this after its last fork. */
export const REFORK_INTERVAL_MS = 5000;

export interface UtilityOptions {
  readonly name: UtilityName;
  /** The process entry, as a file path. */
  readonly entry: string;
  readonly env: NodeJS.ProcessEnv;
  readonly execArgv: readonly string[];
}

/** One utility process, kept alive. Main hands out channels to it and never carries their traffic. */
export interface Utility {
  readonly name: UtilityName;
  /**
   * Gives the current process one end of a new channel and returns the other, for the renderer or
   * for main's own use. Null while there is no process.
   */
  openChannel(): MessagePortMain | null;
  post(message: unknown): void;
  /** Messages the process sends main itself (the smoke reply), not channel traffic. */
  onMessage(listener: (message: unknown) => void): () => void;
  /** Runs after each re-fork, so whoever held a channel to the old process can open a new one. */
  onFork(listener: () => void): () => void;
  /** Asks the process to shut down, waits for it to exit, and kills it after `timeoutMs`. */
  stop(timeoutMs: number): Promise<void>;
}

export function startUtility(options: UtilityOptions): Utility {
  const { name } = options;
  const messageListeners = new Set<(message: unknown) => void>();
  const forkListeners = new Set<() => void>();
  let child: UtilityProcess | null = null;
  let lastForkAt = 0;
  let reforkTimer: NodeJS.Timeout | null = null;
  let stopping = false;

  function fork(): void {
    lastForkAt = Date.now();
    const proc = utilityProcess.fork(options.entry, [], {
      serviceName: `live-sid-${name}`,
      stdio: 'pipe',
      execArgv: [...options.execArgv],
      env: options.env,
    });
    child = proc;
    relayOutput(proc.stdout, name, (line) => console.log(line));
    relayOutput(proc.stderr, name, (line) => console.error(line));
    proc.on('message', (message) => {
      for (const listener of [...messageListeners]) listener(message);
    });
    proc.on('exit', (code) => {
      if (child === proc) child = null;
      if (stopping) return;
      mainError(`${name} exited unexpectedly (code ${code})`);
      scheduleRefork();
    });
  }

  function scheduleRefork(): void {
    if (reforkTimer !== null) return;
    const wait = Math.max(0, lastForkAt + REFORK_INTERVAL_MS - Date.now());
    reforkTimer = setTimeout(() => {
      reforkTimer = null;
      if (stopping) return;
      mainLog(`restarting ${name}`);
      fork();
      for (const listener of [...forkListeners]) listener();
    }, wait);
  }

  fork();

  return {
    name,
    openChannel() {
      if (child === null) return null;
      const { port1, port2 } = new MessageChannelMain();
      child.postMessage({ kind: 'connect' }, [port1]);
      return port2;
    },
    post(message) {
      child?.postMessage(message);
    },
    onMessage(listener) {
      messageListeners.add(listener);
      return () => messageListeners.delete(listener);
    },
    onFork(listener) {
      forkListeners.add(listener);
      return () => forkListeners.delete(listener);
    },
    stop(timeoutMs) {
      stopping = true;
      if (reforkTimer !== null) clearTimeout(reforkTimer);
      const proc = child;
      if (proc === null) return Promise.resolve();
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          mainError(`${name} did not exit in ${timeoutMs} ms: killing it`);
          proc.kill();
          resolve();
        }, timeoutMs);
        proc.once('exit', () => {
          clearTimeout(timer);
          resolve();
        });
        proc.postMessage({ kind: 'shutdown' });
      });
    },
  };
}

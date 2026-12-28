import {
  MessageChannelMain,
  utilityProcess,
  type MessagePortMain,
  type UtilityProcess,
} from 'electron';
import type { ProcessPeer } from '@live-sid/core';
import { watchForReload } from './dev-reload.js';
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
  /** Development only: a folder whose changes re-fork the process (its build output). */
  readonly reloadDir?: string | undefined;
}

/** One utility process, kept alive. Main hands out channels to it and never carries their traffic. */
export interface Utility {
  readonly name: UtilityName;
  /**
   * Gives the current process one end of a new channel, served as `peer` (who holds the other end),
   * and returns the other, for the renderer or for main's own use. Null while there is no process.
   */
  openChannel(peer: ProcessPeer): MessagePortMain | null;
  /** Gives the current process an existing port to serve as `peer`. False while there is no process. */
  attach(peer: ProcessPeer, port: MessagePortMain): boolean;
  post(message: unknown): void;
  /** Messages the process sends main itself (the smoke reply), not channel traffic. */
  onMessage(listener: (message: unknown) => void): () => void;
  /** Runs after each re-fork, so whoever held a channel to the old process can open a new one. */
  onFork(listener: () => void): () => void;
  /**
   * Shuts the current process down, forks a new one and runs the fork listeners, so a channel
   * holder opens a new channel. A deliberate restart, not a crash: it waits for no interval.
   */
  restart(timeoutMs: number): Promise<void>;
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
  let unwatch: (() => void) | null = null;
  /** Processes shut down on purpose by `restart`: their exit is not a crash. */
  const retired = new WeakSet<UtilityProcess>();

  function fork(): void {
    lastForkAt = Date.now();
    const proc = utilityProcess.fork(options.entry, [], {
      serviceName: `live-sid-${name}`,
      stdio: 'pipe',
      execArgv: [...options.execArgv],
      env: options.env,
    });
    child = proc;
    proc.once('spawn', () => mainLog(`${name} started (pid ${proc.pid})`));
    relayOutput(proc.stdout, name, (line) => console.log(line));
    relayOutput(proc.stderr, name, (line) => console.error(line));
    proc.on('message', (message) => {
      for (const listener of [...messageListeners]) listener(message);
    });
    proc.on('exit', (code) => {
      if (child === proc) child = null;
      if (stopping || retired.has(proc)) return;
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
      notifyFork();
    }, wait);
  }

  function notifyFork(): void {
    for (const listener of [...forkListeners]) listener();
  }

  function shutDown(proc: UtilityProcess, timeoutMs: number): Promise<void> {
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
  }

  fork();

  const utility: Utility = {
    name,
    openChannel(peer) {
      if (child === null) return null;
      const { port1, port2 } = new MessageChannelMain();
      child.postMessage({ kind: 'connect', peer }, [port1]);
      return port2;
    },
    attach(peer, port) {
      if (child === null) return false;
      child.postMessage({ kind: 'connect', peer }, [port]);
      return true;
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
    async restart(timeoutMs) {
      if (stopping) return;
      if (reforkTimer !== null) {
        clearTimeout(reforkTimer);
        reforkTimer = null;
      }
      const old = child;
      if (old !== null) {
        retired.add(old);
        await shutDown(old, timeoutMs);
      }
      if (stopping) return;
      mainLog(`restarting ${name}`);
      fork();
      notifyFork();
    },
    stop(timeoutMs) {
      stopping = true;
      unwatch?.();
      if (reforkTimer !== null) clearTimeout(reforkTimer);
      const proc = child;
      return proc === null ? Promise.resolve() : shutDown(proc, timeoutMs);
    },
  };

  if (options.reloadDir !== undefined) unwatch = watchForReload(utility, options.reloadDir);
  return utility;
}

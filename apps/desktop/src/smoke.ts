import { writeFileSync } from 'node:fs';
import { mainError } from './log.js';

/** Playback's answer to `{ kind: 'smoke' }`. */
export interface PlaybackSmokeReply {
  readonly binding: boolean;
  readonly worker: boolean;
  /** The analysis worker started and answered a ping. */
  readonly analysis: boolean;
  readonly outputs: number;
}

export interface SmokeResult {
  readonly ok: boolean;
  readonly storage: boolean;
  readonly midiLoaded: boolean;
  readonly analysis: boolean;
  readonly outputs: number;
  readonly window: boolean;
}

/** How long the smoke waits for everything it needs before it reports what it has. */
export const SMOKE_DEADLINE_MS = 15_000;

/** Reads playback's smoke reply from a message main received from it, or null if it is another message. */
export function parsePlaybackSmoke(message: unknown): PlaybackSmokeReply | null {
  if (typeof message !== 'object' || message === null) return null;
  const { kind, binding, worker, analysis, outputs } = message as Record<string, unknown>;
  if (kind !== 'smoke') return null;
  return {
    binding: binding === true,
    worker: worker === true,
    analysis: analysis === true,
    outputs: typeof outputs === 'number' ? outputs : -1,
  };
}

export function summarizeSmoke(input: {
  readonly storage: boolean;
  readonly playback: PlaybackSmokeReply | null;
  /** Null when there is no UI to load. */
  readonly window: boolean | null;
}): SmokeResult {
  const midiLoaded = input.playback !== null && input.playback.binding && input.playback.worker;
  const analysis = input.playback?.analysis === true;
  return {
    ok: input.storage && midiLoaded && analysis && input.window !== false,
    storage: input.storage,
    midiLoaded,
    analysis,
    outputs: input.playback?.outputs ?? -1,
    window: input.window === true,
  };
}

function within<T>(promise: Promise<T>, fallback: T, ms: number): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

/**
 * Waits for storage's load, playback's reply and (when there is a UI) the window's load, writes the
 * result to `file` and exits 0 or 1. The file carries the result, not stdout: a packaged Windows
 * app has no console attached.
 */
export async function runSmoke(options: {
  readonly file: string;
  readonly storage: Promise<boolean>;
  readonly playback: Promise<PlaybackSmokeReply | null>;
  /** Resolves true on the window's load; null when there is no UI. */
  readonly window: Promise<boolean> | null;
  readonly deadlineMs: number;
  readonly exit: (code: number) => void;
}): Promise<SmokeResult> {
  const { deadlineMs } = options;
  const [storage, playback, window] = await Promise.all([
    within(options.storage, false, deadlineMs),
    within(options.playback, null, deadlineMs),
    options.window === null ? Promise.resolve(null) : within(options.window, false, deadlineMs),
  ]);
  const result = summarizeSmoke({ storage, playback, window });
  try {
    writeFileSync(options.file, JSON.stringify(result), 'utf8');
  } catch (error) {
    mainError(`could not write the smoke result to ${options.file}: ${String(error)}`);
    options.exit(1);
    return result;
  }
  options.exit(result.ok ? 0 : 1);
  return result;
}

export type RunMode = 'development' | 'production';

export interface ModeInput {
  readonly isPackaged: boolean;
  readonly env: NodeJS.ProcessEnv;
  readonly argv: readonly string[];
  /** The command line already carries `--remote-debugging-port` (Playwright's launch does). */
  readonly hasDebugSwitch: boolean;
}

export interface Mode {
  readonly production: boolean;
  /** What the utility processes read as `LIVE_SID_MODE`. */
  readonly name: RunMode;
  /** The value for `--remote-debugging-port`, or null when main must not set one. */
  readonly debugPort: string | null;
  /** `--inspect` addresses for the utility processes, or null. */
  readonly inspect: Readonly<Record<UtilityName, string>> | null;
  readonly devServerUrl: string | null;
  /** F12 opens DevTools and renderer console output is echoed to stdout as `[ui] `. */
  readonly devTools: boolean;
  /** Replaces Electron's `userData` folder: honored by an unpackaged app only, in any mode. */
  readonly userData: string | null;
  /** Keeps the OS window frame instead of the custom top bar and window-controls overlay. */
  readonly nativeFrame: boolean;
  /**
   * Shows the window without taking the OS focus, so that a test run leaves the operator's typing
   * where it is: honored by an unpackaged app only, in any mode.
   */
  readonly quiet: boolean;
  /** Where `--smoke=<file>` writes its result. */
  readonly smokeFile: string | null;
}

export type UtilityName = 'playback' | 'storage';

const INSPECT_ADDRESS: Readonly<Record<UtilityName, string>> = {
  playback: '127.0.0.1:9230',
  storage: '127.0.0.1:9231',
};

function present(value: string | undefined): string | null {
  return value !== undefined && value !== '' ? value : null;
}

function validUrl(value: string | null): string | null {
  if (value === null) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' || url.protocol === 'https:' ? value : null;
  } catch {
    return null;
  }
}

/**
 * Resolves every environment-dependent decision once. `LIVE_SID_AS_PACKAGED` can only switch
 * development features off: a packaged app is production whatever the environment says, and
 * nothing here turns a development feature on in production.
 */
export function resolveMode(input: ModeInput): Mode {
  const { isPackaged, env, argv, hasDebugSwitch } = input;
  const production = isPackaged || env['LIVE_SID_AS_PACKAGED'] === '1';
  const smoke = argv.find((arg) => arg.startsWith('--smoke='));
  return {
    production,
    name: production ? 'production' : 'development',
    debugPort:
      production || hasDebugSwitch ? null : (present(env['LIVE_SID_DEBUG_PORT']) ?? '9222'),
    inspect: production || env['LIVE_SID_INSPECT'] === '0' ? null : INSPECT_ADDRESS,
    devServerUrl: production ? null : validUrl(present(env['LIVE_SID_DEV_SERVER_URL'])),
    devTools: !production,
    userData: isPackaged ? null : present(env['LIVE_SID_USER_DATA']),
    nativeFrame: argv.includes('--native-frame') || env['LIVE_SID_NATIVE_FRAME'] === '1',
    quiet: !isPackaged && env['LIVE_SID_SHOW'] === 'inactive',
    smokeFile: smoke === undefined ? null : present(smoke.slice('--smoke='.length)),
  };
}

/** `--inspect` for one utility process in development, and nothing otherwise: never inherited. */
export function utilityExecArgv(mode: Mode, name: UtilityName): string[] {
  return mode.inspect === null ? [] : [`--inspect=${mode.inspect[name]}`];
}

/**
 * The environment a utility process starts with. The fake MIDI outputs and the seed file are
 * development inputs: in production they are removed even when the parent carries them.
 */
export function utilityEnv(
  mode: Mode,
  parent: NodeJS.ProcessEnv,
  extra: Readonly<Record<string, string>> = {},
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...parent, ...extra, LIVE_SID_MODE: mode.name };
  if (mode.production) {
    delete env['LIVE_SID_FAKE_MIDI'];
    delete env['LIVE_SID_SEED'];
  }
  return env;
}

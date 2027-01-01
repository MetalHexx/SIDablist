import { describe, expect, it } from 'vitest';
import { resolveMode, utilityEnv, utilityExecArgv, type ModeInput } from './mode.js';

function input(overrides: Partial<ModeInput> & { env?: NodeJS.ProcessEnv } = {}): ModeInput {
  return { isPackaged: false, argv: [], hasDebugSwitch: false, env: {}, ...overrides };
}

describe('resolveMode', () => {
  it('turns development features on for an unpackaged app', () => {
    const mode = resolveMode(input({ env: { LIVE_SID_DEV_SERVER_URL: 'http://localhost:5173' } }));
    expect(mode).toMatchObject({
      production: false,
      name: 'development',
      debugPort: '9222',
      devServerUrl: 'http://localhost:5173',
      devTools: true,
    });
    expect(mode.inspect).toEqual({ playback: '127.0.0.1:9230', storage: '127.0.0.1:9231' });
  });

  it('lets the environment flag turn development features off, never on', () => {
    const asPackaged = resolveMode(
      input({
        env: {
          LIVE_SID_AS_PACKAGED: '1',
          LIVE_SID_DEBUG_PORT: '9333',
          LIVE_SID_DEV_SERVER_URL: 'http://localhost:5173',
        },
      }),
    );
    expect(asPackaged).toMatchObject({
      production: true,
      name: 'production',
      debugPort: null,
      inspect: null,
      devServerUrl: null,
      devTools: false,
    });

    const packaged = resolveMode(
      input({ isPackaged: true, env: { LIVE_SID_AS_PACKAGED: '0', LIVE_SID_DEBUG_PORT: '9333' } }),
    );
    expect(packaged.production).toBe(true);
    expect(packaged.debugPort).toBeNull();
  });

  it('does not set a debugging port when the command line already carries one', () => {
    expect(resolveMode(input({ hasDebugSwitch: true })).debugPort).toBeNull();
    expect(resolveMode(input({ env: { LIVE_SID_DEBUG_PORT: '9400' } })).debugPort).toBe('9400');
  });

  it('turns the inspectors off with LIVE_SID_INSPECT=0', () => {
    expect(resolveMode(input({ env: { LIVE_SID_INSPECT: '0' } })).inspect).toBeNull();
  });

  it('refuses a development server URL that is not http(s)', () => {
    const env = { LIVE_SID_DEV_SERVER_URL: 'file:///etc/passwd' };
    expect(resolveMode(input({ env })).devServerUrl).toBeNull();
  });

  it('honors the user-data override for an unpackaged app only, in either mode', () => {
    const env = { LIVE_SID_USER_DATA: '/tmp/ud' };
    expect(resolveMode(input({ env })).userData).toBe('/tmp/ud');
    expect(resolveMode(input({ env: { ...env, LIVE_SID_AS_PACKAGED: '1' } })).userData).toBe(
      '/tmp/ud',
    );
    expect(resolveMode(input({ isPackaged: true, env })).userData).toBeNull();
  });

  it('shows an unpackaged app quietly when asked, in either mode, and never a packaged one', () => {
    const env = { LIVE_SID_SHOW: 'inactive' };
    expect(resolveMode(input({ env })).quiet).toBe(true);
    expect(resolveMode(input({ env: { ...env, LIVE_SID_AS_PACKAGED: '1' } })).quiet).toBe(true);
    expect(resolveMode(input({ isPackaged: true, env })).quiet).toBe(false);
    expect(resolveMode(input()).quiet).toBe(false);
  });

  it('reads the native frame and smoke switches in every mode', () => {
    const argv = ['electron', '.', '--native-frame', '--smoke=out.json'];
    const mode = resolveMode(input({ isPackaged: true, argv }));
    expect(mode.nativeFrame).toBe(true);
    expect(mode.smokeFile).toBe('out.json');
    expect(resolveMode(input({ env: { LIVE_SID_NATIVE_FRAME: '1' } })).nativeFrame).toBe(true);
    expect(resolveMode(input()).nativeFrame).toBe(false);
    expect(resolveMode(input()).smokeFile).toBeNull();
  });
});

describe('utility processes', () => {
  const parent = { LIVE_SID_FAKE_MIDI: '{"outputs":[]}', LIVE_SID_SEED: 'seed.json', PATH: 'p' };

  it('passes the fake MIDI and the seed through in development', () => {
    const env = utilityEnv(resolveMode(input()), parent, { LIVE_SID_DB: 'a.db' });
    expect(env).toMatchObject({ ...parent, LIVE_SID_MODE: 'development', LIVE_SID_DB: 'a.db' });
  });

  it('removes them in production even when the parent carries them', () => {
    const mode = resolveMode(input({ env: { LIVE_SID_AS_PACKAGED: '1' } }));
    const env = utilityEnv(mode, parent);
    expect(env['LIVE_SID_MODE']).toBe('production');
    expect(env).not.toHaveProperty('LIVE_SID_FAKE_MIDI');
    expect(env).not.toHaveProperty('LIVE_SID_SEED');
    expect(env['PATH']).toBe('p');
  });

  it('inspects each process on its own port in development, and never inherits flags', () => {
    expect(utilityExecArgv(resolveMode(input()), 'playback')).toEqual(['--inspect=127.0.0.1:9230']);
    expect(utilityExecArgv(resolveMode(input()), 'storage')).toEqual(['--inspect=127.0.0.1:9231']);
    expect(
      utilityExecArgv(resolveMode(input({ env: { LIVE_SID_INSPECT: '0' } })), 'storage'),
    ).toEqual([]);
  });
});

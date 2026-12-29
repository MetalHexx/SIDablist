import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { prepareApp, type PreparedApp } from './launch.js';

interface SmokeResult {
  ok: boolean;
  storage: boolean;
  midiLoaded: boolean;
  analysis: boolean;
  outputs: number;
  window: boolean;
}

/** Runs the app with `--smoke` to its own exit and reads the file it wrote. */
async function runSmoke(app: PreparedApp): Promise<{ code: number | null; result: SmokeResult }> {
  const file = join(app.workDir, 'smoke.json');
  const child = spawn(app.executablePath, [...app.args, `--smoke=${file}`], {
    env: app.env,
    stdio: 'ignore',
  });
  // The app gives up on its own after 15 s; this only stops a hung one from outliving the test.
  const watchdog = setTimeout(() => child.kill(), 40_000);
  const code = await new Promise<number | null>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', resolve);
  }).finally(() => clearTimeout(watchdog));
  return { code, result: JSON.parse(readFileSync(file, 'utf8')) as SmokeResult };
}

describe('smoke', () => {
  let app: PreparedApp | null = null;
  afterEach(() => {
    app?.dispose();
    app = null;
  });

  it('starts storage and playback and reports them loaded, with fake MIDI and the analysis worker', async () => {
    // Playwright's own launch carries this switch; main must not push the run onto port 9222.
    app = prepareApp({
      fakeMidi: { outputs: [{ name: 'Fake SID' }] },
      args: ['--remote-debugging-port=0'],
    });
    const { code, result } = await runSmoke(app);
    expect(result).toMatchObject({
      ok: true,
      storage: true,
      midiLoaded: true,
      analysis: true,
      window: true,
    });
    expect(code).toBe(0);
    const active = join(app.userDataDir, 'DevToolsActivePort');
    if (existsSync(active)) expect(readFileSync(active, 'utf8').split('\n')[0]).not.toBe('9222');
  });

  it('runs as packaged in its own folder: a database there, and no debugging port', async () => {
    app = prepareApp({ asPackaged: true });
    const { code, result } = await runSmoke(app);
    expect(result).toMatchObject({
      ok: true,
      storage: true,
      midiLoaded: true,
      analysis: true,
      window: true,
    });
    expect(code).toBe(0);
    expect(existsSync(join(app.userDataDir, 'live-sid.db'))).toBe(true);
    expect(existsSync(join(app.userDataDir, 'DevToolsActivePort'))).toBe(false);
  });
});

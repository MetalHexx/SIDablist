// What the skill's scripts share: where the app's files are and whether it answers.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
export const stateDir = join(root, '.dev-app');
export const stateFile = join(stateDir, 'state.json');
export const logFile = join(stateDir, 'dev.log');
export const DEBUG_PORT = 9222;

/** What `pnpm dev` wrote, or null when it has not run (or was cleaned up). */
export function readState() {
  if (!existsSync(stateFile)) return null;
  try {
    return JSON.parse(readFileSync(stateFile, 'utf8'));
  } catch {
    return null;
  }
}

export function isAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

/** Whether the app's debugging port answers. */
export async function portAnswers(port) {
  try {
    const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
      signal: AbortSignal.timeout(1500),
    });
    return response.ok;
  } catch {
    return false;
  }
}

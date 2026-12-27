// Starts `pnpm dev` unless the app already runs, then reports its ports.
// Usage: node start.mjs
import { spawn } from 'node:child_process';
import { isAlive, portAnswers, readState, root } from './state.mjs';

const WAIT_MS = 60_000;

function report(prefix, state) {
  console.log(
    `${prefix}: pid ${state.pid}, debugging port ${state.debugPort}, inspectors playback ${state.inspect.playback} and storage ${state.inspect.storage}, dev server ${state.devServer}`,
  );
}

/** The state of a dev loop whose debugging port answers within the wait, or null. */
async function waitForApp() {
  const deadline = Date.now() + WAIT_MS;
  while (Date.now() < deadline) {
    const state = readState();
    if (state !== null && isAlive(state.pid) && (await portAnswers(state.debugPort))) return state;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return null;
}

const running = readState();
if (running !== null && isAlive(running.pid)) {
  if (await portAnswers(running.debugPort)) {
    report('reusing the running app', running);
    process.exit(0);
  }
  console.log('the dev loop is starting: waiting for the debugging port');
} else {
  const child = spawn('pnpm dev', {
    cwd: root,
    detached: true,
    stdio: 'ignore',
    shell: true,
    windowsHide: true,
  });
  child.unref();
  console.log('started `pnpm dev`: waiting for the debugging port');
}

const started = await waitForApp();
if (started === null) {
  console.error(
    `the debugging port did not answer in ${WAIT_MS / 1000} s: see \`node .claude/skills/dev-app/scripts/logs.mjs\``,
  );
  process.exit(1);
}
report('started the app', started);

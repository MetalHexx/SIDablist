// Whether the app runs, and on which ports. Usage: node status.mjs
import { isAlive, portAnswers, readState } from './state.mjs';

const state = readState();
const alive = state !== null && isAlive(state.pid);
const answering = alive && (await portAnswers(state.debugPort));

if (!alive) {
  console.log('not running: start it with `node .claude/skills/dev-app/scripts/start.mjs`');
} else {
  console.log(
    `${answering ? 'running' : 'starting (the debugging port does not answer yet)'}, pid ${state.pid}, since ${state.startedAt}`,
  );
  console.log(`debugging port: ${state.debugPort} (http://127.0.0.1:${state.debugPort})`);
  console.log(`inspectors: playback ${state.inspect.playback}, storage ${state.inspect.storage}`);
  console.log(`dev server: ${state.devServer}`);
}
process.exit(answering ? 0 : 1);

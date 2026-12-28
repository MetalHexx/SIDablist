import type { Environment } from 'vitest/runtime';

/**
 * Node, but transformed as the client: Svelte compiles runes for the browser only under the
 * client Vite environment, and `$effect.root` does nothing in a server build.
 */
const environment: Environment = {
  name: 'node-client',
  viteEnvironment: 'client',
  setup: () => ({ teardown: () => undefined }),
};

export default environment;

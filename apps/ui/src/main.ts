import '@live-sid/design-system/styles.css';
import { mount } from 'svelte';
import { createAppCore } from '@live-sid/core';
import App from './app/App.svelte';
import { bridge, receivePorts } from './app/bridge.js';
import { installDevHook } from './app/dev-hook.js';
import { syncChrome } from './app/chrome.js';
import { installKeyboard } from './app/keyboard.js';
import { suppressWebBehaviors } from './app/native-feel.js';

const core = createAppCore({
  newId: () => crypto.randomUUID(),
  timers: {
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (handle) => window.clearTimeout(handle as number),
  },
  log: { warn: (message) => console.warn(message), error: (message) => console.error(message) },
});

// The tokens key the macOS traffic-light inset on these two.
document.documentElement.dataset.platform = bridge?.platform ?? 'windows';
document.documentElement.dataset.frame = bridge?.frame ?? 'custom';

bridge?.onFlush(() => core.flush());
window.addEventListener('pagehide', () => void core.flush());

receivePorts(core);
installKeyboard(core, bridge);
suppressWebBehaviors();
syncChrome(core, bridge);
installDevHook(core, bridge);

const target = document.getElementById('app');
if (target === null) throw new Error('index.html has no #app element');
mount(App, { target, props: { core, bridge } });

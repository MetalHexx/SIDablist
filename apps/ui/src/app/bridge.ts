import { linkFromWebPort, type AppCore, type ShellBridge } from '@live-sid/core';

declare global {
  interface Window {
    /** The shell's bridge. Absent in a plain browser and in Storybook. */
    liveSid: ShellBridge | undefined;
  }
}

export const bridge: ShellBridge | undefined = window.liveSid;

/**
 * Hands each port the shell delivers to core. Any script on the page can post the message shape,
 * so a message counts only when it comes from this window, names a port and carries one.
 */
export function receivePorts(core: AppCore, target: Window = window): () => void {
  const onMessage = (event: MessageEvent): void => {
    if (event.source !== target) return;
    const name: unknown = (event.data as { liveSidPort?: unknown } | null)?.liveSidPort;
    const port = event.ports[0];
    if (port === undefined) return;
    if (name === 'storage') {
      core.attachStorage(linkFromWebPort(port)).catch((error: unknown) => console.error(error));
    } else if (name === 'playback') {
      core.attachPlayback(linkFromWebPort(port));
    }
  };
  target.addEventListener('message', onMessage);
  return () => target.removeEventListener('message', onMessage);
}

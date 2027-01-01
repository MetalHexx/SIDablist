import type { Link } from '../messages/link.js';
import type { PlaybackInbound, PlaybackOutbound } from '../messages/messages.js';
import type { LinkedEngineClient } from './engine-client.js';

/**
 * Links `client` to playback over `link`: its commands go out as `engine` messages, and it is handed
 * the engine's reports that arrive. Returns the disconnect, after which nothing passes either way.
 */
export function connectEngineClient(
  client: LinkedEngineClient,
  link: Link<PlaybackOutbound, PlaybackInbound>,
): () => void {
  let connected = true;
  const unsubscribe = link.onMessage((message) => {
    if (typeof message !== 'object' || message === null) return;
    switch (message.kind) {
      case 'engine-state':
        client.receiveState(message.state);
        break;
      case 'engine-tunes':
        client.receiveTunes(message.tunes, message.all);
        break;
      case 'engine-progress':
        client.receiveProgress(message.progress);
        break;
    }
  });
  client.attach((command) => {
    if (connected) link.send({ kind: 'engine', command });
  });
  return () => {
    connected = false;
    unsubscribe();
  };
}

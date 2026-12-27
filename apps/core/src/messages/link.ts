/** One end of a two-way channel of plain-data messages. `In` is what arrives, `Out` what is sent. */
export interface Link<In, Out> {
  send(message: Out): void;
  /** Returns the unsubscribe. */
  onMessage(listener: (message: In) => void): () => void;
  close(): void;
}

type PortListener = (event: { readonly data: unknown }) => void;

/** A browser `MessagePort`, structurally, so core names no DOM type. */
export interface WebPortLike {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: PortListener): void;
  removeEventListener(type: 'message', listener: PortListener): void;
  start(): void;
  close(): void;
}

/** An Electron `MessagePortMain`, structurally, so core names no Electron type. */
export interface EmitterPortLike {
  postMessage(message: unknown): void;
  on(event: 'message', listener: PortListener): unknown;
  off(event: 'message', listener: PortListener): unknown;
  start(): void;
  close(): void;
}

export function linkFromWebPort<In, Out>(port: WebPortLike): Link<In, Out> {
  return {
    send: (message) => port.postMessage(message),
    onMessage(listener) {
      const wrapped: PortListener = (event) => listener(event.data as In);
      port.addEventListener('message', wrapped);
      port.start();
      return () => port.removeEventListener('message', wrapped);
    },
    close: () => port.close(),
  };
}

export function linkFromEmitterPort<In, Out>(port: EmitterPortLike): Link<In, Out> {
  return {
    send: (message) => port.postMessage(message),
    onMessage(listener) {
      const wrapped: PortListener = (event) => listener(event.data as In);
      port.on('message', wrapped);
      port.start();
      return () => port.off('message', wrapped);
    },
    close: () => port.close(),
  };
}

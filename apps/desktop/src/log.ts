/** Main's own log lines: stdout, prefixed `[main] `. */
export function mainLog(message: string): void {
  console.log(`[main] ${message}`);
}

export function mainError(message: string): void {
  console.error(`[main] ${message}`);
}

/** A utility process already prefixes the lines it writes; anything else it prints gets the prefix. */
export function withPrefix(name: string, line: string): string {
  const prefix = `[${name}] `;
  return line.startsWith(prefix) ? line : `${prefix}${line}`;
}

/**
 * Cuts a stream's chunks into lines. A chunk can end mid-line, so the tail waits for the next
 * chunk or for `flush`.
 */
export function createLineSplitter(onLine: (line: string) => void): {
  push(chunk: string | Uint8Array): void;
  flush(): void;
} {
  let tail = '';
  const decoder = new TextDecoder();
  return {
    push(chunk) {
      tail += typeof chunk === 'string' ? chunk : decoder.decode(chunk, { stream: true });
      const lines = tail.split(/\r?\n/);
      tail = lines.pop() ?? '';
      for (const line of lines) if (line !== '') onLine(line);
    },
    flush() {
      if (tail !== '') onLine(tail);
      tail = '';
    },
  };
}

/** Re-emits a utility process's piped output, line by line, under its own prefix. */
export function relayOutput(
  stream: NodeJS.ReadableStream | null,
  name: string,
  write: (line: string) => void,
): void {
  if (stream === null) return;
  const lines = createLineSplitter((line) => write(withPrefix(name, line)));
  stream.on('data', (chunk: string | Uint8Array) => lines.push(chunk));
  stream.on('end', () => lines.flush());
}

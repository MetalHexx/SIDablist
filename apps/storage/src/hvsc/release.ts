import { open } from 'node:fs/promises';
import { decodeWindows1252 } from '@sidablist/core';

/** `HVSC.txt` opens with its release in the first lines; nothing past this many bytes is read. */
const HEAD_BYTES = 4096;
const HEAD_LINES = 40;

/** The release number named in the first lines of `HVSC.txt`, or `null` when none is. */
export function parseRelease(text: string): number | null {
  const head = text.split('\n', HEAD_LINES).join('\n');
  const found = /Release\s+(\d+)/.exec(head);
  return found ? Number(found[1]) : null;
}

export type ReleaseRead =
  { readonly state: 'read'; readonly release: number | null } | { readonly state: 'unreadable' };

/** Reads the head of `HVSC.txt` at `path`. Never throws: a file that cannot be opened is `unreadable`. */
export async function readRelease(path: string): Promise<ReleaseRead> {
  let handle;
  try {
    handle = await open(path, 'r');
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(HEAD_BYTES, size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return {
      state: 'read',
      release: parseRelease(decodeWindows1252(buffer.subarray(0, bytesRead))),
    };
  } catch {
    return { state: 'unreadable' };
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

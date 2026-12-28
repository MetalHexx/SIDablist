import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { parseRelease, readRelease } from './release.js';

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'storage-release-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('parseRelease', () => {
  it('finds the release in the first lines', () => {
    expect(parseRelease('High Voltage SID Collection\nRelease   86\n')).toBe(86);
  });

  it('ignores a release mentioned far down the file', () => {
    expect(parseRelease(`${'line\n'.repeat(100)}Release 5\n`)).toBeNull();
  });
});

describe('readRelease', () => {
  it('reads only the head of the file', async () => {
    const file = join(dir, 'HVSC.txt');
    writeFileSync(file, `Release 86\n${'x'.repeat(100_000)}`);
    expect(await readRelease(file)).toEqual({ state: 'read', release: 86 });
  });

  it('records a file with no release as read with none, and a missing file as unreadable', async () => {
    const file = join(dir, 'HVSC.txt');
    writeFileSync(file, 'nothing here');
    expect(await readRelease(file)).toEqual({ state: 'read', release: null });
    expect(await readRelease(join(dir, 'absent.txt'))).toEqual({ state: 'unreadable' });
  });
});

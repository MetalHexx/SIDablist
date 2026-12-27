import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { TOP_BAR_HEIGHT_PX } from '../tokens/sizes.js';

describe('the top bar height', () => {
  it('has one value in the CSS token and the data twin', () => {
    const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');
    const match = /--size-titlebar:\s*(\d+)px;/.exec(css);
    expect(match).not.toBeNull();
    expect(Number(match?.[1])).toBe(TOP_BAR_HEIGHT_PX);
  });
});

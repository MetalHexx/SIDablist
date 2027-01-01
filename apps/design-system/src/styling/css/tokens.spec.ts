import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CELL_ROW_HEIGHT_PX,
  GRID_ROW_HEIGHT_PX,
  TOP_BAR_HEIGHT_PX,
  TREE_ROW_HEIGHT_PX,
} from '../tokens/sizes.js';

const css = readFileSync(new URL('./tokens.css', import.meta.url), 'utf8');

describe.each([
  ['the top bar height', '--size-titlebar', TOP_BAR_HEIGHT_PX],
  ['the tree row height', '--size-tree-row', TREE_ROW_HEIGHT_PX],
  ['the grid row height', '--size-grid-row', GRID_ROW_HEIGHT_PX],
  ['the cell row height', '--size-cell-row', CELL_ROW_HEIGHT_PX],
])('%s', (_name, token, px) => {
  it('has one value in the CSS token and the data twin', () => {
    const match = new RegExp(`${token}:\\s*(\\d+)px;`).exec(css);
    expect(match).not.toBeNull();
    expect(Number(match?.[1])).toBe(px);
  });
});

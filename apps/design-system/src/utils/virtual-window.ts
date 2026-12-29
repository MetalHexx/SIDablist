export interface VirtualWindowInput {
  /** The scroll offset of the viewport, in pixels. */
  scrollTop: number;
  viewportHeight: number;
  /** The fixed height of every row, in pixels. */
  rowHeight: number;
  /** The total number of rows. */
  count: number;
  /** Rows kept rendered beyond each edge of the viewport. */
  overscan: number;
}

export interface VirtualWindow {
  /** The index of the first row to render. */
  start: number;
  /** One past the index of the last row to render. */
  end: number;
  /** The distance from the top of the list to the first rendered row, in pixels. */
  offsetTop: number;
  /** The height of the whole list, rendered or not, in pixels. */
  totalHeight: number;
}

/**
 * The slice of a fixed-row-height list that a scrolling viewport shows, widened by `overscan` rows at
 * each edge. `scrollTop` is clamped to the scrollable range, so an overscrolled or stale offset still
 * yields a window inside `[0, count]`.
 */
export function virtualWindow({
  scrollTop,
  viewportHeight,
  rowHeight,
  count,
  overscan,
}: VirtualWindowInput): VirtualWindow {
  const totalHeight = count * rowHeight;
  const top = Math.min(Math.max(0, scrollTop), Math.max(0, totalHeight - viewportHeight));
  const start = Math.max(0, Math.floor(top / rowHeight) - overscan);
  const end = Math.min(count, Math.ceil((top + viewportHeight) / rowHeight) + overscan);
  return { start, end: Math.max(start, end), offsetTop: start * rowHeight, totalHeight };
}

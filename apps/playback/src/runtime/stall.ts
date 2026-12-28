/** Holds the calling thread busy for `ms`, spinning on `performance.now()`. */
export function stall(ms: number): void {
  const end = performance.now() + ms;
  while (performance.now() < end) {
    // spin: sleeping would hand the thread back, and the point is to keep it from the deck
  }
}

import { clamp } from '@sidablist/core';
import type { Wake } from './plugs.js';

/** The wake's period is a third of the shortest lookahead among the decks that render, within these bounds. */
const MIN_WAKE_MS = 1;
const MAX_WAKE_MS = 10;

/** The lookahead to follow for a desk with nothing rendering and work still to do: the longest period. */
export const IDLE_LOOKAHEAD_MS = MAX_WAKE_MS * 3;

/** The one wake a desk runs for all its decks: started, retimed or stopped as they render. */
export class DeckWake {
  private periodUs: number | null = null;

  constructor(
    private readonly wake: Wake,
    private readonly onWake: () => void,
  ) {}

  /** Follows the shortest lookahead among the decks that render; Infinity, with none, stops the wake. */
  follow(shortestLookaheadMs: number): void {
    if (shortestLookaheadMs === Number.POSITIVE_INFINITY) {
      if (this.periodUs !== null) {
        this.wake.stop();
        this.periodUs = null;
      }
      return;
    }
    const periodUs = clamp(shortestLookaheadMs / 3, MIN_WAKE_MS, MAX_WAKE_MS) * 1000;
    if (periodUs === this.periodUs) return;
    if (this.periodUs !== null) this.wake.stop();
    this.periodUs = periodUs;
    this.wake.start(periodUs, this.onWake);
  }
}

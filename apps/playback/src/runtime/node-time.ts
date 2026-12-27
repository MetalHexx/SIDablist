import { milliseconds, type TimeSource } from '@sidablist/core';

/** The one timeline of the playback process: sink, deck, port and meter all read this clock. */
export function createNodeTime(): TimeSource {
  return { now: () => milliseconds(performance.now()) };
}

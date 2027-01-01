/**
 * How far ahead of the sound playback works. These two and the meter's late line (`LATE_AFTER_MS`)
 * are tuned together and were settled by listening on real hardware.
 */

/** How far ahead a deck renders, and how much of that its sink can still take back. */
export const LOOKAHEAD_MS = 60;

/** How far ahead of its moment the sink hands the port a frame. */
export const SCHEDULE_AHEAD_MS = 15;

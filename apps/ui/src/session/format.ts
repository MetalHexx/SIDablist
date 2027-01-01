import type { TuneFacts } from '@live-sid/core';

/** A clip's time as `m:ss`, rounded to the second; `left` marks what is still to come with a minus. */
export function timeText(seconds: number, left: boolean): string {
  const whole = Math.max(0, Math.round(seconds));
  const text = `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
  return left ? `−${text}` : text;
}

/** The turn a clip is on, `×1` on its first; blank for a tune that does not repeat. */
export function lapText(lap: number, facts: TuneFacts): string {
  return facts.repeatFrame === null ? '' : `×${lap + 1}`;
}

/** A tempo to a tenth; a dash when it is not known. */
export function tempoText(bpm: number | null): string {
  return bpm === null ? '–' : bpm.toFixed(1);
}

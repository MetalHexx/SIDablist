/** How far `value` is along the way to `max`, from 0 to 1; 0 while there is no `max` to measure it against. */
export const fraction = (value: number, max: number): number =>
  max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;

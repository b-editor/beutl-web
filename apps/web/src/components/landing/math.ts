export const clamp = (value: number, min = 0, max = 1) => Math.min(max, Math.max(min, value));

/** How far `value` has come from `from` to `to`, from 0 to 1. */
export const progress = (value: number, from: number, to: number) =>
  clamp((value - from) / (to - from));

export const mix = (from: number, to: number, t: number) => from + (to - from) * t;

/** Starts and ends at rest. */
export const smooth = (t: number) => t * t * t * (t * (6 * t - 15) + 10);

export const easeOut = (t: number) => 1 - (1 - t) ** 3;

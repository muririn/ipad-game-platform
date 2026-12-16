import { STEP_MS } from './breakout-rules';

export const emptyClock = () => ({ last: null as number | null, accumulator: 0 });
export function frameBudget(clock: ReturnType<typeof emptyClock>, timestamp: number): number {
  if (clock.last === null) { clock.last = timestamp; return 0; }
  // No giant catch-up after a long browser stall.
  clock.accumulator += Math.max(0, Math.min(timestamp - clock.last, STEP_MS * 4));
  clock.last = timestamp;
  const frames = Math.floor((clock.accumulator + 0.000001) / STEP_MS);
  clock.accumulator = Math.max(0, clock.accumulator - frames * STEP_MS);
  return frames;
}

export function boardTarget(clientX: number, left: number, width: number, logicalWidth: number) {
  return width > 0 ? Math.max(0, Math.min(logicalWidth, (clientX - left) * logicalWidth / width)) : null;
}

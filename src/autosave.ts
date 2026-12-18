export const AUTOSAVE_INTERVAL_MS = 12_000;

export function shouldAutosave(input: {
  frame: number; now: number; previous: {frame: number; dueAt: number};
  pending: boolean; unacknowledged: boolean;
}): boolean {
  return !input.pending && !input.unacknowledged &&
    input.frame > input.previous.frame && input.now >= input.previous.dueAt;
}

/** A finished run may retry a frozen request, but it cannot start another save. */
export function canAttemptSave(input: {
  playing: boolean; manual: boolean; unacknowledged: boolean; blocked: boolean;
}): boolean {
  return !input.blocked && (input.playing || (input.manual && input.unacknowledged));
}

const scopeKeys = ['repository', 'slot', 'epoch', 'assignment', 'workItem', 'worker'];
const isId = value => typeof value === 'string' && value.trim().length > 0;
const isTime = value => Number.isSafeInteger(value) && value >= 0;
const sameScope = (expected, observed) =>
  expected && observed && scopeKeys.every(key => isId(expected[key]) && expected[key] === observed[key]);

// expected comes from an independent trusted readback, not from an assignment
// notification. This function compares evidence; it does not authenticate it.
export function handoffLatencyMs(expected, terminal, start, cutoff) {
  if (!expected || !sameScope(expected.before, terminal) || !sameScope(expected.after, start)) return null;
  if (terminal.repository !== start.repository || terminal.slot !== start.slot ||
      terminal.epoch !== start.epoch || terminal.assignment === start.assignment) return null;
  if (terminal.kind !== 'terminal' || start.kind !== 'actual_start' ||
      !isId(terminal.id) || !isId(start.id) || terminal.id === start.id ||
      terminal.id !== expected.consumedTerminalId || terminal.id !== start.predecessorId ||
      start.id !== expected.acceptedStartId) return null;
  if (![expected.windowStart, cutoff, terminal.at, start.at].every(isTime) ||
      expected.windowStart > terminal.at || terminal.at > start.at || start.at > cutoff) return null;
  return start.at - terminal.at;
}

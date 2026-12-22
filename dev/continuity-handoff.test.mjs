import {expect, test} from 'vitest';
import {handoffLatencyMs} from './continuity-handoff.mjs';

const before = {repository: 'r', slot: '1', epoch: 'e', assignment: 'a', workItem: 'w1', worker: 'j'};
const after = {...before, assignment: 'b', workItem: 'w2', worker: 'k'};
const expected = {before, after, consumedTerminalId: 't', acceptedStartId: 's', windowStart: 5};
const terminal = {...before, kind: 'terminal', id: 't', at: 10};
const start = {...after, kind: 'actual_start', id: 's', at: 10, predecessorId: 't'};

test.each([
  ['same time is measured zero', expected, terminal, start, 20, 0],
  ['elapsed time', expected, terminal, {...start, at: 12}, 20, 2],
  ['inclusive window endpoints', expected, {...terminal, at: 5}, {...start, at: 20}, 20, 15],
  ...['epoch', 'assignment', 'workItem', 'worker', 'slot', 'repository', 'kind', 'predecessorId', 'id']
    .map(key => ['unknown ' + key, expected, terminal, {...start, [key]: null}, 20, null]),
  ['missing actual start', expected, terminal, null, 20, null],
  ['reversed time', expected, terminal, {...start, at: 9}, 20, null],
  ['start after window', expected, terminal, {...start, at: 21}, 20, null],
  ['finish before window', expected, {...terminal, at: 4}, start, 20, null],
  ['missing consumed receipt', {...expected, consumedTerminalId: null}, terminal, start, 20, null],
  ['different retry receipt', expected, terminal, {...start, id: 'retry'}, 20, null],
  ['same receipt used twice', {...expected, acceptedStartId: 't'}, terminal, {...start, id: 't'}, 20, null],
  ['still assigned, not started', expected, terminal, {...start, kind: 'assigned'}, 20, null],
  ['different slot despite matching snapshots', {...expected, after: {...after, slot: '2'}}, terminal, {...start, slot: '2'}, 20, null],
  ['noninteger time', expected, terminal, {...start, at: 10.5}, 20, null],
])('%s', (_label, scope, completed, begun, cutoff, value) => {
  expect(handoffLatencyMs(scope, completed, begun, cutoff)).toBe(value);
});

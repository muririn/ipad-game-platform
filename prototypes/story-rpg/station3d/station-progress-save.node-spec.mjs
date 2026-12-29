import assert from 'node:assert/strict';
import { test } from 'node:test';
import { restoreStationProgress } from './station-progress-save.mjs';

const [talk, bench, report] = [
  'station.yui.first-talk', 'station.bench.inspected', 'station.yui.reported',
];
const save = (events) => ({ namespace: 'empty-seat-station3d', version: 1, events });

for (const [events, expected] of [
  [[], null], [[talk], 1], [[talk, bench], 2], [[talk, bench, report], 3],
  [[talk, talk, bench, report, talk], 3],
  [[bench, talk], null], [[talk, report], null], [[talk, 'unknown'], null],
  [[talk, null], null], [['ticket-found'], null],
]) {
  test(JSON.stringify(events), () => {
    const input = Object.freeze(save(Object.freeze(events)));
    assert.equal(restoreStationProgress(input), expected);
  });
}
test('does not infer progress from absent or incompatible data', () => {
  for (const input of [undefined, null, { ticketFound: true },
    { ...save([talk]), namespace: 'different-game' },
    { ...save([talk]), version: '1' }, save({ 0: talk })]) {
    assert.equal(restoreStationProgress(input), null);
  }
});

import { expect, test } from 'vitest';
import { AUTOSAVE_INTERVAL_MS, shouldAutosave } from './autosave';
import { createSaveAttempt } from './local-client';

const ready = {frame: 101, now: AUTOSAVE_INTERVAL_MS, previous: {frame: 100, dueAt: AUTOSAVE_INTERVAL_MS},
  pending: false, unacknowledged: false};

test('only an advanced frame at or after the cadence starts a checkpoint',()=>{
  expect(shouldAutosave(ready)).toBe(true);
  expect(shouldAutosave({...ready,now: ready.now - 1})).toBe(false);
  expect(shouldAutosave({...ready,frame: ready.previous.frame})).toBe(false);
});

test('in-flight or uncertain work never creates a second autosave',()=>{
  expect(shouldAutosave({...ready,pending: true})).toBe(false);
  expect(shouldAutosave({...ready,unacknowledged: true})).toBe(false);
});

test('later gameplay cannot change the in-flight bytes used for a retry',()=>{
  const replay = {frames: 2, inputs: [{frame: 0, buttons: 1}]};
  const attempt = createSaveAttempt(2,'checkpoint-retry',replay);
  replay.frames++;
  replay.inputs.push({frame: 2, buttons: 5});
  expect(attempt.serialized).toBe('{"expectedRevision":2,"requestId":"checkpoint-retry","payload":{"frames":2,"inputs":[{"frame":0,"buttons":1}]}}');
});

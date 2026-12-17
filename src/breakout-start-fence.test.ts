import { describe, expect, it } from 'vitest';
import { attachBreakoutSuspension, createStartFence } from './breakout-clock';

describe('Breakout start lifecycle fence', () => {
  it('starts immediately without interruption, but not while hidden', () => {
    const fence = createStartFence();
    const start = fence.capture();
    expect(fence.mustPause(start, false)).toBe(false);
    expect(fence.mustPause(start, true)).toBe(true);
  });

  it.each(['visibilitychange', 'pagehide'])('requires explicit resume after %s during start', (event) => {
    const fence = createStartFence();
    const fakeDocument = Object.assign(new EventTarget(), {hidden: false});
    const fakeWindow = new EventTarget();
    const cleanup = attachBreakoutSuspension(fakeDocument, fakeWindow, fence.suspend);
    try {
      const delayed = fence.capture();
      fakeDocument.hidden = true;
      (event === 'visibilitychange' ? fakeDocument : fakeWindow).dispatchEvent(new Event(event));
      expect(fence.mustPause(delayed, fakeDocument.hidden)).toBe(true);
      fakeDocument.hidden = false;
      fakeDocument.dispatchEvent(new Event('visibilitychange'));
      expect(fence.mustPause(delayed, fakeDocument.hidden)).toBe(true); // returned before the answer
      expect(fence.mustPause(fence.capture(), fakeDocument.hidden)).toBe(false); // intentional fresh start
    } finally { cleanup(); }
  });

  it('discards a delayed start even if multiple transitions occurred', () => {
    const fence = createStartFence();
    const delayed = fence.capture();
    fence.suspend();
    fence.suspend();
    expect(fence.mustPause(delayed, false)).toBe(true);
  });
});

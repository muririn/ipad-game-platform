import { describe, expect, it } from 'vitest';
import { platformTitle } from './platform';
describe('app shell', () => {
  it('has a recognizable platform title', () => {
    expect(platformTitle).toBe('iPadゲーム基盤');
  });
});

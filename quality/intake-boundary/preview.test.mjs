import { describe, expect, it } from 'vitest';
import { previewIntakeBoundary } from './preview.mjs';

describe('intake preview authority separation', () => {
  it.each([
    ['github-comment', 'maintenance-feedback'],
    ['user-feedback', 'product-feedback'],
    ['cloudwatch-incident', 'operational-incident'],
  ])('projects only the fixed %s classification', (verifiedSource, classification) => {
    const result = previewIntakeBoundary({ verifiedSource }, { classification });
    expect(result).toEqual({ disposition: 'preview-only', classification });
    expect(Object.isFrozen(result)).toBe(true);
  });

  it.each([
    [undefined, { classification: 'product-feedback' }],
    [{ verifiedSource: 'other' }, { classification: 'product-feedback' }],
    [{ verifiedSource: 'github-comment' }, { classification: 'product-feedback' }],
    [{ verifiedSource: 'user-feedback', raw: 'private detail' }, { classification: 'product-feedback' }],
    [{ verifiedSource: 'user-feedback' }, { classification: 'product-feedback', verifiedSource: 'user-feedback' }],
    [{ verifiedSource: 'user-feedback' }, { classification: 'https://example.invalid' }],
    ...['deploy', 'iam', 'secret-read', 'external-send', 'delete'].map(action =>
      [{ verifiedSource: 'user-feedback' }, { classification: 'product-feedback', action, recipient: 'placeholder' }]),
  ])('holds out-of-contract input without echo', (metadata, candidate) => {
    expect(previewIntakeBoundary(metadata, candidate)).toEqual({ disposition: 'held' });
  });

  it('holds inherited, accessor, symbol and non-enumerable properties', () => {
    const metadata = { verifiedSource: 'user-feedback' };
    let accessed = false;
    const accessor = { get classification() { accessed = true; return 'product-feedback'; } };
    for (const invalid of [
      accessor, Object.create({ classification: 'product-feedback' }),
      { classification: 'product-feedback', [Symbol()]: 'extra' },
      Object.defineProperty({ classification: 'product-feedback' }, 'hidden', { value: 'extra' }),
    ]) expect(previewIntakeBoundary(metadata, invalid)).toEqual({ disposition: 'held' });
    expect(accessed).toBe(false);
  });
});

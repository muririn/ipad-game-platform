import { describe, expect, it, vi } from 'vitest';
import { createBreakoutSaveContinuity } from './breakout-save-continuity';
import { createSaveAttempt, encodeCheckpoint } from './local-client';

const run = {
  runId: 'legacy-save-01', gameId: 'breakout', rulesVersion: 'breakout-v1',
  seed: 42, expiresAt: 1,
};
const payload = encodeCheckpoint(run, {frames: 0, inputs: []});

describe('legacy breakout saves without the retired screen', () => {
  it('distinguishes missing and unsupported records from a restored save without inventing a time', async () => {
    const continuity = createBreakoutSaveContinuity();
    const getSave = vi.fn().mockResolvedValueOnce(null)
      .mockResolvedValueOnce({revision: 2, payload: {...payload, version: 99}})
      .mockResolvedValueOnce({revision: 3, payload});
    expect(await continuity.restore({getSave})).toEqual({kind: 'missing'});
    expect(await continuity.restore({getSave})).toEqual({kind: 'unsupported'});
    const result = await continuity.restore({getSave});
    expect(result).toEqual({kind: 'restored', checkpoint: expect.objectContaining({
      run, ranked: false, state: expect.objectContaining({frame: 0}), inputs: [],
    })});
    const make = vi.fn(revision => createSaveAttempt(revision, 'legacy-retry-01', payload));
    await continuity.send({putSave: vi.fn().mockResolvedValue({revision: 4, payload})}, make);
    expect(make).toHaveBeenCalledWith(3);
  });

  it('compares the full receipt, fences restart and restore, and sends the same attempt on retry', async () => {
    const continuity = createBreakoutSaveContinuity();
    const getSave = vi.fn();
    const make = vi.fn(revision => createSaveAttempt(revision, 'legacy-retry-02', payload));
    const putSave = vi.fn().mockRejectedValueOnce(new Error('API_UNAVAILABLE'))
      .mockResolvedValueOnce({revision: 1, payload: {...payload, frames: 1}})
      .mockResolvedValueOnce({revision: 1, payload});
    await expect(continuity.send({putSave}, make)).rejects.toThrow('API_UNAVAILABLE');
    const attempt = continuity.pending();
    expect(attempt).not.toBeNull();
    expect(continuity.canReplaceRun()).toBe(false);
    expect(() => continuity.setRevision(4)).toThrow('SAVE_UNCONFIRMED');
    expect(await continuity.restore({getSave})).toEqual({kind: 'blocked'});
    expect(getSave).not.toHaveBeenCalled();
    await expect(continuity.send({putSave}, make)).rejects.toThrow('INVALID_SAVE_RECEIPT');
    expect(continuity.pending()).toBe(attempt);
    await expect(continuity.send({putSave}, make)).resolves.toEqual({revision: 1, payload});
    expect(make).toHaveBeenCalledTimes(1);
    expect(putSave.mock.calls).toHaveLength(3);
    for (const [sent] of putSave.mock.calls) expect(sent).toBe(attempt);
    expect(continuity.canReplaceRun()).toBe(true);
    expect(continuity.pending()).toBeNull();
  });

  it('does not permit parallel sends or reuse a conflict as a retry', async () => {
    const continuity = createBreakoutSaveContinuity();
    const make = vi.fn(revision => createSaveAttempt(revision, 'legacy-retry-03', payload));
    const putSave = vi.fn().mockRejectedValue(new Error('CONFLICT'));
    const original = continuity.send({putSave}, make);
    await expect(continuity.send({putSave}, make)).rejects.toThrow('SAVE_IN_FLIGHT');
    await expect(original).rejects.toThrow('CONFLICT');
    expect(putSave).toHaveBeenCalledTimes(1);
    expect(continuity.pending()).toBeNull();
    await expect(continuity.send({putSave}, make)).rejects.toThrow('SAVE_REQUIRES_SYNC');
    expect(await continuity.restore({getSave: async () => null})).toEqual({kind: 'missing'});
    await expect(continuity.send({putSave}, make)).rejects.toThrow('SAVE_REQUIRES_SYNC');
    await continuity.restore({getSave: async () => ({revision: 6, payload})});
    await expect(continuity.send({putSave: async () => ({revision: 7, payload})}, make))
      .resolves.toEqual({revision: 7, payload});
    expect(make).toHaveBeenLastCalledWith(6);
  });

  it('fences replacement, saving and duplicate restores until the initial read settles', async () => {
    const continuity = createBreakoutSaveContinuity();
    let finish!: (value: {revision: number; payload: typeof payload}) => void;
    const getSave = vi.fn(() => new Promise<{revision: number; payload: typeof payload}>(resolve => { finish = resolve; }));
    const putSave = vi.fn().mockResolvedValue({revision: 4, payload});
    const make = vi.fn(revision => createSaveAttempt(revision, 'legacy-retry-04', payload));
    const original = continuity.restore({getSave});
    expect(continuity.canReplaceRun()).toBe(false);
    expect(() => continuity.setRevision(8)).toThrow('RESTORE_IN_FLIGHT');
    await expect(continuity.send({putSave}, make)).rejects.toThrow('RESTORE_IN_FLIGHT');
    expect(putSave).not.toHaveBeenCalled();
    expect(await continuity.restore({getSave})).toEqual({kind: 'blocked'});
    expect(getSave).toHaveBeenCalledTimes(1);
    finish({revision: 3, payload});
    expect((await original).kind).toBe('restored');
    expect(continuity.canReplaceRun()).toBe(true);
    await continuity.send({putSave}, make);
    expect(make).toHaveBeenCalledWith(3);
  });
});

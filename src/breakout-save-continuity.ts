import { decodeCheckpoint, verifySaveReceipt, type GameApi, type SaveAttempt } from './local-client';

type SaveApi = Pick<GameApi, 'getSave' | 'putSave'>;

/** Legacy save acknowledgement, separate from any canvas or browser state. */
export function createBreakoutSaveContinuity() {
  let pending: SaveAttempt | null = null;
  let sending = false;
  let restoring = false;
  let needsSync = false;
  let revision = 0;

  function setRevision(value: number) {
    if (pending) throw new Error('SAVE_UNCONFIRMED');
    if (restoring) throw new Error('RESTORE_IN_FLIGHT');
    revision = value;
    needsSync = false;
  }

  async function restore(api: Pick<SaveApi, 'getSave'>) {
    if (pending || restoring) return {kind: 'blocked'} as const;
    restoring = true;
    try {
      const saved = await api.getSave();
      if (!saved) return {kind: 'missing'} as const;
      const checkpoint = decodeCheckpoint(saved.payload);
      if (!checkpoint) return {kind: 'unsupported'} as const;
      revision = saved.revision;
      needsSync = false;
      return {kind: 'restored', checkpoint} as const;
    } finally {
      restoring = false;
    }
  }

  async function send(api: Pick<SaveApi, 'putSave'>, make: (revision: number) => SaveAttempt) {
    if (sending) throw new Error('SAVE_IN_FLIGHT');
    if (restoring) throw new Error('RESTORE_IN_FLIGHT');
    if (needsSync) throw new Error('SAVE_REQUIRES_SYNC');
    const attempt = pending ?? make(revision);
    pending = attempt;
    sending = true;
    try {
      const saved = verifySaveReceipt(attempt, await api.putSave(attempt));
      revision = saved.revision;
      pending = null;
      return saved;
    } catch (error) {
      if (error instanceof Error && ['CONFLICT', 'BAD_REQUEST', 'IDEMPOTENCY_MISMATCH'].includes(error.message)) {
        pending = null;
        needsSync = true;
      }
      throw error;
    } finally {
      sending = false;
    }
  }

  return {restore, send, setRevision, pending: () => pending, canReplaceRun: () => !pending && !restoring};
}

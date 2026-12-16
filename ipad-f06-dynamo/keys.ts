const MAX_SAFE_SCORE = BigInt(Number.MAX_SAFE_INTEGER);
const MAX_SEQUENCE = 10n ** 24n - 1n;
const slug = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/;

export function gameKey(gameId: string, boardId: string): string {
  if (!slug.test(gameId) || !slug.test(boardId)) throw new RangeError('Invalid game/board');
  return `SCORE#G#${gameId}#B#${boardId}`;
}

export function runKey(id: string): {PK: string; SK: string} {
  if (!slug.test(id)) throw new RangeError('Invalid run ID');
  return {PK: `SCORE#RUN#${id}`, SK: 'RUN'};
}

export function ownerKey(ownerDigest: string): string {
  if (!/^[0-9a-f]{64}$/.test(ownerDigest)) throw new RangeError('Expected a keyed owner digest');
  return `OWNER#${ownerDigest}`;
}

export function nextSequence(current: string): string {
  if (!/^[0-9]{24}$/.test(current)) throw new RangeError('Invalid sequence representation');
  const next = BigInt(current) + 1n;
  if (next > MAX_SEQUENCE) throw new RangeError('Sequence exhausted');
  return next.toString(10).padStart(24, '0');
}

export const emptySequence = '0'.repeat(24);

// DynamoDB's ascending UTF-8 sort becomes descending score, then ascending acceptance.
export function rankKey(score: number, sequence: string): string {
  if (!Number.isSafeInteger(score) || score < 0 ||
      !/^[0-9]{24}$/.test(sequence) || sequence === emptySequence) {
    throw new RangeError('Invalid score or acceptance sequence');
  }
  return `RANK#${(MAX_SAFE_SCORE - BigInt(score)).toString(10).padStart(16, '0')}#${sequence}`;
}

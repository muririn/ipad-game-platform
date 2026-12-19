import { Buffer } from 'node:buffer';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { DynamoDBDocumentClient } from '@aws-sdk/lib-dynamodb';
import { DynamoSaveStore, SaveUnavailable } from '../../ipad-f05-dynamo/dynamo-save-store.ts';
import { SaveService } from '../../ipad-f05/save-service.ts';
import { sdkDocumentPort } from '../../ipad-f06-dynamo/sdk-document-port.ts';
import { DynamoScoreStorage, StorageError } from '../../ipad-f06-dynamo/storage.ts';
import { limits, parseFinishSubmission, ScoreError } from '../../ipad-f06/score-input.ts';
import { BREAKOUT_GAME_ID, breakoutScoreRules } from '../../src/breakout-rules.ts';
import { createHandler, type RuntimeOptions } from './handler.ts';

import { ScoreOwnerDirectory } from './score-owner-directory.ts';

type ProductionConfig = Omit<RuntimeOptions, 'games'> & Readonly<{
  dataTable: string;
}> & (
  | Readonly<{scoreOwnerMode?: 'hmac-v1'; scoreOwnerKeyHex: string}>
  | Readonly<{scoreOwnerMode: 'opaque-greenfield'; scoreOwnerKeyHex?: never}>
);
const tablePattern = /^[A-Za-z0-9_.-]{3,255}$/;

export function readProductionConfig(env: NodeJS.ProcessEnv): ProductionConfig {
  const base = {
    origin: env.APP_ORIGIN ?? '',
    issuer: env.COGNITO_ISSUER ?? '',
    clientId: env.COGNITO_CLIENT_ID ?? '',
    readScope: env.API_READ_SCOPE ?? '',
    writeScope: env.API_WRITE_SCOPE ?? '',
    dataTable: env.GAME_DATA_TABLE_NAME ?? '',
    ...(env.HOME_TOUR_OWNER_SUB !== undefined ? {homeTourOwnerSub:env.HOME_TOUR_OWNER_SUB} : {}),
    ...(env.HOME_TOUR_SITES_URL !== undefined ? {homeTourUrl:env.HOME_TOUR_SITES_URL} : {}),
  };
  const mode = env.SCORE_OWNER_MODE;
  const key = env.SCORE_OWNER_KEY_HEX;
  if (Object.keys(env).some(name => name.startsWith('SCORE_OWNER_') &&
      name !== 'SCORE_OWNER_MODE' && name !== 'SCORE_OWNER_KEY_HEX')) {
    throw new Error('Invalid production score owner configuration');
  }
  if (mode === 'opaque-greenfield' && key === undefined) return {...base, scoreOwnerMode: mode};
  if ((mode === undefined || mode === 'hmac-v1') && typeof key === 'string' &&
      /^[0-9a-f]{64}$/i.test(key) && !/^0+$/.test(key)) {
    return {...base, scoreOwnerMode: 'hmac-v1', scoreOwnerKeyHex: key};
  }
  throw new Error('Invalid production score owner configuration');
}

/** Scope the two existing adapters' SDK sends without mutating the warm client or their timers. */
function requestClient(client: DynamoDBDocumentClient, parent: AbortSignal): DynamoDBDocumentClient {
  const send = ((command: unknown, options: {abortSignal?: AbortSignal} = {}) => {
    const abortSignal = options.abortSignal ? AbortSignal.any([parent, options.abortSignal]) : parent;
    abortSignal.throwIfAborted();
    return Reflect.apply(client.send, client, [command, {...options, abortSignal}]);
  }) as DynamoDBDocumentClient['send'];
  return new Proxy(client, {get: (target, key, receiver) =>
    key === 'send' ? send : Reflect.get(target, key, receiver)});
}

function saveCall<T>(work: Promise<T>): Promise<T> {
  return work.catch((error: unknown) => {
    if (error instanceof SaveUnavailable) throw Object.assign(new Error('RETRY_LATER'), {code: 'RETRY_LATER'});
    throw error;
  });
}

type ScoreOwnerResolver = (owner: string, signal: AbortSignal, create: boolean) => Promise<string | null>;

/** Only production adapters, scope from the HTTP authorizer and deterministic public game rules. */
export function createProductionHandler(config: ProductionConfig, client: DynamoDBDocumentClient, resolveScoreOwner?: ScoreOwnerResolver) {
  const {dataTable, scoreOwnerMode, scoreOwnerKeyHex, ...http} = config;
  const opaque = scoreOwnerMode === 'opaque-greenfield';
  if (!tablePattern.test(dataTable) || (opaque
    ? scoreOwnerKeyHex !== undefined
    : (scoreOwnerMode !== undefined && scoreOwnerMode !== 'hmac-v1') ||
      typeof scoreOwnerKeyHex !== 'string' || !/^[0-9a-f]{64}$/i.test(scoreOwnerKeyHex) || /^0+$/.test(scoreOwnerKeyHex))) {
    throw new Error('Invalid production storage configuration');
  }
  const defaultResolver: ScoreOwnerResolver = opaque ? async (owner, signal, create) => {
    const directory = new ScoreOwnerDirectory(sdkDocumentPort(requestClient(client, signal)), dataTable, http.issuer);
    return create ? directory.getOrCreate(owner, signal) : directory.lookup(owner, signal);
  } : (() => {
    const secret = Buffer.from(scoreOwnerKeyHex ?? '', 'hex');
    return async (owner: string) => createHmac('sha256', secret)
      .update('score-owner-v1\0').update(http.issuer).update('\0').update(owner).digest('hex');
  })();
  const findOwner: ScoreOwnerResolver = resolveScoreOwner ?? defaultResolver;
  const saves = (signal: AbortSignal) => new SaveService(new DynamoSaveStore(requestClient(client, signal), dataTable));
  const scores = (signal: AbortSignal) => new DynamoScoreStorage(sdkDocumentPort(requestClient(client, signal)), dataTable);
  const boardId = breakoutScoreRules.version;

  return createHandler({...http, games: [BREAKOUT_GAME_ID]}, {
    get: (owner, game, signal) => saveCall(saves(signal).get(owner, game)),
    put: (owner, game, command, signal) => saveCall(saves(signal).put(owner, game, command)),
    async start(owner, gameId, signal) {
      const durableOwner = await findOwner(owner, signal, true);
      signal.throwIfAborted();
      if (!durableOwner || !/^[0-9a-f]{64}$/.test(durableOwner)) throw Object.assign(new Error('RETRY_LATER'), {code: 'RETRY_LATER'});
      const id = randomUUID();
      const seed = randomBytes(4).readUInt32BE();
      const expiresAtMs = Date.now() + limits.lifetimeMs;
      await scores(signal).issue({id, seed, gameId, boardId, rulesVersion: breakoutScoreRules.version, expiresAtMs},
        durableOwner);
      return {runId: id, gameId, rulesVersion: breakoutScoreRules.version, seed, expiresAt: expiresAtMs};
    },
    async finish(owner, runId, input, name, signal) {
      const {replay, normalizedName, fingerprint} = parseFinishSubmission(input, name);
      try {
        const durableOwner = await findOwner(owner, signal, false);
        signal.throwIfAborted();
        if (durableOwner === null) throw new ScoreError('RUN_NOT_FOUND');
        if (!/^[0-9a-f]{64}$/.test(durableOwner)) throw Object.assign(new Error('RETRY_LATER'), {code: 'RETRY_LATER'});
        return await scores(signal).finish(runId, durableOwner, fingerprint, normalizedName, run => {
          if (run.gameId !== BREAKOUT_GAME_ID || run.boardId !== boardId ||
              run.rulesVersion !== breakoutScoreRules.version) return null;
          return breakoutScoreRules.score(run.seed, replay);
        });
      } catch (error) {
        if (error instanceof StorageError && error.code === 'INVALID_SCORE') throw new ScoreError('INVALID_REPLAY');
        throw error;
      }
    },
    ranking: (game, signal) => scores(signal).top20(game, boardId),
  });
}

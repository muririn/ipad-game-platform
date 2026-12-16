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

type BaseConfig = Omit<RuntimeOptions, 'games'> & Readonly<{dataTable: string}>;
type OwnerConfig = Readonly<
  | {scoreOwnerMode: 'opaque-greenfield'; scoreOwnerKeyHex?: never}
  | {scoreOwnerMode: 'hmac-v1'; scoreOwnerKeyHex: string}
>;
type ProductionConfig = BaseConfig & OwnerConfig;
const tablePattern = /^[A-Za-z0-9_.-]{3,255}$/;
const keyPattern = /^(?!0{64}$)[0-9a-f]{64}$/i;
const modeError = () => new Error('Invalid score owner mode configuration');

export function readProductionConfig(env: NodeJS.ProcessEnv): ProductionConfig {
  const base: BaseConfig = {
    origin: env.APP_ORIGIN ?? '',
    issuer: env.COGNITO_ISSUER ?? '',
    clientId: env.COGNITO_CLIENT_ID ?? '',
    readScope: env.API_READ_SCOPE ?? '',
    writeScope: env.API_WRITE_SCOPE ?? '',
    dataTable: env.GAME_DATA_TABLE_NAME ?? '',
  };
  const hasUnexpectedOwnerSetting = Object.keys(env).some(key =>
    key.startsWith('SCORE_OWNER_') && key !== 'SCORE_OWNER_MODE' && key !== 'SCORE_OWNER_KEY_HEX');
  if (hasUnexpectedOwnerSetting) throw modeError();
  const mode = env.SCORE_OWNER_MODE;
  if (mode === 'opaque-greenfield' && !Object.hasOwn(env, 'SCORE_OWNER_KEY_HEX')) {
    return {...base, scoreOwnerMode:mode};
  }
  const legacyKey = env.SCORE_OWNER_KEY_HEX;
  if (mode === 'hmac-v1' && typeof legacyKey === 'string' && keyPattern.test(legacyKey)) {
    return {...base, scoreOwnerMode:mode, scoreOwnerKeyHex:legacyKey};
  }
  // hmac-reference is deliberately unimplemented; it must never imply plaintext HMAC.
  throw modeError();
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

/** Only production adapters, scope from the HTTP authorizer and deterministic public game rules. */
export function createProductionHandler(config: ProductionConfig, client: DynamoDBDocumentClient) {
  const {dataTable, scoreOwnerMode, scoreOwnerKeyHex, ...http} = config;
  if (!tablePattern.test(dataTable)) throw new Error('Invalid production storage configuration');
  let findOwner: (owner: string, signal: AbortSignal, create: boolean) => Promise<string | null>;
  if (scoreOwnerMode === 'hmac-v1' && typeof scoreOwnerKeyHex === 'string' && keyPattern.test(scoreOwnerKeyHex)) {
    const secret = Buffer.from(scoreOwnerKeyHex, 'hex');
    findOwner = async owner => createHmac('sha256', secret)
      .update('score-owner-v1\0').update(http.issuer).update('\0').update(owner).digest('hex');
  } else if (scoreOwnerMode === 'opaque-greenfield' && !Object.hasOwn(config, 'scoreOwnerKeyHex')) {
    findOwner = (owner, signal, create) => {
      const directory = new ScoreOwnerDirectory(sdkDocumentPort(requestClient(client, signal)), dataTable, http.issuer);
      return create ? directory.getOrCreate(owner, signal) : directory.lookup(owner, signal);
    };
  } else throw modeError();
  const saves = (signal: AbortSignal) => new SaveService(new DynamoSaveStore(requestClient(client, signal), dataTable));
  const scores = (signal: AbortSignal) => new DynamoScoreStorage(sdkDocumentPort(requestClient(client, signal)), dataTable);
  const boardId = breakoutScoreRules.version;

  return createHandler({...http, games: [BREAKOUT_GAME_ID]}, {
    get: (owner, game, signal) => saveCall(saves(signal).get(owner, game)),
    put: (owner, game, command, signal) => saveCall(saves(signal).put(owner, game, command)),
    async start(owner, gameId, signal) {
      const durableOwner = await findOwner(owner, signal, true);
      signal.throwIfAborted();
      if (durableOwner === null) throw new Error('Missing durable owner after create');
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

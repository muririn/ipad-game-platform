import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, TransactWriteCommand } from '@aws-sdk/lib-dynamodb';
import type { DocumentPort } from './storage.ts';

const operationTimeoutMs = 2_000;
type ScalarItem = Record<string, string | number>;

function scalarItem(value: Record<string, unknown>): ScalarItem {
  const entries = Object.entries(value).map(([key, attribute]): [string, string | number] => {
    if (typeof attribute === 'string' || (typeof attribute === 'number' && Number.isSafeInteger(attribute))) {
      return [key, attribute];
    }
    throw new TypeError('Malformed DynamoDB score attribute');
  });
  return Object.fromEntries(entries);
}

/** SDK boundary only; the durable score store owns conditions, consistency, and retry policy. */
export function sdkDocumentPort(client: DynamoDBDocumentClient): DocumentPort {
  async function bounded<T>(parent: AbortSignal | undefined, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const local = AbortSignal.timeout(operationTimeoutMs);
    const signal = parent ? AbortSignal.any([parent, local]) : local;
    signal.throwIfAborted();
    try { return await run(signal); } catch (error) {
      parent?.throwIfAborted();
      if (!local.aborted) throw error;
      const timedOut = new Error('DynamoDB score operation timed out', {cause: error});
      timedOut.name = 'TimeoutError';
      throw timedOut;
    }
  }

  return {
    async get(input, signal) {
      const {Item} = await bounded(signal, (abortSignal) => client.send(new GetCommand(input), {abortSignal}));
      return Item === undefined ? {} : {Item: scalarItem(Item)};
    },
    put(input, signal) {
      return bounded(signal, (abortSignal) => client.send(new PutCommand(input), {abortSignal}));
    },
    transactWrite(input, signal) {
      return bounded(signal, (abortSignal) => client.send(new TransactWriteCommand(input), {abortSignal}));
    },
    async query(input, signal) {
      const {Items} = await bounded(signal, (abortSignal) => client.send(new QueryCommand(input), {abortSignal}));
      return Items === undefined ? {} : {Items: Items.map(scalarItem)};
    },
  };
}

/** One low-level request per store attempt; use the runtime AWS identity and deployment region. */
export function defaultScoreDocumentClient(): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient({maxAttempts: 1}));
}

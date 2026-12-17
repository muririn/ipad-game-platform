import { defaultScoreDocumentClient } from '../../ipad-f06-dynamo/sdk-document-port.ts';
import { emitRuntimeIncident } from './incident-signal.ts';
import type { HttpEvent } from './handler.ts';
import { createProductionHandler, readProductionConfig } from './production.ts';

let runtime: ReturnType<typeof createProductionHandler> | undefined;

/** AWS Lambda handler. Keep invocation restricted to the configured JWT-authenticated HTTP API. */
export async function handler(event: HttpEvent) {
  runtime ??= createProductionHandler(readProductionConfig(process.env), defaultScoreDocumentClient());
  const response = await runtime(event);
  emitRuntimeIncident(response, event.rawPath, line => { process.stdout.write(line); });
  return response;
}

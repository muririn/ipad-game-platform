import {emitRuntimeIncident} from '../../server/runtime/incident-signal.ts';

type RuntimeEvent = Readonly<{rawPath: string}>;
type RuntimeResponse = Readonly<{statusCode: number; body: string}>;
type Handler<E, R> = (event: E) => Promise<R>;
type StageSink = Readonly<{
  mode: 'reviewed-incident-stage';
  writeLine: (line: string) => void;
}>;

// For a future, explicitly enrolled entrypoint only. The production entrypoint
// does not import this. Do not infer enrollment from environment variables.
export function stageRuntimeObservation<E extends RuntimeEvent, R extends RuntimeResponse>(
  run: Handler<E,R>,
  stage?: StageSink,
): Handler<E,R> {
  if (stage?.mode !== 'reviewed-incident-stage' || typeof stage.writeLine !== 'function') return run;
  const writeLine = stage.writeLine;
  return async event => {
    const response = await run(event);
    emitRuntimeIncident(response,event.rawPath,writeLine);
    return response;
  };
}

type Response = Readonly<{statusCode: number; body: string}>;
type Signal = Readonly<{
  code: 'SAVE_CHECK_FAILED' | 'RANK_CHECK_FAILED' | 'NETWORK_TIMEOUT' | 'UNHANDLED_FAILURE';
  severity: 'warning' | 'error';
}>;
function classify(response: Response, path: string): Signal | undefined {
  // Only inspect a fixed status and locally generated error body; no headers or payload.
  if (response.statusCode === 500) return {code:'UNHANDLED_FAILURE', severity:'error'};
  if (response.statusCode === 504 && response.body === '{"code":"TIMEOUT"}') {
    return {code:'NETWORK_TIMEOUT', severity:'warning'};
  }
  if (response.statusCode === 503 && response.body === '{"code":"RANKING_UNAVAILABLE"}') {
    return {code:'RANK_CHECK_FAILED', severity:'warning'};
  }
  if (response.statusCode === 503 && response.body === '{"code":"RETRY_LATER"}' &&
      /^\/api\/games\/[A-Za-z0-9][A-Za-z0-9_-]{0,63}\/save$/.test(path)) {
    return {code:'SAVE_CHECK_FAILED', severity:'warning'};
  }
}
export function emitRuntimeIncident(response: Response, path: string, write: (line: string) => void): void {
  try {
    const signal = classify(response, path);
    if (signal) write(JSON.stringify({schema:'ipad-game.incident.v1', ...signal}) + '\n');
  } catch {
    // Telemetry must never change the API response or append raw error information.
  }
}

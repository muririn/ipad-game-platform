const fail = (): never => { throw new Error('INVALID_REPLY'); };

/** Bound decoded bytes even when transfer length is missing or compressed. */
export async function readBoundedJson(response: Response, limit: number, signal: AbortSignal): Promise<unknown> {
  const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  const declared = response.headers.get('content-length');
  if (contentType !== 'application/json' || !response.body ||
      (declared !== null && (!/^\d+$/.test(declared) || +declared > limit))) return fail();
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal:true});
  const parts: string[] = [];
  let bytes = 0;
  let done = false;
  try {
    for (;;) {
      signal.throwIfAborted();
      const chunk = await reader.read();
      signal.throwIfAborted();
      if (chunk.done) { done = true; break; }
      bytes += chunk.value.byteLength;
      if (bytes > limit) return fail();
      parts.push(decoder.decode(chunk.value, {stream:true}));
    }
    parts.push(decoder.decode());
    return JSON.parse(parts.join('')) as unknown;
  } catch {
    return fail();
  } finally {
    if (!done) void reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

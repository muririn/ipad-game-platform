import {afterEach,expect,it,vi} from 'vitest';
import {createProductionGameApi} from './game-api';

function fixture() {
  const lifetime=new AbortController();
  const invalidate=vi.fn(()=>lifetime.abort());
  const send=vi.fn<typeof fetch>();
  const api=createProductionGameApi({accessToken:()=>lifetime.signal.aborted ? null : 'fixture.only.token',
    signal:lifetime.signal,invalidate},send);
  return {api,send,lifetime,invalidate};
}
afterEach(()=>vi.useRealTimers());
it('does not let the server-supplied error text or transport exceptions reach the UI',async()=>{
  const {api,send}=fixture();
  send.mockResolvedValueOnce(Response.json({code:'private value'},{status:500}));
  await expect(api.getSave()).rejects.toThrow(/^API_UNAVAILABLE$/);
  send.mockRejectedValueOnce(new Error('private transport value'));
  await expect(api.getSave()).rejects.toThrow(/^API_UNAVAILABLE$/);
  send.mockResolvedValueOnce(Response.json({code:'CONFLICT'},{status:409}));
  await expect(api.putSave({serialized:'{}'})).rejects.toThrow(/^CONFLICT$/);
});
it('clears the session on auth denial and avoids a second call',async()=>{
  const {api,send,invalidate}=fixture();
  send.mockResolvedValueOnce(new Response(null,{status:401}));
  await expect(api.getRanking()).rejects.toThrow(/^AUTH_REQUIRED$/);
  expect(invalidate).toHaveBeenCalledOnce();
  await expect(api.getRanking()).rejects.toThrow(/^AUTH_REQUIRED$/);
  expect(send).toHaveBeenCalledOnce();
});
it('abandons an adapter that ignores abort and discards subsequent responses',async()=>{
  const {api,send,lifetime}=fixture();
  let resolve!: (response:Response)=>void;
  send.mockImplementation(()=>new Promise<Response>(r=>{resolve=r;}));
  const result=expect(api.getSave()).rejects.toThrow(/^AUTH_REQUIRED$/);
  lifetime.abort();
  await result;
  expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  resolve(Response.json(null));
  await expect(api.getSave()).rejects.toThrow(/^AUTH_REQUIRED$/);
});
it('times out at the API boundary even if transport does not abort',async()=>{
  vi.useFakeTimers();
  const {api,send}=fixture();
  send.mockImplementation(()=>new Promise<Response>(()=>{}));
  const result=expect(api.getSave()).rejects.toThrow(/^API_TIMEOUT$/);
  await vi.advanceTimersByTimeAsync(8_000);
  await result;
  expect(send.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
});

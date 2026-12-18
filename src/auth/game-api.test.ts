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

it('preserves an accepted finish receipt when ranking fails and retries only the ranking read',async()=>{
  const {api,send}=fixture();
  send.mockResolvedValueOnce(Response.json({score:300}));
  send.mockResolvedValueOnce(Response.json({code:'RANKING_UNAVAILABLE'},{status:503}));
  const board=[{rank:1,displayName:'試験プレイヤー',score:300}];
  send.mockResolvedValueOnce(Response.json(board));
  const receipt=await api.finishRun('rank-run',{frames:240,inputs:[]});
  await expect(api.getRanking()).rejects.toThrow(/^RANKING_UNAVAILABLE$/);
  expect(receipt).toEqual({score:300});
  await expect(api.getRanking()).resolves.toEqual(board);
  expect(send.mock.calls.map(([path,init])=>[path,init?.method])).toEqual([
    ['/api/runs/rank-run/finish','POST'],
    ['/api/games/breakout/ranking','GET'],
    ['/api/games/breakout/ranking','GET'],
  ]);
});

it('does not acknowledge a stale revision or other payload on the authenticated endpoint', async () => {
  const {api,send,invalidate}=fixture();
  const attempt={serialized:'{"expectedRevision":5,"requestId":"fixture-0001","payload":{"frames":42,"inputs":[1,2]}}'};
  send.mockResolvedValueOnce(Response.json({revision:5,payload:{frames:42,inputs:[1,2]}}));
  send.mockResolvedValueOnce(Response.json({revision:6,payload:{frames:42,inputs:[2,1]}}));
  send.mockResolvedValueOnce(Response.json({revision:6,payload:{inputs:[1,2],frames:42}}));
  await expect(api.putSave(attempt)).rejects.toThrow(/^INVALID_SAVE_RECEIPT$/);
  await expect(api.putSave(attempt)).rejects.toThrow(/^INVALID_SAVE_RECEIPT$/);
  await expect(api.putSave(attempt)).resolves.toMatchObject({revision:6});
  expect(send.mock.calls.map(([,request])=>request?.body)).toEqual(Array(3).fill(attempt.serialized));
  expect(invalidate).not.toHaveBeenCalled();
});

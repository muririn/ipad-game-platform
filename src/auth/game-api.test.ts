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

it('keeps the server tie order and does not expose extra identity fields', async () => {
  const {api,send}=fixture();
  send.mockResolvedValueOnce(Response.json([
    {rank:1,displayName:'先に確定',score:800,owner:'private-id-1',savedAt:1},
    {rank:2,displayName:'後に確定',score:800,owner:'private-id-2',savedAt:2},
    {rank:3,displayName:'次の記録',score:700},
  ]));
  await expect(api.getRanking()).resolves.toEqual([
    {rank:1,displayName:'先に確定',score:800},
    {rank:2,displayName:'後に確定',score:800},
    {rank:3,displayName:'次の記録',score:700},
  ]);
});

it('rejects inconsistent rank or score order instead of silently reordering', async () => {
  const {api,send}=fixture();
  send.mockResolvedValueOnce(Response.json([{rank:1,displayName:'A',score:200},{rank:2,displayName:'B',score:300}]));
  await expect(api.getRanking()).rejects.toThrow(/^API_UNAVAILABLE$/);
  send.mockResolvedValueOnce(Response.json([{rank:1,displayName:'A',score:300},{rank:1,displayName:'B',score:300}]));
  await expect(api.getRanking()).rejects.toThrow(/^API_UNAVAILABLE$/);
});

it('keeps timeout retries on the same finish run and relays expiry without a ranking mutation', async () => {
  const {api,send}=fixture();
  const play={frames:240,inputs:[]};
  send.mockRejectedValueOnce(new Error('unknown transport response'));
  await expect(api.finishRun('same-run',play)).rejects.toThrow(/^API_UNAVAILABLE$/);
  send.mockResolvedValueOnce(Response.json({score:800}));
  await expect(api.finishRun('same-run',play)).resolves.toEqual({score:800});
  expect(send.mock.calls[1]?.[0]).toBe(send.mock.calls[0]?.[0]);
  expect(send.mock.calls[1]?.[1]?.body).toBe(send.mock.calls[0]?.[1]?.body);
  send.mockResolvedValueOnce(Response.json({code:'RUN_EXPIRED'},{status:410}));
  await expect(api.finishRun('expired-run',play)).rejects.toThrow(/^RUN_EXPIRED$/);
  expect(send.mock.calls.map(([path,init])=>[path,init?.method])).toEqual([
    ['/api/runs/same-run/finish','POST'],
    ['/api/runs/same-run/finish','POST'],
    ['/api/runs/expired-run/finish','POST'],
  ]);
});
it('checks the private card with a fixed request and never exposes invalid destinations',async()=>{
  const {api,send,invalidate}=fixture();
  const url='https://fixture.demo.chatgpt.site';
  send.mockResolvedValueOnce(Response.json({url}));
  await expect(api.getPrivateHomeTour()).resolves.toBe(url+'/');
  expect(send.mock.calls[0]).toEqual(['/api/private-apps/home-tour',expect.objectContaining({
    method:'GET', redirect:'error', cache:'no-store', referrerPolicy:'no-referrer',
    headers:{Authorization:'Bearer fixture.only.token'},
  })]);
  for(const status of [401,403,404,500,201]){
    send.mockResolvedValueOnce(Response.json({url},{status}));
    await expect(api.getPrivateHomeTour()).resolves.toBeNull();
  }
  for(const target of [url+'.invalid',url+'/path',url+'?data=1','https://user@fixture.demo.chatgpt.site',url+'\n']){
    send.mockResolvedValueOnce(Response.json({url:target}));
    await expect(api.getPrivateHomeTour()).resolves.toBeNull();
  }
  expect(invalidate).not.toHaveBeenCalled();
});
it('discards a private link received after logout',async()=>{
  const {api,send,lifetime}=fixture();
  let respond!:(response:Response)=>void;
  send.mockImplementation(()=>new Promise<Response>(resolve=>{respond=resolve;}));
  const pending=api.getPrivateHomeTour();
  lifetime.abort();
  respond(Response.json({url:'https://fixture.demo.chatgpt.site'}));
  await expect(pending).resolves.toBeNull();
});

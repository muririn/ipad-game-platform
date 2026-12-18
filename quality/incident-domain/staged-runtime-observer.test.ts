import {expect,it,vi} from 'vitest';
import {stageRuntimeObservation} from './staged-runtime-observer';

it('untouched default returns exact handler and response promise without sink or extra scheduling', async () => {
  const response = {statusCode:503,body:'{"code":"RETRY_LATER"}'};
  const pending = Promise.resolve(response);
  const run = vi.fn<(event: {rawPath:string})=>typeof pending>(()=>pending);
  const path = {rawPath:'/api/games/breakout/save'};
  expect(stageRuntimeObservation(run)).toBe(run);
  expect(stageRuntimeObservation(run)(path)).toBe(pending);
  expect(await pending).toBe(response);
});
it('explicit stage gets bounded signal only and a failed writer cannot change the API outcome', async () => {
  const response={statusCode:503,body:'{"code":"RETRY_LATER"}'};
  const run=vi.fn<(event: {rawPath:string})=>Promise<typeof response>>(async ()=>response);
  const writeLine=vi.fn<(line:string)=>void>(()=>{throw new Error('private transport');});
  const observed=stageRuntimeObservation(run,{mode:'reviewed-incident-stage',writeLine});
  await expect(observed({rawPath:'/api/games/private-game/save'})).resolves.toBe(response);
  expect(writeLine).toHaveBeenCalledExactlyOnceWith('{"schema":"ipad-game.incident.v1","code":"SAVE_CHECK_FAILED","severity":"warning"}\n');
  writeLine.mockClear();
  const error = new Error('fixture failed request');
  run.mockRejectedValueOnce(error);
  await expect(observed({rawPath:'/api/games/private-game/save'})).rejects.toBe(error);
  expect(writeLine).not.toHaveBeenCalled();
});

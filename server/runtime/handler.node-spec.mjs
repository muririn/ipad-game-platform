import { Buffer } from 'node:buffer';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandler } from './handler.ts';

const cfg = {origin:'https://arcade.example',issuer:'https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_fixture',clientId:'fixtureApp',readScope:'game/read',writeScope:'game/write',games:['breakout']};
function event(method='GET', path='games/breakout/save', sub='player-a', body) {
  return {version:'2.0',rawPath:'/api/'+path,headers:{'content-type':'application/json'},
    body:body===undefined?undefined:JSON.stringify(body),requestContext:{http:{method},authorizer:{jwt:{
      scopes:[cfg.readScope,cfg.writeScope],
      claims:{iss:cfg.issuer,client_id:cfg.clientId,sub,token_use:'access',exp:String(Math.floor(Date.now()/1000)+600)},
    }}}};
}
const saveCmd={expectedRevision:0,requestId:'request-id-1',payload:{level:7}};
const finishCmd={displayName:'player',replay:{frames:60,inputs:[]}};
const failure=code=>Object.assign(new Error('not for clients'),{code});
function fixture(extra={},options={}) {
  const records=new Map();
  const calls=[];
  const ports={
    async get(owner,game){calls.push('get');return records.get([owner,game].join('/'))??null;},
    async put(owner,game,input){
      calls.push('put');
      const key=[owner,game].join('/');
      const record={revision:1,payload:input.payload,owner};
      records.set(key,record);return record;
    },
    async start(owner,gameId){calls.push('start');return {runId:'run1',gameId,seed:7,rulesVersion:'v1',expiresAt:9999999999999,owner};},
    async finish(owner,runId){calls.push('finish');if(owner!=='player-a'||runId!=='run1')throw failure('RUN_NOT_FOUND');return {score:10,owner};},
    async ranking(){calls.push('ranking');return [{rank:1,score:10,displayName:'player',owner:'player-a'}];},
    ...extra,
  };
  const handler=createHandler({...cfg,...options},ports);
  return {calls, send:async (input,status=200)=> {
    const out=await handler(input);
    assert.equal(out.statusCode,status,out.body);
    assert.equal(out.headers['Cache-Control'],'no-store');
    assert.equal(out.headers['X-Content-Type-Options'],'nosniff');
    return JSON.parse(out.body);
  }};
}

test('cloned session resumes, other verified player sees no save, extra fields stripped',async()=>{
  const {send}=fixture();
  const saved={revision:1,payload:saveCmd.payload};
  assert.deepEqual(await send(event('PUT',undefined,'player-a',saveCmd)),saved);
  assert.deepEqual(await send(event()),saved);
  assert.equal(await send(event('GET',undefined,'player-b')),null);
});
test('run ownership, approved finish receipt and rank projection',async()=>{
  const {send}=fixture();
  assert.deepEqual(await send(event('POST','games/breakout/runs'),201),{
    runId:'run1',gameId:'breakout',seed:7,rulesVersion:'v1',expiresAt:9999999999999});
  await send(event('POST','runs/run1/finish','player-b',finishCmd),404);
  assert.deepEqual(await send(event('POST','runs/run1/finish','player-a',finishCmd)),{score:10});
  assert.deepEqual(await send(event('GET','games/breakout/ranking')),[{rank:1,score:10,displayName:'player'}]);
});
test('no token fallback, wrong issuer/client/use/expiry/sub and absent scope rejected before ports',async()=>{
  const {send,calls}=fixture();
  const absent=event();delete absent.requestContext.authorizer;
  absent.headers.authorization='Bearer fixture';
  await send(absent,401);
  for(const patch of [{iss:'other'},{client_id:'other'},{token_use:'id'},{exp:0},{exp:1.1},{sub:'other player'}]){
    const e=event();Object.assign(e.requestContext.authorizer.jwt.claims,patch);await send(e,401);
  }
  const w=event('PUT',undefined,'player-a',saveCmd);
  w.requestContext.authorizer.jwt.scopes=[cfg.readScope];await send(w,403);
  assert.deepEqual(calls,[]);
});
test('owner inputs, MIME, origin, query, sizes, unknown games and routes fail closed',async()=>{
  const {send,calls}=fixture();
  for(const h of [{origin:'null'},{origin:'https://other.example'},{'sec-fetch-site':'cross-site'}]) await send({...event(),headers:h},403);
  await send({...event(),headers:{'x-owner-id':'other'}},400);
  await send({...event(),rawQueryString:'owner=other'},400);
  await send(event('PUT',undefined,'player-a',{...saveCmd,owner:'other'}),400);
  await send({...event('PUT'),headers:{'Content-Type':'text/plain'}},415);
  await send({...event('PUT'),body:'a'.repeat(96*1024+1)},413);
  await send({...event('POST','runs/run1/finish'),body:'あ'.repeat(90000)},413);
  await send({...event('GET'),body:'{}'},400);
  await send(event('GET','games/newgame/save'),404);
  await send(event('GET','unknown'),404);
  await send(event('DELETE'),405);
  assert.deepEqual(calls,[]);
});
test('valid base64 accepted; malformed base64, bad UTF-8 and truncated JSON fail',async()=>{
  const {send}=fixture();const e={...event('PUT'),isBase64Encoded:true};
  const raw=Buffer.from(JSON.stringify(saveCmd));
  await send({...e,body:raw.toString('base64')});
  for(const body of ['not:base64',Buffer.from([0xff]).toString('base64'),Buffer.from('{').toString('base64')]) await send({...e,body},400);
});
test('unrecognized client errors never leak; conflicts/status are preserved',async()=>{
  for(const [code,status] of [['CONFLICT',409],['IDEMPOTENCY_MISMATCH',409],['RUN_EXPIRED',410],['INVALID_SCORE',422],['RANKING_UNAVAILABLE',503],['private-detail',500]]){
    const {send}=fixture({async get(){throw failure(code);}});
    assert.deepEqual(await send(event(),status),{code:status===500?'INTERNAL_ERROR':code});
  }
});
test('a stalled dependency receives abort and cannot hold a response indefinitely',async()=>{
  let aborted=false;
  const {send}=fixture({get(_owner,_game,signal){return new Promise((_,reject)=>{signal.addEventListener('abort',()=>{aborted=true;reject(new Error('aborted'));},{once:true});});}},{deadlineMs:15});
  assert.deepEqual(await send(event(),504),{code:'TIMEOUT'});assert.ok(aborted);
});
test('HTTPS and dedicated configuration are required',()=>{
  for(const patch of [{origin:'http://example.com'},{origin:cfg.origin+'/'},{issuer:'other'},{readScope:cfg.writeScope},{games:[]},{deadlineMs:0}])assert.throws(()=>fixture({},patch),/Invalid runtime/);
});
test('private home-tour route is owner-only and fails closed',async()=>{
  const path='private-apps/home-tour';
  const url='https://home-tour.fixture.chatgpt.site';
  const options={homeTourOwnerSub:'player-a',homeTourUrl:url};
  const {send,calls}=fixture({},options);
  assert.deepEqual(await send(event('GET',path)),{url});
  assert.deepEqual(await send(event('GET',path,'player-b'),404),{code:'NOT_FOUND'});
  const missing=event('GET',path);delete missing.requestContext.authorizer;
  await send(missing,401);
  const expired=event('GET',path);expired.requestContext.authorizer.jwt.claims.exp='1';
  await send(expired,401);
  const wrongScope=event('GET',path);wrongScope.requestContext.authorizer.jwt.scopes=[cfg.writeScope];
  await send(wrongScope,403);
  await send({...event('GET',path),headers:{'x-owner-id':'player-a'}},400);
  await send({...event('GET',path),rawQueryString:'owner=player-a'},400);
  await send(event('GET',path+'/'),404);
  await send(event('POST',path),405);
  for(const value of [undefined,url+'.invalid','https://user@home-tour.fixture.chatgpt.site',url+':443',url+'/other',url+'?x=1',url+'\n']){
    await fixture({}, {...options,homeTourUrl:value}).send(event('GET',path),404);
  }
  await fixture({}, {...options,homeTourOwnerSub:undefined}).send(event('GET',path),404);
  assert.deepEqual(calls,[]);
});

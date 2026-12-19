import {BREAKOUT_GAME_ID, breakoutScoreRules, type BreakoutReplay} from '../breakout-rules';
import {verifySaveReceipt, type LocalRun, type LocalSave, type RankEntry, type SaveAttempt} from '../local-client';
import {readBoundedJson} from './bounded-json';

const game = '/api/games/' + BREAKOUT_GAME_ID;
const authFailure = () => new Error('AUTH_REQUIRED');
const unavailable = () => new Error('API_UNAVAILABLE');
const knownCodes = new Set(['CONFLICT','BAD_REQUEST','IDEMPOTENCY_MISMATCH','RUN_EXPIRED',
  'RUN_NOT_FOUND','INVALID_REPLAY','INVALID_SCORE','THROTTLED','RETRY_LATER','RANKING_UNAVAILABLE','TIMEOUT']);
type Session = {accessToken(): string | null; signal: AbortSignal; invalidate(): void};

function fields(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw unavailable();
  return value as Record<string, unknown>;
}
const safeId = (s: unknown): s is string => typeof s === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(s);
function integer(n: unknown, min: number, max = Number.MAX_SAFE_INTEGER): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max;
}
function run(value: unknown): LocalRun {
  const {runId,gameId,rulesVersion,seed,expiresAt} = fields(value);
  if (!safeId(runId) || gameId !== BREAKOUT_GAME_ID || rulesVersion !== breakoutScoreRules.version ||
      !integer(seed,0,0xffffffff) || !integer(expiresAt,1)) throw unavailable();
  return {runId,gameId,rulesVersion,seed,expiresAt};
}
function save(value: unknown): LocalSave {
  const {revision,payload} = fields(value);
  if (!integer(revision,1) || payload === undefined) throw unavailable();
  return {revision,payload};
}
function score(value: unknown): {score:number} {
  const {score} = fields(value);
  if (!integer(score,0)) throw unavailable();
  return {score};
}
function ranking(value: unknown): RankEntry[] {
  if (!Array.isArray(value) || value.length > 20) throw unavailable();
  let previousScore = Number.POSITIVE_INFINITY;
  return value.map((row,index) => {
    const {rank,displayName,score} = fields(row);
    if (rank !== index+1 || typeof displayName !== 'string' || displayName.length > 100 ||
        !integer(score,0) || score > previousScore) throw unavailable();
    // The API owns tie-breaks; do not sort or display private metadata here.
    previousScore = score;
    return {rank,displayName,score};
  });
}

const privateTourPath = '/api/private-apps/home-tour';
function privateHomeTourUrl(value: unknown): string | null {
  if (!value || typeof value !== 'object' || !('url' in value) || typeof value.url !== 'string') return null;
  const raw = value.url;
  return raw === raw.trim() && /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.chatgpt\.site\/?$/.test(raw) ? new URL(raw).href : null;
}

/** Only this closed set of same-origin relative routes receives the bearer. */
export function createProductionGameApi(session: Session, send: typeof fetch) {
  async function request<T>(path: string, method: 'GET'|'PUT'|'POST', parse: (body:unknown)=>T, body?:string): Promise<T> {
    const token = session.accessToken();
    if (session.signal.aborted || !token || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token)) throw authFailure();
    const op = new AbortController();
    const onLogout = () => op.abort();
    session.signal.addEventListener('abort',onLogout,{once:true});
    let timedOut = false;
    const timer = setTimeout(()=> { timedOut = true; op.abort(); },8000);
    const aborted = new Promise<never>((_,reject) => {
      op.signal.addEventListener('abort',()=>reject(timedOut ? new Error('API_TIMEOUT') : authFailure()),{once:true});
    });
    async function exchange() {
      const reply = await send(path,{
        method, mode:'same-origin', credentials:'omit', redirect:'error', cache:'no-store',
        referrerPolicy:'no-referrer', signal:op.signal,
        headers:{Authorization:'Bearer '+token,...(body === undefined ? {} : {'Content-Type':'application/json'})},
        ...(body === undefined ? {} : {body}),
      });
      if (op.signal.aborted || session.accessToken() !== token) throw authFailure();
      if (path === privateTourPath && reply.status !== 200) {
        void reply.body?.cancel().catch(()=>{});
        return parse(null);
      }
      if (reply.status === 401 || reply.status === 403) {
        session.invalidate();
        throw authFailure();
      }
      const data = await readBoundedJson(reply,path === privateTourPath ? 2_048 : 131_072,op.signal);
      if (op.signal.aborted || session.accessToken() !== token) throw authFailure();
      if (!reply.ok) {
        const {code} = fields(data);
        throw new Error(typeof code === 'string' && knownCodes.has(code) ? code : 'API_UNAVAILABLE');
      }
      return parse(data);
    }
    try {
      return await Promise.race([exchange(),aborted]);
    } catch (error) {
      const code = error instanceof Error ? error.message : '';
      // Deliberately redact cause: upstream errors may contain sensitive response text.
      // eslint-disable-next-line preserve-caught-error
      if (timedOut || code === 'TIMEOUT') throw new Error('API_TIMEOUT');
      if (session.signal.aborted || code === 'AUTH_REQUIRED') throw authFailure();
      // eslint-disable-next-line preserve-caught-error
      if (knownCodes.has(code)) throw new Error(code);
      throw unavailable();
    } finally {
      clearTimeout(timer);
      session.signal.removeEventListener('abort',onLogout);
    }
  }
  return {
    getPrivateHomeTour:()=>request(privateTourPath,'GET',privateHomeTourUrl).catch(()=>null),
    startRun:()=>request(game+'/runs','POST',run),
    getSave:()=>request(game+'/save','GET',value=>value===null ? null : save(value)),
    putSave:async (attempt:SaveAttempt)=>verifySaveReceipt(attempt, await request(game+'/save','PUT',save,attempt.serialized)),
    finishRun:(runId:string,replay:BreakoutReplay)=>{
      if (!safeId(runId)) return Promise.reject(unavailable());
      return request('/api/runs/'+runId+'/finish','POST',score,JSON.stringify({replay,displayName:'プレイヤー'}));
    },
    getRanking:()=>request(game+'/ranking','GET',ranking),
  };
}

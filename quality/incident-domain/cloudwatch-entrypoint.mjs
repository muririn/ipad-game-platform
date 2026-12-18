import { parse } from './incident.ts';
import { ingestClosedMetric, readAlarmHint } from './cloudwatch-ticket.mjs';

const period = 300_000;
const minAge = 2 * period;
const maxAge = 6 * period;
const region = 'ap-northeast-1';
const namespace = 'IpadGame/Incident';
const queryId = 'closedbucket';
const floor = time => Math.floor(time / period) * period;

function time(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(value)) return;
  const parsed = Date.parse(value);
  if (Number.isFinite(parsed) && new Date(parsed).toISOString().replace('.000Z','Z') === value) return parsed;
}

function queryScope(query) {
  if (query?.region !== region || query?.namespace !== namespace || query?.statistic !== 'Sum' ||
      query?.periodSeconds !== 300 || typeof query.metricName !== 'string' ||
      !Number.isSafeInteger(query.startMs) || query.startMs < 0 || query.startMs % period !== 0 ||
      query.endMs !== query.startMs + period) return false;
  const [code,severity,extra] = query.metricName.split('-');
  return extra === undefined && !!parse(JSON.stringify({code,severity}));
}

// Bind exact AWS SDK v3 CloudWatchClient(region=Tokyo, maxAttempts=1) and GetMetricDataCommand.
// An absent point or incomplete/ambiguous page is not a zero. Neither may create an observation.
export function makeCloudWatchMetrics({client,GetMetricDataCommand,abortSignal}) {
  return {
    async readClosedSum(query) {
      if (!queryScope(query) || typeof client?.send !== 'function' ||
          typeof GetMetricDataCommand !== 'function' || !abortSignal || abortSignal.aborted) return undefined;
      try {
        const response = await client.send(new GetMetricDataCommand({
          StartTime:new Date(query.startMs),EndTime:new Date(query.endMs),ScanBy:'TimestampAscending',
          MaxDatapoints:2,MetricDataQueries:[{
            Id:queryId,ReturnData:true,MetricStat:{
              Metric:{Namespace:namespace,MetricName:query.metricName},Period:300,Stat:'Sum',
            },
          }],
        }),{abortSignal});
        const points=response?.MetricDataResults;
        const r=Array.isArray(points) && points.length===1 ? points[0] : undefined;
        const stamp=r?.Timestamps?.[0];
        const sum=r?.Values?.[0];
        if (abortSignal.aborted || response?.NextToken !== undefined || response?.Messages?.length ||
            r?.Id!==queryId || r.StatusCode!=='Complete' || r.Messages?.length || r.Timestamps?.length!==1 ||
            r.Values?.length!==1 || !(stamp instanceof Date) || stamp.getTime()!==query.startMs ||
            !Number.isSafeInteger(sum) || sum<0) return undefined;
        return sum;
      } catch {
        return undefined; // AWS exception content, arbitrary messages and ids never propagate.
      }
    },
  };
}

function plan(event, now) {
  if (!Number.isSafeInteger(now) || !event || typeof event !== 'object' || Array.isArray(event)) return;
  const alarm=readAlarmHint(event);
  if (alarm) {
    const instant=time(event.transitionAt);
    if (instant===undefined || instant>now || now-instant>maxAge-period) return;
    // The alarm is a prompt to query, never an occurrence and not proof of the exact failing bucket.
    return {alarmHint:event, windows:[floor(instant)-period]};
  }
  if (event.schema!=='ipad-game.incident-sweep.v1' || Object.keys(event).length!==4 ||
      typeof event.code!=='string' || typeof event.severity!=='string') return;
  const scheduledSignal=parse(JSON.stringify({code:event.code,severity:event.severity}));
  const scheduled=time(event.scheduledAt);
  if (!scheduledSignal || scheduled===undefined || scheduled>now || now-scheduled>2*period) return;
  // A per-signal sweep every five minutes revisits the same bucket in the following run,
  // allowing eventual publication without duplicate receipt IDs or a hot retry loop.
  return {scheduledSignal,windows:[floor(scheduled)-minAge,floor(scheduled)-minAge-period]};
}

// Lambda-compatible handler factory. The deployed entrypoint binds a dedicated operational gate,
// durable queue and scoped SDK client; without those dependencies processing is closed.
export function makeCloudWatchHandler({client,GetMetricDataCommand,queue,isOperational,clock=Date.now}={}) {
  return async (event, context) => {
    const now=clock();
    const work=plan(event,now);
    if (!work) return {state:'ignored',recorded:0};
    const remaining=context?.getRemainingTimeInMillis?.();
    if (typeof queue?.lambda!=='function' || typeof isOperational!=='function' ||
        typeof client?.send!=='function' || typeof GetMetricDataCommand!=='function' ||
        !Number.isFinite(remaining) || remaining<250) return {state:'held',recorded:0};
    const abortSignal=globalThis.AbortSignal.timeout(Math.min(1500,Math.floor(remaining)-100));
    let recorded=0;
    let deferred=false;
    let saturated=false;
    try {
      if (await isOperational(abortSignal)!==true || abortSignal.aborted) return {state:'held',recorded:0};
      const metrics=makeCloudWatchMetrics({client,GetMetricDataCommand,abortSignal});
      const boundedQueue={lambda:(id,body)=>abortSignal.aborted ? 'throttled' : queue.lambda(id,body,abortSignal)};
      for (const windowStart of work.windows) {
        if (abortSignal.aborted) return {state:saturated?'saturated':'deferred',recorded};
        if (now-windowStart<minAge) {deferred=true; continue;}
        if (now-windowStart>maxAge || windowStart<0) continue;
        const result=await ingestClosedMetric({alarmHint:work.alarmHint,scheduledSignal:work.scheduledSignal,
          windowStart,now,metrics,queue:boundedQueue});
        recorded+=result.recorded;
        // The neighboring closed window is independent and may be on its final sweep.
        if (result.state==='saturated') {saturated=true; continue;}
        if (result.state==='deferred') return {state:saturated?'saturated':'deferred',recorded};
        if (result.state!=='complete') deferred=true;
      }
      return {state:saturated?'saturated':deferred?'deferred':'complete',recorded};
    } catch {
      return {state:saturated?'saturated':'deferred',recorded};
    }
  };
}

// Deployment composition can pass the actual @aws-sdk/client-cloudwatch constructors;
// the SDK itself must be pinned in the worker package by the separate deployment lane.
export function makeTokyoCloudWatchHandler({CloudWatchClient,GetMetricDataCommand,...bindings}={}) {
  const client=typeof CloudWatchClient==='function'
    ? new CloudWatchClient({region,maxAttempts:1})
    : undefined;
  return makeCloudWatchHandler({...bindings,client,GetMetricDataCommand});
}

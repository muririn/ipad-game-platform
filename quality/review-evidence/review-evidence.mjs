const TYPES = new Set(['source', 'synthetic_fault', 'browser_emulated', 'apple_device', 'live_readback']);
const OUTCOMES = new Set(['pass', 'fail', 'unknown']);
const slug = value => typeof value === 'string' && /^[a-z0-9-]{1,64}$/.test(value);
const sha = value => typeof value === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const timestamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(value) && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const integer = (value, min, max) => Number.isInteger(value) && value >= min && value <= max;

// Only this repo's durable owner evidence. No arbitrary or signed links.
function evidenceLink(value) {
 if (typeof value !== 'string' || value.length > 220) return null;
 const match = /^https:\/\/github\.com\/muririn\/ipad-game-platform\/(issues\/\d+(?:#issuecomment-\d+)?|pull\/\d+|actions\/runs\/\d+(?:\/job\/\d+)?)$/.exec(value);
 return match?.[0] ?? null;
}

export function normalizeReview(raw) {
 if (!raw || !slug(raw.game) || !sha(raw.build) || !slug(raw.scenario) ||
     !TYPES.has(raw.kind) || !OUTCOMES.has(raw.result)) return null;
 const known = raw.result !== 'unknown';
 const source = raw.source === null ? null : evidenceLink(raw.source);
 if ((raw.source !== null && !source) || (known && (!source || !timestamp(raw.observedAt))) ||
     (!known && raw.observedAt !== null && !timestamp(raw.observedAt))) return null;
 // Physical and live observations require a specific review record, not a PR,
 // commit or CI URL. A caller still has to authenticate the record and its author.
 if (known && ['apple_device','live_readback'].includes(raw.kind) && !/\/issues\/\d+#issuecomment-\d+$/.test(source)) return null;
 let view = null;
 if (['synthetic_fault', 'browser_emulated', 'apple_device'].includes(raw.kind)) {
  const v = raw.view;
  if (v !== null || known) {
   if (!v || !integer(v.width, 240, 4096) || !integer(v.height, 240, 4096)) return null;
   const clients = raw.kind === 'apple_device' ? ['ipad_safari', 'ipad_home_screen', 'iphone_safari', 'iphone_home_screen'] : ['chromium', 'webkit', 'firefox'];
   if (!clients.includes(v.client)) return null;
   view = {width:v.width, height:v.height, client:v.client};
  }
 } else if (raw.view !== null) return null;
 const deployment = raw.deployment ?? null;
 if (deployment !== null && (typeof deployment !== 'string' || !/^appgdep_[a-z0-9]{6,64}$/.test(deployment))) return null;
 if (raw.kind === 'live_readback' && known && deployment === null) return null;
 return {game:raw.game, build:raw.build, scenario:raw.scenario, kind:raw.kind, result:raw.result, observedAt:raw.observedAt, source, view, deployment};
}

export function summarizeReview(raw, target) {
 if (!target || !slug(target.game) || !sha(target.build) || !slug(target.scenario) || !TYPES.has(target.kind) || !timestamp(target.asOf)) return 'unknown';
 const sample = normalizeReview(raw);
 if (!sample || sample.game !== target.game || sample.build !== target.build || sample.scenario !== target.scenario || sample.kind !== target.kind) return 'unknown';
 if (!sample.observedAt || sample.observedAt > target.asOf) return 'unknown';
 if (sample.kind === 'live_readback' && sample.deployment !== target.deployment) return 'unknown';
 if (target.client !== undefined && sample.view?.client !== target.client) return 'unknown';
 if (target.view !== undefined && (!target.view || !sample.view || ['client','width','height'].some(key=>sample.view[key]!==target.view[key]))) return 'unknown';
 if (target.deployment !== undefined && sample.deployment !== target.deployment) return 'unknown';
 return sample.result;
}

export function formatReview(raw) {
 const r = normalizeReview(raw);
 if (!r) return null;
 const level = {source:'コード',synthetic_fault:'合成故障',browser_emulated:'ブラウザ試験',apple_device:'Apple実機',live_readback:'配信読戻し'}[r.kind];
 const outcome = {pass:'合格',fail:'失敗',unknown:'未計測'}[r.result];
 const label = r.view ? ` / ${r.view.client} ${r.view.width}×${r.view.height}` : '';
 const link = r.source ? ` [根拠](${r.source})` : '';
 return `- ${r.game} / ${r.scenario} / ${r.build.slice(0,12)} / ${level}${label}：${outcome}（${r.observedAt ?? '時刻未確認'}）${link}`;
}

const keys='kind,token,v,visit';
export function receiptShape(d,kind){return d!==null&&typeof d==='object'&&!Array.isArray(d)&&Object.keys(d).sort().join(',')===keys&&d.v===1&&d.kind===kind&&Number.isSafeInteger(d.visit)&&d.visit>0&&typeof d.token==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(d.token);}
export function receiptMatches(a,event,consumed,kind='clock-done'){return !consumed&&!!a&&event.source===a.source&&event.origin===a.origin&&receiptShape(event.data,kind)&&event.data.visit===a.visit&&event.data.token===a.token;}

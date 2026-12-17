export function trialDeadline(query:string):number {
 const p=new URLSearchParams(query), date=p.get('X-Amz-Date'), seconds=p.get('X-Amz-Expires');
 if(date===null&&seconds===null)return Infinity;
 const m=date?.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
 if(!m||!seconds||!/^\d{1,6}$/.test(seconds)||+seconds<1||+seconds>604800)return 0;
 const [,yr,mo,day,h,min,s]=m;
 const iso=yr+'-'+mo+'-'+day+'T'+h+':'+min+':'+s+'.000Z';
 const ts=Date.parse(iso);
 return Number.isFinite(ts)&&new Date(ts).toISOString()===iso?ts+Number(seconds)*1000:0;
}

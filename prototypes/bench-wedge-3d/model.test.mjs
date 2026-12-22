import {expect,test} from 'vitest';
import {initial,walk,pick,place,BAD,GOOD} from './model.mjs';
const drop=(s,[x,z],flags={})=>place(s,{x,z,primary:true,matched:true,...flags});
test('walk close, pick once, refuse remote and incorrect foot, fit original target',()=>{
 let s=initial();expect(pick(s)).toBe(s);
 s=pick(walk(s,-1.05,.65));expect(s.kind).toBe('held');expect(pick(s)).toBe(s);
 expect(drop(s,GOOD)).toBe(s);s=walk(s,-.30,-.06);s=drop(s,BAD);
 expect(s.rejected).toBe(1);expect(s.kind).toBe('held');expect(drop(s,BAD)).toBe(s);
 s=walk(s,.38,-.06);
 for(const flags of [{cancelled:true},{primary:false},{matched:false}])expect(drop(s,GOOD,flags)).toBe(s);
 expect(drop(s,[NaN,0])).toBe(s);expect(drop(s,[0,.42])).toBe(s);
 s=drop(s,GOOD);expect(s.kind).toBe('wedged');expect(s.line).toBe(1);
 expect(drop(s,GOOD)).toBe(s);expect(walk(s,0,0)).toBe(s);
});

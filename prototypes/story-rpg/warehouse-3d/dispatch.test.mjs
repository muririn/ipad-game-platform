import {expect,test} from 'vitest';
import {dispatchReady,canReadDispatch,initial} from './model.mjs';
test('only two returned tags and a neighboring step reveal the dispatch card',()=>{
 const ready={...initial(),placed:['tagA','tagB'],x:5,z:2};
 expect(canReadDispatch(ready)).toBe(true);
 expect(canReadDispatch({...ready,x:3,z:3})).toBe(false);
 expect(dispatchReady({...ready,placed:['tagA']})).toBe(false);
 expect(dispatchReady({...ready,held:'tagB'})).toBe(false);
});

import {test,expect} from 'vitest';
import {receiptMatches,receiptShape} from './receipt.mjs';
const source={},origin='http://127.0.0.1:8765',token='c253fd07-cb30-42ff-b31e-ac001a28b136';
const active={source,origin,token,visit:1};const data={kind:'clock-done',v:1,token,visit:1};
const event={source,origin,data};
test('exact active source, origin, version, visit and token match once',()=>{
 expect(receiptMatches(active,event,false)).toBe(true);
 expect(receiptMatches(active,event,true)).toBe(false);
 expect(receiptMatches(null,event,false)).toBe(false);
 for(const changed of [{source:{}},{origin:'null'},{origin:origin+'1'},{data:null},{data:[]},{data:{...data,v:2}},{data:{...data,visit:2}},{data:{...data,token:'a253fd07-cb30-42ff-b31e-ac001a28b136'}},{data:{...data,token:42}},{data:{...data,extra:true}},{data:{...data,kind:'clock-init'}}])expect(receiptMatches(active,{...event,...changed},false)).toBe(false);
 expect(receiptShape({...data,kind:'clock-init'},'clock-init')).toBe(true);
});

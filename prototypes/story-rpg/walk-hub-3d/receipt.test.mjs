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

test('warehouse adds no authority to the clock receipt and accepts exact dispatch once',()=>{
 const dispatch={...event,data:{...data,kind:'dispatch-done'}};
 expect(receiptMatches(active,dispatch,false,'dispatch-done')).toBe(true);
 expect(receiptMatches(active,dispatch,false)).toBe(false);
 expect(receiptMatches(active,dispatch,true,'dispatch-done')).toBe(false);
 expect(receiptMatches(active,event,false,'dispatch-done')).toBe(false);
 expect(receiptMatches(active,{...dispatch,source:{}},false,'dispatch-done')).toBe(false);
 expect(receiptMatches(active,{...dispatch,data:{...dispatch.data,visit:2}},false,'dispatch-done')).toBe(false);
});

test('ferry receipt cannot reuse clock or dispatch kind, source or earlier visit',()=>{
 const ferry={...event,data:{...data,kind:'ferry-done'}};
 expect(receiptMatches(active,ferry,false,'ferry-done')).toBe(true);
 expect(receiptMatches(active,ferry,true,'ferry-done')).toBe(false);
 expect(receiptMatches(active,ferry,false,'dispatch-done')).toBe(false);
 expect(receiptMatches(active,{...ferry,source:{}},false,'ferry-done')).toBe(false);
 expect(receiptMatches(active,{...ferry,data:{...ferry.data,visit:2}},false,'ferry-done')).toBe(false);
});

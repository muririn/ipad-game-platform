import { URL } from 'node:url';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const source=readFileSync(new URL('./game.js',import.meta.url),'utf8');
for(const [width,height] of [[390,844],[820,1180],[1180,820]]){
  for(const reduced of [false,true]){
    test(`station doorway ${width}×${height}, reduced motion ${reduced}`,()=>{
      const ids=new Map();
      let minimum=1;
      const context=new Proxy({
        globalAlpha:1,
        createLinearGradient:()=>({addColorStop(){}}),
        measureText:()=>({width:12}),
        fill(){minimum=Math.min(minimum,this.globalAlpha)},
      },{get:(target,key)=>target[key]??(()=>{})});
      const get=id=>{
        if(!ids.has(id))ids.set(id,{clientWidth:width,clientHeight:height,dataset:{},
          style:{setProperty(){}},getBoundingClientRect:()=>({left:0,top:0,width:100,height:100}),
          getContext:()=>context,focus(){},addEventListener(){}});
        return ids.get(id);
      };
      runInNewContext(source+`
        el('begin').onclick();
        P.x=4.95; P.z=-3.4;
        let time=0;
        const frame=()=>tick(time+=16);
        const walk=(dy,n)=>{
          pad.onpointerdown({pointerId:1,clientX:50,clientY:dy});
          for(let i=0;i<n;i++)frame();
          pad.onpointerup({pointerId:1});
        };
        assert.equal(free(3.85,-3.98),false);
        walk(0,43);
        assert(stationInside&&P.z<-5.2&&P.z>-5.45);
        assert(stationBlend>.8);
        assert.equal(context.globalAlpha,1);
        for(let i=0;i<5;i++){
          P.z=-3.97; frame(); assert(stationInside);
          P.z=-4.03; frame(); assert(stationInside);
        }
        P.z=-5.22; walk(100,44);
        assert(!stationInside&&P.z>-3.8);
        for(let i=0;i<5;i++){
          P.z=-3.97; frame(); assert(!stationInside);
          P.z=-4.03; frame(); assert(!stationInside);
        }
        assert.equal(step,0);
        assert.equal(context.globalAlpha,1);
        title();
        assert.equal(stationBlend,0);
      `,{document:{getElementById:get,addEventListener(){}},devicePixelRatio:1,
        matchMedia:()=>({matches:reduced}),addEventListener(){},requestAnimationFrame(){},assert,context});
      assert(minimum<.6);
    });
  }
}

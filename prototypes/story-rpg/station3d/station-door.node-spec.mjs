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
          getContext:()=>context,focus(){},addEventListener(){},setAttribute(){}});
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
      const save=new Map([['legacy-story','unchanged']]);let writes=0;
      const localStorage={
        getItem:key=>save.get(key)??null,
        setItem:(key,value)=>{writes++;save.set(key,value);},
      };
      const run=code=>runInNewContext(source+code,{
        document:{getElementById:get,addEventListener(){}},
        devicePixelRatio:1,matchMedia:()=>({matches:reduced}),addEventListener(){},
        requestAnimationFrame(){},assert,localStorage,getWrites:()=>writes,
      });
      run(`
        el('begin').onclick();stationInside=true;
        assert(shelfBlocks([4.2,1.05,-4.25],ticket));
        P.x=4.2;P.z=-4.25;render(0);
        assert.equal(ticketHit,null);
        canvas.onclick({clientX:50,clientY:50});
        P.x=6.05;P.z=-5.15;render(0);
        assert.equal(ticketHit,null);
        assert.equal(getWrites(),0);
        P.x=4.95;P.z=-3.45;
        pad.onpointerdown({pointerId:1,clientX:50,clientY:0});
        for(let i=1;i<=42;i++)tick(i*16);
        pad.onpointerup({pointerId:1});
        assert(stationInside&&P.z<-5.05);
        assert(free(P.x,P.z));
        assert(ticketHit,'ticket visible from inside aisle');
        const [x,y]=ticketHit;
        canvas.onclick({clientX:2,clientY:2});
        assert.equal(getWrites(),0);
        canvas.onclick({clientX:x*100/W,clientY:y*100/H});
        assert.equal(ticketFound,true);
        assert.equal(step,0);
        assert.equal(getWrites(),1);
        canvas.onclick({clientX:x*100/W,clientY:y*100/H});
        assert.equal(getWrites(),1);
        close();P.x=0;P.z=1.3;
        interact();assert.equal(step,1);close();
        interact();assert.match(el('modal-copy').textContent,/窓の模様/);
      `);
      run(`
        assert.equal(ticketFound,true);
        assert.equal(localStorage.getItem('legacy-story'),'unchanged');
        assert.equal(getWrites(),1);
      `);
      save.delete('empty-seat-station3d:optional-ticket:v1');
      run(`
        el('begin').onclick();
        P.x=0;P.z=1.3;interact();close();
        P.x=3;P.z=-1.30;interact();close();
        P.x=0;P.z=1.3;interact();close();
        assert.equal(step,3);
        assert.equal(ticketFound,false);
        assert.equal(getWrites(),1);
      `);
      assert(minimum<.6);
    });
  }
}

test('station noticeboard is walk-up only and leaves progress and saves alone',()=>{
  const ids=new Map(), listeners=new Map();
  let writes=0;
  const document={getElementById:get,addEventListener(){},contains:node=>[...ids.values()].includes(node)};
  const context=new Proxy({createLinearGradient:()=>({addColorStop(){}}),measureText:()=>({width:12})},{get:(target,key)=>target[key]??(()=>{})});
  function get(id){
    if(!ids.has(id))ids.set(id,{clientWidth:390,clientHeight:844,dataset:{},style:{setProperty(){}},getBoundingClientRect:()=>({left:0,top:0,width:100,height:100}),getContext:()=>context,focus(){document.activeElement=this},addEventListener(){},setAttribute(){}});
    return ids.get(id);
  }
  runInNewContext(source+`
    const key=name=>listeners.get('keydown')({key:name,preventDefault(){}});
    el('begin').onclick();
    P.x=4.95; P.z=-3.45; hud();
    assert(el('act').disabled); key('e'); assert.equal(state,'play');
    pad.onpointerdown({pointerId:1,clientX:50,clientY:0});
    for(let i=1;i<=42;i++)tick(i*16);
    pad.onpointerup({pointerId:1});
    assert(stationInside&&free(P.x,P.z));
    assert.equal(el('act').textContent,'しらべる');
    el('act').focus(); el('act').onclick();
    assert.equal(el('modal-title').textContent,'待合室の掲示板');
    const copy=el('modal-copy').textContent;
    assert.equal(document.activeElement,el('modal-primary'));
    el('modal-primary').onclick();
    assert.equal(document.activeElement,el('act'));
    el('pad').focus(); key('e');
    assert.equal(el('modal-copy').textContent,copy);
    key('Escape'); assert.equal(document.activeElement,el('pad'));
    assert.equal(step,0); assert.equal(getWrites(),0);
    P.x=0;P.z=1.3;interact();close();assert.equal(step,1);
    P.x=3;P.z=-1.3;interact();close();assert.equal(step,2);
    assert.equal(getWrites(),0);
  `,{document,devicePixelRatio:1,matchMedia:()=>({matches:false}),addEventListener:(type,handler)=>listeners.set(type,handler),requestAnimationFrame(){},assert,listeners,localStorage:{getItem:()=>null,setItem:()=>{writes++}},getWrites:()=>writes});
});

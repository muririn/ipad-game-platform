/* global document */
import {advance,initial,key,restore,tap,targets,dispatchCard,dispatchReady,canReadDispatch} from './model.mjs';
const canvas=document.querySelector('canvas'),out=document.querySelector('output');
const gl=canvas.getContext('webgl',{alpha:false,antialias:true});
let unavailable=false;
try {
  if(!gl)throw new Error('WebGL unavailable');
  start(gl);
} catch {
  out.textContent='この端末では3Dを開けません。';
  for(const button of document.querySelectorAll('nav button'))button.disabled=true;
}
canvas.addEventListener('webglcontextlost',event=>{event.preventDefault();unavailable=true;out.textContent='3D表示が中断されました。再読込してください。';for(const button of document.querySelectorAll('nav button'))button.disabled=true;});
function start(gl){
  const make=(kind,src)=>{const s=gl.createShader(kind);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('shader');return s;};
  const program=gl.createProgram();
  gl.attachShader(program,make(gl.VERTEX_SHADER,`attribute vec4 point;uniform vec3 at,size;uniform vec2 scale;varying float light;void main(){vec3 p=point.xyz*size+at-vec3(2.5,0.,2.);gl_Position=vec4((p.x-p.z)*.866*scale.x,(p.y*.9-(p.x+p.z)*.42)*scale.y,-(p.x+p.z+p.y)*.07,1.);light=point.w;}`));
  gl.attachShader(program,make(gl.FRAGMENT_SHADER,`precision mediump float;uniform vec3 tint;varying float light;void main(){gl_FragColor=vec4(tint*light,1.);}`));
  gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error('program');gl.useProgram(program);
  const corners=[[-.5,-.5,-.5],[.5,-.5,-.5],[.5,.5,-.5],[-.5,.5,-.5],[-.5,-.5,.5],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,.5]];
  const faces=[[0,1,2,3,.62],[4,5,6,7,.82],[0,4,7,3,.72],[1,5,6,2,.89],[0,1,5,4,.48],[3,2,6,7,1]];
  const data=faces.flatMap(([a,b,c,d,l])=>[a,b,c,a,c,d].flatMap(i=>[...corners[i],l]));
  const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);
  const point=gl.getAttribLocation(program,'point');gl.enableVertexAttribArray(point);gl.vertexAttribPointer(point,4,gl.FLOAT,false,0,0);
  const at=gl.getUniformLocation(program,'at'),size=gl.getUniformLocation(program,'size'),tint=gl.getUniformLocation(program,'tint'),scale=gl.getUniformLocation(program,'scale');
  gl.enable(gl.DEPTH_TEST);gl.clearColor(.14,.20,.24,1);
  let s=initial(),canSave=true,sx,sy,dispatchEnabled=false,dispatchRead=false;
  try{s=restore(JSON.parse(globalThis.localStorage.getItem(key)));}catch{canSave=false;}
  const box=(x,y,z,w,h,d,color)=>{gl.uniform3f(at,x,y,z);gl.uniform3f(size,w,h,d);gl.uniform3fv(tint,color);gl.drawArrays(gl.TRIANGLES,0,36);};
  const cream=[.91,.84,.63],wood=[.53,.34,.19],wall=[.3,.43,.49],ink=[.12,.11,.10],green=[.43,.64,.44],red=[.69,.25,.21];
  function label(x,y,z,kind){
    box(x,y,z,.45,.32,.07,cream);
    if(kind==='A')box(x,y,z+.04,.25,.07,.035,ink);
    else {box(x-.075,y,z+.04,.055,.22,.035,ink);box(x+.075,y,z+.04,.055,.22,.035,ink);}
  }
  function render(){
    if(unavailable)return;
    const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(2,globalThis.devicePixelRatio||1),pixels=Math.min(w,h);
    canvas.width=Math.max(1,Math.floor(w*dpr));canvas.height=Math.max(1,Math.floor(h*dpr));
    gl.viewport(0,0,canvas.width,canvas.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    sx=.23*pixels/Math.max(w,1);sy=.28*pixels/Math.max(h,1);gl.uniform2f(scale,sx,sy);
    for(let x=0;x<6;x++)for(let z=0;z<5;z++)box(x,-.12,z,.98,.24,.98,(x+z)%2===0?[.37,.30,.23]:[.42,.34,.26]);
    box(2.5,.8,-.53,6,1.6,.15,wall);box(-.53,.8,2,.15,1.6,5,wall);
    box(2.5,1.05,-.43,1.2,.62,.08,[.52,.69,.75]);box(2.5,1.05,-.37,.06,.65,.04,wall);
    box(2.5,1.05,-.36,1.2,.045,.035,wall);
    for(const [id,[x,z]] of Object.entries(targets)){
      const kind=id.at(-1),tag='tag'+kind,done=s.placed.includes(tag);
      if(id.startsWith('tag')){
        box(x,.26,z,.72,.52,.6,wood);box(x,.46,z,.75,.08,.63,[.66,.45,.25]);
        if(!done&&s.held!==tag)label(x,.64,z+.33,kind);
      } else {
        box(x,.31,z,.86,.62,.48,wood);box(x,.50,z,.92,.07,.53,[.70,.55,.37]);
        label(x,.68,z+.29,kind);if(done){box(x,.84,z+.29,.29,.07,.07,green);label(x,.16,z+.29,kind);}
      }
    }
    if(dispatchEnabled&&!dispatchRead&&dispatchReady(s)){const {x,y,z}=dispatchCard;box(x,y-.48,z,.42,.94,.39,wood);box(x,y,z,.46,.33,.08,cream);box(x,y+.065,z+.043,.25,.043,.022,ink);box(x,y-.04,z+.043,.20,.043,.022,ink);}
    box(s.x,.29,s.z,.32,.58,.31,red);box(s.x,.69,s.z,.35,.27,.31,cream);box(s.x,.85,s.z,.44,.08,.38,red);
    if(s.held)label(s.x+.26,.49,s.z+.19,s.held.at(-1));
    if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR){unavailable=true;out.textContent='3D表示を描画できません。';for(const button of document.querySelectorAll('nav button'))button.disabled=true;}
  }
  function report(text){if(unavailable)return;out.textContent=text+(canSave?'':'（この端末では保存できません）');}
  function change(next,text){
    if(unavailable)return;
    if(next!==s){s=next;try{globalThis.localStorage.setItem(key,JSON.stringify(s));}catch{canSave=false;}render();}
    report(text);
  }
  const move=(dx,dz)=>{const next=advance(s,dx,dz);change(next,next===s?'ここから先には進めません。':'札や棚の隣で現物をタップ。');};
  document.querySelector('nav').addEventListener('click',event=>{const d=event.target.closest('button')?.dataset.d;if(d)move(...d.split(',').map(Number));});
  const keys={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
  globalThis.addEventListener('keydown',event=>{if(Object.hasOwn(keys,event.key)){event.preventDefault();move(...keys[event.key]);}});
  canvas.addEventListener('click',event=>{
    if(unavailable)return;
    const rect=canvas.getBoundingClientRect(),px=event.clientX-rect.left,py=event.clientY-rect.top;
    const hits=Object.entries(targets).filter(([id])=>!id.startsWith('tag')||(!s.placed.includes(id)&&s.held!==id)).map(([id,[x,z]])=>{
      const shelf=id.startsWith('shelf'),u=x-2.5,v=z-2+(shelf ? .29 : .33),y=shelf ? .68 : .64;
      const screenX=(1+(u-v)*.866*sx)*rect.width/2,screenY=(1-(y*.9-(u+v)*.42)*sy)*rect.height/2;
      return {id,distance:Math.hypot(px-screenX,py-screenY)};
    });
    if(dispatchEnabled&&!dispatchRead&&dispatchReady(s)){
      const {x,y,z}=dispatchCard,u=x-2.5,v=z-2;
      hits.push({id:'dispatch',distance:Math.hypot(px-(1+(u-v)*.866*sx)*rect.width/2,py-(1-(y*.9-(u+v)*.42)*sy)*rect.height/2)});
    }
    hits.sort((a,b)=>a.distance-b.distance);
    if(!hits.length||hits[0].distance>Math.max(18,Math.min(rect.width,rect.height)*.06))return;
    const id=hits[0].id;
    if(id==='dispatch'){
      if(!event.isTrusted||!canReadDispatch(s)){report('荷送札のすぐ隣まで寄ろう。');return;}
      dispatchRead=true;render();if(unavailable)return;
      report('荷送札に「16:40、渡し守ルゥ」と書いてある。');
      document.dispatchEvent(new globalThis.Event('warehouse-dispatch-read'));return;
    }
    const next=tap(s,id);
    if(next===s){report('札や棚の隣まで歩き、模様が同じ棚を選ぼう。札は失われません。');return;}
    change(next,next.held?'札を持ち上げた。同じ模様の棚へ。':next.placed.length===2?'仕分け完了。駅員が明日の便に載せます。':'棚に札を戻した。持ち主もひと安心。');
  });
  document.addEventListener('warehouse-dispatch-enabled',()=>{if(!dispatchEnabled&&!unavailable){dispatchEnabled=true;render();}});
  globalThis.addEventListener('resize',render);render();report(s.placed.length===2?'仕分け完了。':'木箱の札を見てみよう。');
}

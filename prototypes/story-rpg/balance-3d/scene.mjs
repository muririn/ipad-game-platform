/* global document */
import {balanced,initial,key,moment,move as walk,panHeight,positions,restore,slots,touch} from './model.mjs';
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
  let s=initial(),canSave=true,sx,sy;
  try{s=restore(JSON.parse(globalThis.localStorage.getItem(key)));}catch{canSave=false;}
  const box=(x,y,z,w,h,d,color)=>{gl.uniform3f(at,x,y,z);gl.uniform3f(size,w,h,d);gl.uniform3fv(tint,color);gl.drawArrays(gl.TRIANGLES,0,36);};
  const cream=[.91,.84,.63],wood=[.53,.34,.19],wall=[.3,.43,.49],iron=[.46,.50,.53],ink=[.12,.11,.1],gold=[.76,.64,.31],red=[.69,.25,.21];
  const reduced=globalThis.matchMedia('(prefers-reduced-motion: reduce)');
  let lean=0,frame=0;
  const pan=x=>panHeight(x,lean);
  const yAt=id=>slots.includes(id)?pan(positions[id][0])+.07:id==='drawer'?.56:.68;
  function thing(id,x,y,z){
    if(id==='wood'){box(x,y,z,.36,.24,.31,wood);box(x,y+.05,z+.163,.30,.04,.02,cream);}
    else{box(x,y-.05,z,.33,.14,.31,iron);box(x,y+.04,z,.19,.12,.18,iron);box(x,y+.11,z,.09,.04,.09,ink);}
  }
  function settle(){
    if(unavailable)return;
    const destination=Math.max(-2,Math.min(2,moment(s)));
    lean=reduced.matches||Math.abs(destination-lean)<.02?destination:lean+(destination-lean)*.26;
    render();
    frame=lean===destination?0:globalThis.requestAnimationFrame(settle);
  }
  function render(){
    if(unavailable)return;
    const w=canvas.clientWidth,h=canvas.clientHeight,dpr=Math.min(2,globalThis.devicePixelRatio||1),pixels=Math.min(w,h);
    canvas.width=Math.max(1,Math.floor(w*dpr));canvas.height=Math.max(1,Math.floor(h*dpr));
    gl.viewport(0,0,canvas.width,canvas.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    sx=.23*pixels/Math.max(w,1);sy=.28*pixels/Math.max(h,1);gl.uniform2f(scale,sx,sy);
    for(let x=0;x<7;x++)for(let z=0;z<5;z++)box(x,-.12,z,.98,.24,.98,(x+z)%2===0?[.37,.30,.23]:[.42,.34,.26]);
    box(3,.8,-.53,7,1.6,.15,wall);box(-.53,.8,2,.15,1.6,5,wall);
    box(3.5,.37,1,3.7,.70,.8,wood);box(3.5,.86,1,.16,.42,.22,iron);
    for(let i=0;i<=20;i++){const x=1.9+i*.16;box(x,pan(x)+.20,.92,.17,.06,.10,gold);}
    for(const id of slots){const [x,z]=positions[id],py=pan(x);box(x,py+.12,z,.035,.22,.04,iron);box(x,py,z,.7,.07,.47,gold);}
    box(3.5+lean*.55,.74,1.35,.34,.022,.09,cream);box(2.4,.73,1.35,.07,.04,.12,ink);box(4.6,.73,1.35,.07,.04,.12,ink);
    for(const id of ['wood','iron']){
      const [hx,hz]=positions[id];box(hx,.25,hz,.72,.50,.66,wood);
      if(s[id]==='home')thing(id,hx,.68,hz);
      else if(s[id]==='held')thing(id,s.x+.26,.49,s.z+.19);
      else {const [x,z]=positions[s[id]];thing(id,x,pan(x)+.15,z);}
    }
    box(4,.31,3,.86,.62,.49,wood);box(4,.52,s.discovered?3.36:3.27,.71,.22,.16,balanced(s)?gold:ink);
    if(s.discovered)box(4,.65,3.39,.36,.025,.20,cream);
    box(s.x,.29,s.z,.32,.58,.31,red);box(s.x,.69,s.z,.35,.27,.31,cream);box(s.x,.85,s.z,.44,.08,.38,red);
    if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR){unavailable=true;out.textContent='3D表示を描画できません。';for(const button of document.querySelectorAll('nav button'))button.disabled=true;}
  }
  function report(text){if(unavailable)return;out.textContent=text+(canSave?'':'（この端末では保存できません）');}
  function change(next,text){
    if(unavailable)return;
    if(next!==s){s=next;try{globalThis.localStorage.setItem(key,JSON.stringify(s));}catch{canSave=false;}if(frame)globalThis.cancelAnimationFrame(frame);settle();}
    report(text);
  }
  const move=(dx,dz)=>{const next=walk(s,dx,dz);change(next,next===s?'ここから先には進めません。':'修理台の隣で現物をタップ。');};
  document.querySelector('nav').addEventListener('click',event=>{const d=event.target.closest('button')?.dataset.d;if(d)move(...d.split(',').map(Number));});
  const keys={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
  globalThis.addEventListener('keydown',event=>{if(Object.hasOwn(keys,event.key)){event.preventDefault();move(...keys[event.key]);}});
  canvas.addEventListener('click',event=>{
    if(unavailable)return;
    const rect=canvas.getBoundingClientRect(),px=event.clientX-rect.left,py=event.clientY-rect.top;
    if(rect.width<=0||rect.height<=0)return;
    const hits=Object.entries(positions).filter(([id])=>!['wood','iron'].includes(id)||s[id]==='home'||s.held===id).map(([id,[x,z]])=>{
      const u=x-2.5,v=z-2+(id==='drawer'?.28:0),y=yAt(id);
      const screenX=(1+(u-v)*.866*sx)*rect.width/2,screenY=(1-(y*.9-(u+v)*.42)*sy)*rect.height/2;
      return {id,distance:Math.hypot(px-screenX,py-screenY)};
    }).sort((a,b)=>a.distance-b.distance);
    if(!hits.length||hits[0].distance>Math.max(18,Math.min(rect.width,rect.height)*.06))return;
    const id=hits[0].id,next=touch(s,id);
    if(next===s){report(id==='drawer'?'まだ引き出せない。皿の高さを見比べよう。':'隣まで近づくか、手に持っている品を空いた皿に置こう。');return;}
    change(next,next.discovered&&!s.discovered?'修理メモ：灯りが消えても、棚の印をたどれば帰れる。':next[id]==='home'&&s.held===id?'元の台に戻した。':next.held?'手に持った。皿まで歩いて置ける。':balanced(next)?'釣り合った。引き出しを直接触ろう。':'皿と灯りが動いた。反対側の位置を試そう。');
  });
  globalThis.addEventListener('resize',render);lean=Math.max(-2,Math.min(2,moment(s)));render();report(s.discovered?'修理メモを見つけた。':'木箱と鉄の分銅を運び、皿を水平にしよう。');
}

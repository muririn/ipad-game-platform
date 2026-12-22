/* global document */
import {begin,holes,initial,key,move as walk,restore,shelf,stitch,table,tap} from './model.mjs';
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
  const cloth=[.62,.40,.24],rim=[.95,.85,.59],dark=[.20,.15,.11],wall=[.35,.44,.49],red=[.69,.25,.21];
  const plateY=.61;
  const world=i=>[2.5+holes[i][0],plateY,2+holes[i][1]];
  let stroke=null,tip=null;
  function thread(a,b,tint){
    for(let i=0;i<=24;i++){
      const r=i/24;box(a[0]+(b[0]-a[0])*r,plateY+.028,a[2]+(b[2]-a[2])*r,.054,.035,.054,tint);
    }
  }
  function render(){
    if(unavailable)return;
    const w=canvas.clientWidth,h=canvas.clientHeight,min=Math.min(w,h),ratio=Math.min(2,globalThis.devicePixelRatio||1);
    if(!min){stroke=null;tip=null;return;}
    const bw=Math.max(1,Math.floor(w*ratio)),bh=Math.max(1,Math.floor(h*ratio));
    if(canvas.width!==bw)canvas.width=bw;
    if(canvas.height!==bh)canvas.height=bh;
    gl.viewport(0,0,bw,bh);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    const close=s.phase==='table';
    sx=(close?.65:.23)*min/w;sy=(close?.77:.28)*min/h;gl.uniform2f(scale,sx,sy);
    if(close){
      box(2.5,.25,2,2.45,.45,2.5,wall);box(2.5,.5,2,1.65,.19,1.96,cloth);box(2.5,.602,2,.09,.015,1.55,dark);
      for(let i=0;i<holes.length;i++){
        const [x,y,z]=world(i);box(x,y,z,.25,.022,.24,rim);box(x,y+.018,z,.12,.026,.105,dark);
        box(x+(i%2===0?-.17:.17),y,z,.064,.022,i===s.count?.23:.075,dark);
      }
      for(let i=1;i<s.count;i++)thread(world(i-1),world(i),rim);
      if(tip&&s.count&&s.count<6)thread(world(s.count-1),tip,[.81,.73,.59]);
      if(s.count===6){for(let i=0;i<7;i++)box(2.5,.665,2.40+i*.038,.44-i*.058,.035,.043,rim);}
    }else{
      for(let x=0;x<6;x++)for(let z=0;z<5;z++)box(x,-.12,z,.98,.24,.98,(x+z)%2===0?[.37,.30,.23]:[.42,.34,.26]);
      box(2.5,.8,-.53,6,1.6,.15,wall);box(-.53,.8,2,.15,1.6,5,wall);
      box(shelf[0],.27,shelf[1],.72,.54,.66,cloth);box(table[0],.22,table[1],.75,.44,.60,wall);
      box(table[0],.52,table[1],.91,.12,.73,rim);
      box(s.x,.29,s.z,.32,.58,.31,red);box(s.x,.69,s.z,.35,.27,.31,rim);
      if(s.phase==='shelf')box(shelf[0],.70,shelf[1],.43,.25,.37,cloth);
      if(s.phase==='held')box(s.x+.27,.54,s.z+.15,.35,.22,.34,cloth);
    }
    if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR){unavailable=true;stroke=null;tip=null;out.textContent='3D表示を描画できません。';for(const b of document.querySelectorAll('nav button'))b.disabled=true;}
  }
  function report(){if(unavailable)return;out.textContent=(s.count===6?'ユイ「この印があれば、帰り道で迷わないね」':s.phase==='table'?`${s.count}/6 切り欠きのある次の穴へ糸を通そう。`:s.phase==='held'?'袋を持った。仕立て台の隣まで歩いて置こう。':'棚の隣まで歩き、棚の旅袋をタップ。')+(canSave?'':'（この端末では保存できません）');}
  function save(next){if(next!==s){s=next;try{globalThis.localStorage.setItem(key,JSON.stringify(s));}catch{canSave=false;}}render();report();}
  const move=(dx,dz)=>save(walk(s,dx,dz));
  document.querySelector('nav').addEventListener('click',e=>{const d=e.target.closest('button')?.dataset.d;if(!unavailable&&d)move(...d.split(',').map(Number));});
  const keys={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
  globalThis.addEventListener('keydown',e=>{if(!unavailable&&Object.hasOwn(keys,e.key)){e.preventDefault();move(...keys[e.key]);}});
  function local(e){const r=canvas.getBoundingClientRect();return r.width>0&&r.height>0?{x:e.clientX-r.left,y:e.clientY-r.top,w:r.width,h:r.height}:null;}
  function project(x,y,z,p){const u=x-2.5,v=z-2;return [(1+(u-v)*.866*sx)*p.w/2,(1-(y*.9-(u+v)*.42)*sy)*p.h/2];}
  function nearest(p,points,radius){const a=points.map(([id,x,y,z])=>{const [px,py]=project(x,y,z,p);return [id,Math.hypot(p.x-px,p.y-py)];}).sort((x,y)=>x[1]-y[1]);return a[0]&&a[0][1]<=radius?a[0][0]:null;}
  const eyelets=holes.map((_,i)=>[i,...world(i)]);
  function stop(){stroke=null;tip=null;render();}
  canvas.addEventListener('click',e=>{
    if(unavailable||s.phase==='table')return;
    const p=local(e);if(!p)return;
    const id=nearest(p,[['shelf',shelf[0],.70,shelf[1]],['table',table[0],.57,table[1]]],20);
    if(id)save(tap(s,id));
  });
  canvas.addEventListener('pointerdown',e=>{
    if(unavailable||stroke!==null||!e.isPrimary||s.phase!=='table'||e.button!==0)return;
    const p=local(e);if(!p)return;
    const entry=begin(s,e.pointerId,nearest(p,eyelets,16));
    if(entry.stroke===null)return;
    try{canvas.setPointerCapture(e.pointerId);}catch{return;}
    stroke=entry.stroke;save(entry.state);
  });
  canvas.addEventListener('pointermove',e=>{
    if(unavailable||stroke===null||stroke!==e.pointerId||s.count>=6)return;
    const p=local(e);if(!p){stop();return;}
    const diff=(2*p.x/p.w-1)/(.866*sx),sum=(plateY*.9-(1-2*p.y/p.h)/sy)/.42;
    tip=[2.5+(sum+diff)/2,plateY,2+(sum-diff)/2];
    const next=stitch(s,stroke,e.pointerId,nearest(p,eyelets,16));
    save(next);
  });
  for(const event of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(event,e=>{if(stroke===e.pointerId)stop();});
  globalThis.addEventListener('blur',stop);globalThis.addEventListener('resize',stop);document.addEventListener('visibilitychange',()=>{if(document.hidden)stop();});
  render();report();
}

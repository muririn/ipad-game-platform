/* global document */
import {handle,initial,key,restore,rotate,touchHandle,turnClear,walk,walls} from './model.mjs';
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
  gl.attachShader(program,make(gl.VERTEX_SHADER,`attribute vec4 point;uniform vec3 at,size;uniform vec2 scale;uniform float yaw;varying float light;void main(){vec3 q=point.xyz*size;float c=cos(yaw),s=sin(yaw);vec3 p=vec3(q.x*c-q.z*s,q.y,q.z*c+q.x*s)+at-vec3(2.5,0.,2.);gl_Position=vec4((p.x-p.z)*.866*scale.x,(p.y*.9-(p.x+p.z)*.42)*scale.y,-(p.x+p.z+p.y)*.07,1.);light=point.w;}`));
  gl.attachShader(program,make(gl.FRAGMENT_SHADER,`precision mediump float;uniform vec3 tint;varying float light;void main(){gl_FragColor=vec4(tint*light,1.);}`));
  gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error('program');gl.useProgram(program);
  const corners=[[-.5,-.5,-.5],[.5,-.5,-.5],[.5,.5,-.5],[-.5,.5,-.5],[-.5,-.5,.5],[.5,-.5,.5],[.5,.5,.5],[-.5,.5,.5]];
  const faces=[[0,1,2,3,.62],[4,5,6,7,.82],[0,4,7,3,.72],[1,5,6,2,.89],[0,1,5,4,.48],[3,2,6,7,1]];
  const data=faces.flatMap(([a,b,c,d,l])=>[a,b,c,a,c,d].flatMap(i=>[...corners[i],l]));
  const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.STATIC_DRAW);
  const point=gl.getAttribLocation(program,'point');gl.enableVertexAttribArray(point);gl.vertexAttribPointer(point,4,gl.FLOAT,false,0,0);
  const at=gl.getUniformLocation(program,'at'),size=gl.getUniformLocation(program,'size'),tint=gl.getUniformLocation(program,'tint'),scale=gl.getUniformLocation(program,'scale');
  const yaw=gl.getUniformLocation(program,'yaw');
  gl.enable(gl.DEPTH_TEST);gl.clearColor(.14,.20,.24,1);
  let s=initial(),canSave=true,sx,sy;
  try{s=restore(JSON.parse(globalThis.localStorage.getItem(key)));}catch{canSave=false;}
  const box=(x,y,z,w,h,d,c,a=0)=>{gl.uniform3f(at,x,y,z);gl.uniform3f(size,w,h,d);gl.uniform3fv(tint,c);gl.uniform1f(yaw,a);gl.drawArrays(gl.TRIANGLES,0,36);};
  const pine=[.57,.37,.19],tan=[.94,.81,.54],gray=[.39,.47,.52],red=[.68,.26,.20],green=[.43,.62,.45],ink=[.16,.14,.13];
  let drag=null;
  function render(){
    if(unavailable)return;
    const w=canvas.clientWidth,h=canvas.clientHeight,m=Math.min(w,h),d=Math.min(2,globalThis.devicePixelRatio||1);
    if(!m){drag=null;return;}
    canvas.width=Math.max(1,Math.floor(w*d));canvas.height=Math.max(1,Math.floor(h*d));
    gl.viewport(0,0,canvas.width,canvas.height);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    sx=.20*m/w;sy=.25*m/h;gl.uniform2f(scale,sx,sy);
    for(let x=0;x<9;x++)for(let z=0;z<7;z++)box(x,-.12,z,.99,.24,.98,(x+z)%2?[.35,.29,.23]:[.40,.33,.25]);
    for(const [x0,x1,z0,z1] of walls){
      box((x0+x1)/2,.91,(z0+z1)/2,x1-x0,1.82,z1-z0,gray);
      const z=z0<0?z1:z0;box(4,.94,z,.26,1.90,.09,tan);
      for(let i=0;i<3;i++)box(3.88,.29+i*.06,z,.022,.027,.16,ink);
    }
    box(6,-.01,3,3.31,.08,.66,gray);
    for(const x of [4.46,7.54])for(const z of [2.66,3.34])box(x,.035,z,.19,.035,.10,tan);
    const neutral=s.axis==='x'?0:Math.PI/2;
    const a=neutral+(s.phase==='carry'&&drag&&turnClear(s.x,s.z)?Math.max(-1,Math.min(1,drag.dx/50))*Math.PI/2:0);
    const lift=s.phase==='carry'?.10:0;
    box(s.x,.30+lift,s.z,3.2,.51,.52,pine,a);
    for(const t of [-1,0,1])box(s.x+t*Math.cos(a),.55+lift,s.z+t*Math.sin(a),.071,.055,.56,tan,a);
    const sign=s.axis==='x'?-1:1;
    for(const k of [sign,-sign])box(s.x+k*1.62*Math.cos(a),.48+lift,s.z+k*1.62*Math.sin(a),.18,.13,.27,tan,a);
    const human=(x,z,c)=>{box(x,.29,z,.29,.55,.28,c);box(x,.66,z,.35,.25,.31,tan);};
    if(s.phase==='carry'){
      for(const [k,c] of [[sign,red],[-sign,green]]){
        const x=s.x+k*1.89*Math.cos(a),z=s.z+k*1.89*Math.sin(a);
        human(x,z,c);box(s.x+k*1.72*Math.cos(a),.51,z-k*.18*Math.sin(a),.24,.13,.33,c,a);
      }
    } else {
      human(s.phase==='near'?s.px:s.x-1.94,s.phase==='near'?s.pz:s.z,red);
      human(s.phase==='near'?s.x:s.x+1.94,s.phase==='near'?s.z-1.86:s.z,green);
    }
    if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR){unavailable=true;drag=null;out.textContent='3D表示を描画できません。';for(const b of document.querySelectorAll('nav button'))b.disabled=true;}
  }
  function report(text){if(!unavailable)out.textContent=text+(canSave?'':'（この端末では保存できません）');}
  const hint=()=>s.phase==='set'?'ユイ「無事に運べたね」':s.phase==='carry'?'ユイと両端を持っている。戸口の手前で持ち手をドラッグ。':'手前の持ち手まで歩き、タップしてユイと荷物を持とう。';
  function commit(next,text){if(unavailable)return;if(next!==s){s=next;try{globalThis.localStorage.setItem(key,JSON.stringify(s));}catch{canSave=false;}}render();report(text??hint());}
  function cancel(){drag=null;render();report(hint());}
  function move(dx,dz){if(unavailable||drag)return;const next=walk(s,dx,dz);commit(next,next===s&&s.phase==='carry'?'箱の角が当たる。少し引いて向きを変えよう。':undefined);}
  const nav=document.querySelector('nav');
  const navMove=button=>{const d=button?.dataset.d;if(d)move(...d.split(',').map(v=>Number(v)/2));};
  let navPointer=null;
  nav.addEventListener('pointerdown',e=>{
    const button=e.target.closest('button[data-d]');
    if(unavailable||drag||navPointer||!e.isPrimary||e.button!==0||!button||button.disabled)return;
    navPointer={id:e.pointerId,button,x:e.clientX,y:e.clientY,travel:0};
  });
  document.addEventListener('pointermove',e=>{
    if(navPointer?.id!==e.pointerId)return;
    navPointer.travel=Math.max(navPointer.travel,Math.hypot(e.clientX-navPointer.x,e.clientY-navPointer.y));
  });
  document.addEventListener('pointerup',e=>{
    if(navPointer?.id!==e.pointerId)return;
    const {button,x,y,travel}=navPointer;navPointer=null;
    if(!e.isPrimary||button.disabled||Math.max(travel,Math.hypot(e.clientX-x,e.clientY-y))>7)return;
    if(document.elementFromPoint(e.clientX,e.clientY)?.closest('button[data-d]')===button)navMove(button);
  });
  for(const type of ['pointercancel','lostpointercapture'])document.addEventListener(type,e=>{if(navPointer?.id===e.pointerId)navPointer=null;});
  globalThis.addEventListener('blur',()=>{navPointer=null;});
  document.addEventListener('visibilitychange',()=>{if(document.hidden)navPointer=null;});
  nav.addEventListener('click',e=>{
    // A touch release already moved, even on devices that omit the compatibility click.
    if(e.detail===0&&!e.pointerType)navMove(e.target.closest('button[data-d]'));
  });
  const keys={ArrowUp:[0,-.5],ArrowDown:[0,.5],ArrowLeft:[-.5,0],ArrowRight:[.5,0]};
  globalThis.addEventListener('keydown',e=>{if(Object.hasOwn(keys,e.key)){e.preventDefault();move(...keys[e.key]);}});
  canvas.addEventListener('pointerdown',e=>{
    if(unavailable||drag||!e.isPrimary||e.button!==0||s.phase==='set')return;
    const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return;
    const [hx,hz]=handle(s),u=hx-2.5,v=hz-2,hy=s.phase==='carry'?.58:.48;
    const x=r.left+(1+(u-v)*.866*sx)*r.width/2,y=r.top+(1-(hy*.9-(u+v)*.42)*sy)*r.height/2;
    if(Math.hypot(e.clientX-x,e.clientY-y)>18)return;
    try{canvas.setPointerCapture(e.pointerId);}catch{return;}
    drag={id:e.pointerId,x:e.clientX,y:e.clientY,dx:0,travel:0};
  });
  canvas.addEventListener('pointermove',e=>{if(!unavailable&&drag?.id===e.pointerId){drag.dx=e.clientX-drag.x;drag.travel=Math.max(drag.travel,Math.hypot(drag.dx,e.clientY-drag.y));render();}});
  canvas.addEventListener('pointerup',e=>{
    if(unavailable||drag?.id!==e.pointerId)return;
    const {x,y,travel}=drag,delta=e.clientX-x,dy=e.clientY-y;drag=null;
    try{if(canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);}catch{/* The native pointer has already ended. */}
    if(Math.abs(delta)>=32&&Math.abs(delta)>=Math.abs(dy)*1.5){const next=rotate(s,delta);commit(next,next===s?'ここでは箱を回せない。':undefined);}
    else if(Math.max(travel,Math.hypot(delta,dy))<=7)commit(touchHandle(s));
    else commit(s);
  });
  for(const e of ['pointercancel','lostpointercapture'])canvas.addEventListener(e,event=>{if(drag?.id===event.pointerId)cancel();});
  globalThis.addEventListener('resize',cancel);globalThis.addEventListener('blur',cancel);document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel();});
  render();report(hint());
}

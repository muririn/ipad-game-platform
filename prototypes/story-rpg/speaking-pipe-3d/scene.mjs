/* global document */
import {align,begin,column,initial,key,near,preview,release,restore,ring,step,visible} from './model.mjs';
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
  const brass=[.76,.56,.24],rock=[.35,.43,.46],dark=[.16,.15,.14],cream=[.94,.83,.59],red=[.65,.27,.19];
  let hold=null,look=s.detent;
  function render(){
    if(unavailable)return;
    const w=canvas.clientWidth,h=canvas.clientHeight,m=Math.min(w,h),d=Math.min(2,globalThis.devicePixelRatio||1);
    if(!m){hold=null;look=s.detent;return;}
    const bw=Math.max(1,Math.floor(w*d)),bh=Math.max(1,Math.floor(h*d));
    if(canvas.width!==bw)canvas.width=bw;if(canvas.height!==bh)canvas.height=bh;
    gl.viewport(0,0,bw,bh);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
    sx=.23*m/w;sy=.28*m/h;gl.uniform2f(scale,sx,sy);
    for(let x=0;x<6;x++)for(let z=0;z<5;z++)box(x,-.12,z,.98,.24,.98,(x+z)%2===0?[.37,.30,.23]:[.42,.34,.26]);
    box(3.0,.78,-.48,6.3,1.56,.15,rock);box(column[0],.95,column[1],.84,1.90,.83,rock);
    box(2.01,.38,2.43,.50,.11,.025,red);box(4.86,1.05,.25,1.15,.90,.11,dark);box(4.86,.57,.46,1.20,.10,.43,brass);
    if(visible(s)){
      const [x,z]=ring;
      box(x,.49,z,.32,.98,.35,rock);
      for(let i=0;i<24;i++){const a=i*Math.PI/12;box(x+.28*Math.cos(a),.90+.28*Math.sin(a),z,.059,.058,.068,brass);}
      const a=look*Math.PI*2/3;
      for(let i=0;i<6;i++)box(x+i*.042*Math.cos(a),.90+i*.042*Math.sin(a),z+.04,.057,.057,.064,cream);
      const linked=(hold?look>=1.75:s.detent===2);
      for(let i=0;i<10;i++){
        const z2=1.90-i*.154;
        if(i===5&&!linked)continue;
        box(4.36,.83,z2,.13,.12,.134,brass);
        if((linked||i<5)&&i%2===0)box(4.36,.90,z2,.16,.037,.059,cream);
      }
      if(linked&&s.detent===2){box(4.86,.81,.52,.45,.43,.30,red);box(4.86,1.1,.52,.36,.32,.29,cream);box(4.86,1.28,.52,.44,.08,.34,brass);box(4.80,1.14,.68,.035,.045,.018,dark);box(4.92,1.14,.68,.035,.045,.018,dark);}
    }
    box(s.x,.27,s.z,.32,.54,.32,red);box(s.x,.66,s.z,.35,.26,.31,cream);
    if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR){unavailable=true;hold=null;out.textContent='3D表示を描画できません。';for(const b of document.querySelectorAll('nav button'))b.disabled=true;}
  }
  function report(text){if(!unavailable)out.textContent=text+(canSave?'':'（この端末では保存できません）');}
  const clue=()=>s.detent===2?'管の筋が窓につながっている。':visible(s)?'管の筋が途中で途切れている。':'柱のむこうに真鍮の管が見える。';
  function commit(next){
    if(unavailable)return;
    const answered=!s.heard&&next.heard;
    if(next!==s){s=next;try{globalThis.localStorage.setItem(key,JSON.stringify(s));}catch{canSave=false;}}
    look=s.detent;render();report(answered?'駅員「聞こえたよ。もうすぐ窓を開けるね」':clue());
  }
  const cancel=()=>{hold=null;look=s.detent;render();report(clue());};
  function walk(dx,dz){if(hold)cancel();commit(step(s,dx,dz));}
  document.querySelector('nav').addEventListener('click',e=>{const d=e.target.closest('button')?.dataset.d;if(!unavailable&&d)walk(...d.split(',').map(Number));});
  const keys={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
  globalThis.addEventListener('keydown',e=>{
    if(unavailable)return;
    if(Object.hasOwn(keys,e.key)){e.preventDefault();walk(...keys[e.key]);}
    else if(!hold&&near(s)&&(e.key==='['||e.key===']')&&!e.repeat){e.preventDefault();commit(align(s,Math.max(0,Math.min(2,s.detent+(e.key===']'?1:-1)))));}
  });
  canvas.addEventListener('pointerdown',e=>{
    if(unavailable||hold||!e.isPrimary||e.button!==0||!near(s))return;
    const r=canvas.getBoundingClientRect();if(!r.width||!r.height)return;
    const u=ring[0]-2.5,v=ring[1]-2;
    const x=r.left+(1+(u-v)*.866*sx)*r.width/2,y=r.top+(1-(.90*.9-(u+v)*.42)*sy)*r.height/2;
    if(Math.hypot(e.clientX-x,e.clientY-y)>19)return;
    const next=begin(s,e.pointerId,e.clientX);if(!next)return;
    try{canvas.setPointerCapture(e.pointerId);}catch{return;}hold=next;
  });
  canvas.addEventListener('pointermove',e=>{
    if(unavailable||hold?.id!==e.pointerId)return;
    look=Math.max(0,Math.min(2,hold.detent+(e.clientX-hold.x)/26));render();
    report(preview(s,hold,e.pointerId,e.clientX)===2?'管の筋が窓まで届きそうだ。':'輪とともに管の筋が動く。まだ途中で止まる。');
  });
  canvas.addEventListener('pointerup',e=>{if(!unavailable&&hold?.id===e.pointerId){const next=release(s,hold,e.pointerId,e.clientX);hold=null;commit(next);}});
  for(const event of ['pointercancel','lostpointercapture'])canvas.addEventListener(event,e=>{if(hold?.id===e.pointerId)cancel();});
  globalThis.addEventListener('blur',cancel);globalThis.addEventListener('resize',cancel);document.addEventListener('visibilitychange',()=>{if(document.hidden)cancel();});
  render();report(clue());
}

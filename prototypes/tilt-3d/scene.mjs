/* global document, window */
import {board} from './model.mjs';
const canvas=document.querySelector('canvas'),out=document.querySelector('output');
let model=board(),gl,program,loc,buf,stopped=false,handle=[0,0],last=0,carry=0;
const clamp=(x,l,h)=>Math.max(l,Math.min(h,x));
try{
 gl=canvas.getContext('webgl',{alpha:false,antialias:true});if(!gl)throw Error('no WebGL');
 const shader=(kind,source)=>{const s=gl.createShader(kind);gl.shaderSource(s,source);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw Error('shader');return s;};
 program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,'attribute vec4 p;attribute vec3 c;varying vec3 hue;void main(){gl_Position=p;hue=c;}'));
 gl.attachShader(program,shader(gl.FRAGMENT_SHADER,'precision mediump float;varying vec3 hue;void main(){gl_FragColor=vec4(hue,1.);}'));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error('program');
 gl.useProgram(program);loc=[gl.getAttribLocation(program,'p'),gl.getAttribLocation(program,'c')];buf=gl.createBuffer();gl.enable(gl.DEPTH_TEST);
}catch{stopped=true;out.textContent='この端末では3Dを表示できません。';}
function paint(){
 const w=canvas.clientWidth,h=canvas.clientHeight;if(!w||!h||stopped)return;
 const d=clamp(window.devicePixelRatio||1,1,2);
 if(canvas.width!==Math.round(w*d)||canvas.height!==Math.round(h*d)){canvas.width=Math.round(w*d);canvas.height=Math.round(h*d);}
 gl.viewport(0,0,canvas.width,canvas.height);gl.clearColor(.065,.153,.20,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
 const s=model.read(),data=[],ca=Math.cos(s.a),sa=Math.sin(s.a);
 const project=([x,y,z])=>{const X=x*ca+y*sa,Y=-x*sa+y*ca,depth=3.3-z*.91-Y*.414;
  return [X*2.12/(w/h),(Y*.91-z*.414)*2.12,depth*1.02-.66,depth];};
 const vertex=(p,c)=>data.push(...project(p),...c);
 const tri=(a,b,c,color)=>{vertex(a,color);vertex(b,color);vertex(c,color);};
 const quad=(a,b,c,d,col)=>{tri(a,b,c,col);tri(a,c,d,col);};
 const box=(x,y,z,xr,yr,zr,c)=>{
  const pts=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map(([a,b,d])=>[x+a*xr,y+b*yr,z+d*zr]);
  for(const [a,b,d,e,k] of [[0,1,2,3,.64],[4,5,6,7,.85],[0,4,7,3,.73],[1,5,6,2,.92],[0,1,5,4,.5],[3,2,6,7,1]])quad(pts[a],pts[b],pts[d],pts[e],c.map(v=>v*k));
 };
 box(0,-.065,0,1.03,.065,.62,[.72,.48,.30]);
 for(let i=-4;i<=4;i++)box(i*.222,.006,0,.103,.006,.61,[.70+(i%2)*.04,.49,.29]);
 for(const z of [-.60,.60])box(0,.065,z,1.03,.065,.04,[.46,.28,.18]);
 box(0,.04,.8,.19,.06,.11,[.94,.67,.30]);
 const disc=(x,y,z,r,color)=>{for(let i=0;i<32;i++){const a=i*Math.PI/16,b=(i+1)*Math.PI/16;tri([x,y,z],[x+r*Math.cos(a),y,z+r*Math.sin(a)],[x+r*Math.cos(b),y,z+r*Math.sin(b)],color);}};
 disc(.42,.018,0,.16,[.13,.51,.58]);disc(.42,.022,0,.105,[.03,.13,.19]);
 if(s.state!=='fall'){
  const cx=s.state==='won'?.42:s.x,cy=s.state==='won'?.06:.14,r=.115;
  const sphere=(u,v)=>[cx+r*Math.cos(u)*Math.cos(v),cy+r*Math.sin(u),r*Math.cos(u)*Math.sin(v)];
  for(let j=0;j<12;j++)for(let i=0;i<24;i++){const u=j*Math.PI/12-Math.PI/2,v=i*Math.PI/12,k=.65+.35*Math.max(0,Math.sin(u+.5)*Math.cos(v-.8));quad(sphere(u,v),sphere(u+Math.PI/12,v),sphere(u+Math.PI/12,v+Math.PI/12),sphere(u,v+Math.PI/12),[.99*k,.83*k,.48*k]);}
 }
 gl.bindBuffer(gl.ARRAY_BUFFER,buf);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.DYNAMIC_DRAW);gl.enableVertexAttribArray(loc[0]);gl.enableVertexAttribArray(loc[1]);gl.vertexAttribPointer(loc[0],4,gl.FLOAT,false,28,0);gl.vertexAttribPointer(loc[1],3,gl.FLOAT,false,28,16);gl.drawArrays(gl.TRIANGLES,0,data.length/7);
 const [x,y,,z]=project([0,.04,.8]);handle=[(1+x/z)*w/2,(1-y/z)*h/2];
 canvas.dataset.angle=String(s.a);canvas.dataset.ball=String(s.x);canvas.dataset.phase=s.state;
 const caption=s.state==='won'?'星が灯った！玉が穴に入った。':s.state==='fall'?'玉が落ちた。もう一度傾けよう。':'木の取っ手を握って玉を導こう。';
 if(out.textContent!==caption)out.textContent=caption;
 if(gl.getError()!==gl.NO_ERROR||gl.isContextLost()){stopped=true;out.textContent='3D表示が中断しました。';}
}
function frame(now){if(stopped)return;carry+=Math.min(.07,Math.max(0,(now-(last||now))/1000));last=now;let n=0;while(carry>=1/120&&n++<8){model.tick();carry-=1/120;}paint();window.requestAnimationFrame(frame);}
canvas.addEventListener('pointerdown',e=>{if(stopped||!e.isPrimary||e.button!==0)return;const r=canvas.getBoundingClientRect();if(Math.hypot(e.clientX-r.left-handle[0],e.clientY-r.top-handle[1])>28||!model.start(e.pointerId,e.clientX))return;try{canvas.setPointerCapture(e.pointerId);}catch{model.end(e.pointerId);}});
canvas.addEventListener('pointermove',e=>model.move(e.pointerId,e.clientX));
for(const type of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(type,e=>model.end(e.pointerId));
for(const type of ['blur','resize'])window.addEventListener(type,()=>model.end());
window.document.addEventListener('visibilitychange',()=>{if(document.hidden){model.end();last=0;carry=0;}});
canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();model.end();stopped=true;out.textContent='3D表示が中断しました。';});
document.querySelector('#reset').addEventListener('click',()=>{if(!stopped)model=board();});
if(!stopped)window.requestAnimationFrame(frame);

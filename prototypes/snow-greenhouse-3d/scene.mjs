/* global document, window, requestAnimationFrame */
import {advance,bands,coveredCount,initial,mouth,radius} from './model.mjs';
const cv=document.querySelector('canvas'),status=document.querySelector('#status');
const gl=cv.getContext('webgl',{antialias:true});
let state=initial(),pointer=null,frame=0,stopped=false;
const unavailable=()=>{stopped=true;pointer=null;status.textContent='このブラウザーでは3Dを表示できません。';};
if(!gl)unavailable();else try{start();}catch{unavailable();}
function start(){
 const shader=(kind,src)=>{const s=gl.createShader(kind);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('3D shader unavailable');return s;};
 const program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,'attribute vec3 p;attribute vec3 c; varying vec3 rgb;void main(){rgb=c;gl_Position=vec4(p,1.);}'));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,'precision mediump float;varying vec3 rgb;void main(){gl_FragColor=vec4(rgb,1.);}'));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error('3D unavailable');gl.useProgram(program);gl.enable(gl.DEPTH_TEST);
 const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);for(const [name,offset] of [['p',0],['c',12]]){const loc=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,3,gl.FLOAT,false,24,offset);}
 const project=(x,y,z)=>[(.8*x-.55*z)/3.8,(-.3*x-.44*z+.9*y)/2.9,(.49*x+.7*z-.55*y)/-6];
 const at=(x,y,z)=>{const [a,b]=project(x,y,z);return [(a+1)/2,(1-b)/2];};
 const queue=()=>{if(!frame&&!stopped)frame=requestAnimationFrame(draw);};
 const message=()=>{if(stopped)return;status.textContent=state.heat?'熱 3 ・温室の花が開いた！':('雪 '+coveredCount(state)+' / 3 ・熱 0　雪玉を指で転がそう');};
 function draw(){frame=0;if(stopped)return;const d=Math.min(2,window.devicePixelRatio||1);const w=Math.round(cv.clientWidth*d),h=Math.round(cv.clientHeight*d);if(w<=0||h<=0){pointer=null;return;}if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h;}gl.viewport(0,0,w,h);gl.clearColor(.08,.12,.21,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);const data=[];
  function box(x,y,z,sx,sy,sz,c){const v=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map(([a,b,j])=>project(x+a*sx,y+b*sy,z+j*sz));[[0,1,2,3],[4,5,6,7],[0,1,5,4],[3,2,6,7],[1,2,6,5],[0,3,7,4]].forEach((f,k)=>{for(const i of [0,1,2,0,2,3])data.push(...v[f[i]],...c.map(l=>l*[.62,.72,.5,1,.8,.86][k]));});}
  box(0,-.15,0,1.9,.15,2.05,[.55,.35,.26]);
  for(let i=-3;i<=3;i++)box(i*.5,.004,0,.008,.006,2,[.35,.24,.21]);
  for(const [i,z] of bands.entries()){
   box(0,.012,z,.49,.012,.135,[.84,.49,.33]);
   if(!(state.covered&(1<<i)))box(0,.07,z,.49,.054,.135,[.83,.94,1]);
  }
  box(mouth[0],.02,mouth[1],.38,.055,.23,[.12,.17,.27]);
  for(const dx of [-.36,.36])box(dx,.10,mouth[1],.07,.10,.27,[.41,.76,.72]);
  box(-1.1,.06,-1.17,.26,.06,.27,[.26,.51,.38]);
  if(state.heat){box(-1.1,.19,-1.17,.04,.13,.04,[.28,.8,.52]);box(-1.1,.34,-1.17,.13,.065,.13,[1,.67,.37]);}
  if(!state.heat){
   const r=radius(state);
   const points=[[r,0,0],[-r,0,0],[0,r,0],[0,-r,0],[0,0,r],[0,0,-r]].map(([x,y,z])=>project(state.x+x,r+y*Math.cos(state.roll)-z*Math.sin(state.roll),state.z+y*Math.sin(state.roll)+z*Math.cos(state.roll)));
   [[0,2,4],[1,4,2],[0,4,3],[1,3,4],[0,5,2],[1,2,5],[0,3,5],[1,5,3]].forEach((face,i)=>{for(const j of face)data.push(...points[j],...(i<2?[.42,.73,.9]:[.83-i*.018,.94-i*.01,1]));});
  }
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,data.length/6);if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR){unavailable();return;}
 }
 const xy=e=>{const r=cv.getBoundingClientRect();return r.width>0&&r.height>0?[(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height]:null;};
 const distance=(a,b)=>Math.hypot((a[0]-b[0])*cv.clientWidth,(a[1]-b[1])*cv.clientHeight);
 const ground=p=>{const a=(p[0]*2-1)*3.8,b=(1-p[1]*2)*2.9-.9*.24;return [(.44*a-.55*b)/.517,(-.3*a-.8*b)/.517];};
 cv.addEventListener('pointerdown',e=>{if(stopped||state.heat||pointer||!e.isPrimary||(e.pointerType==='mouse'&&e.button!==0))return;const p=xy(e);if(!p||distance(p,at(state.x,radius(state),state.z))>30)return;const [x,z]=ground(p);pointer={id:e.pointerId,dx:state.x-x,dz:state.z-z};try{cv.setPointerCapture(e.pointerId);}catch{pointer=null;}});
 cv.addEventListener('pointermove',e=>{if(stopped||pointer?.id!==e.pointerId)return;const p=xy(e);if(!p){pointer=null;return;}const [x,z]=ground(p);state=advance(state,x+pointer.dx,z+pointer.dz);message();queue();});
 const cancel=e=>{if(pointer?.id!==e.pointerId)return;pointer=null;queue();};
 for(const event of ['pointerup','pointercancel','lostpointercapture'])cv.addEventListener(event,cancel);
 const interrupted=()=>{pointer=null;queue();};
 window.addEventListener('resize',interrupted);window.addEventListener('blur',interrupted);document.addEventListener('visibilitychange',()=>{if(document.hidden)interrupted();});cv.addEventListener('webglcontextlost',unavailable);message();queue();
}

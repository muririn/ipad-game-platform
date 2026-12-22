/* global document, window, requestAnimationFrame, performance */
import {collect,count,deposits,initial,machine,release,tray} from './model.mjs';
const cv=document.querySelector('canvas'),status=document.querySelector('#status');
const gl=cv.getContext('webgl',{antialias:true});
let state=initial(),pointer=null,effects=[],frame=0,stopped=false;
const unavailable=()=>{stopped=true;pointer=null;status.textContent='このブラウザーでは3Dを表示できません。';};
if(!gl)unavailable();else try{start();}catch{unavailable();}
function start(){
 const shader=(kind,src)=>{const s=gl.createShader(kind);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('3D shader unavailable');return s;};
 const program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,'attribute vec3 p;attribute vec3 c; varying vec3 rgb;void main(){rgb=c;gl_Position=vec4(p,1.);}'));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,'precision mediump float;varying vec3 rgb;void main(){gl_FragColor=vec4(rgb,1.);}'));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error('3D unavailable');gl.useProgram(program);gl.enable(gl.DEPTH_TEST);
 const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);for(const [name,offset] of [['p',0],['c',12]]){const loc=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,3,gl.FLOAT,false,24,offset);}
 const project=(x,y,z)=>[(.8*x-.55*z)/3.8,(-.3*x-.44*z+.9*y)/2.9,(.49*x+.7*z-.55*y)/-6];
 const at=(x,y,z)=>{const [a,b]=project(x,y,z);return [(a+1)/2,(1-b)/2];};
 const socket=at(machine[0],.67,machine[1]),lensAt=at(tray[0],.24,tray[1]),queue=()=>{if(!frame&&!stopped)frame=requestAnimationFrame(draw);};
 const message=()=>{if(stopped)return;status.textContent=state.lens==='fitted'?'レンズ装着！ 遠くの星が届いた（'+count(state)+'個）':state.lens==='ready'?'水色のレンズを、集塵機の上の金色の差し口へ。':'床の金色の星をタップ：'+count(state)+' / 4';};
 function draw(now){frame=0;if(stopped)return;const d=Math.min(2,window.devicePixelRatio||1);const w=Math.round(cv.clientWidth*d),h=Math.round(cv.clientHeight*d);if(w<=0||h<=0){pointer=null;return;}if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h;}gl.viewport(0,0,w,h);gl.clearColor(.08,.12,.21,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);const data=[];
  function box(x,y,z,sx,sy,sz,c){const v=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map(([a,b,j])=>project(x+a*sx,y+b*sy,z+j*sz));[[0,1,2,3],[4,5,6,7],[0,1,5,4],[3,2,6,7],[1,2,6,5],[0,3,7,4]].forEach((f,k)=>{for(const i of [0,1,2,0,2,3])data.push(...v[f[i]],...c.map(l=>l*[.62,.72,.5,1,.8,.86][k]));});}
  box(0,-.13,.15,2.85,.13,2.24,[.27,.48,.58]);for(let i=-2;i<=2;i++){box(i,.002,.15,.008,.007,2.18,[.39,.59,.64]);box(0,.004,i,2.78,.006,.008,[.39,.59,.64]);}
  const rad=state.lens==='fitted'?2.5:1.25;for(let i=0;i<48;i++){const t=i*Math.PI/24,x=machine[0]+Math.cos(t)*rad,z=machine[1]+Math.sin(t)*rad;if(z>=-2&&z<=2.3&&Math.abs(x)<=2.8)box(x,.022,z,.032,.015,.032,[.29,.76,.87]);}
  box(machine[0],.29,machine[1],.48,.29,.44,[.23,.59,.68]);box(machine[0],.61,machine[1],.22,.055,.20,state.lens==='fitted'?[.23,.95,1]:[1,.72,.31]);box(tray[0],.07,tray[1],.29,.07,.26,[.42,.36,.56]);if(state.lens==='ready'&&!pointer?.grip)box(tray[0],.24,tray[1],.16,.09,.16,[.27,.95,1]);
  if(pointer?.grip){const a=(pointer.pos[0]*2-1)*3.8,b=(1-pointer.pos[1]*2)*2.9-.9*.28;const x=(.44*a-.55*b)/.517,z=(-.3*a-.8*b)/.517;box(x,.28,z,.16,.09,.16,[.27,.95,1]);}
  deposits.forEach(([x,z],i)=>{if(!(state.taken&(1<<i)))box(x,.19,z,.10,.16,.095,i===4?[1,.71,.55]:[1,.92,.34]);});
  effects=effects.filter(e=>now-e.start<480);for(const e of effects){const q=Math.max(0,(now-e.start)/480),[x,z]=deposits[e.id];box(x*(1-q)+machine[0]*q,.2+.43*q+.55*Math.sin(q*Math.PI),z*(1-q)+machine[1]*q,.08,.1,.08,[1,.86,.37]);}
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,data.length/6);if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR){unavailable();return;}if(effects.length)queue();
 }
 const xy=e=>{const r=cv.getBoundingClientRect();return r.width>0&&r.height>0?[(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height]:null;};
 const distance=(a,b)=>Math.hypot((a[0]-b[0])*cv.clientWidth,(a[1]-b[1])*cv.clientHeight);
 const near=(a,b)=>distance(a,b)<=23;
 cv.addEventListener('pointerdown',e=>{if(stopped||pointer||!e.isPrimary||(e.pointerType==='mouse'&&e.button!==0))return;const p=xy(e);if(!p)return;pointer={id:e.pointerId,origin:p,pos:p,grip:state.lens==='ready'&&near(p,lensAt)};try{cv.setPointerCapture(e.pointerId);}catch{pointer=null;}queue();});
 cv.addEventListener('pointermove',e=>{if(pointer?.id===e.pointerId&&pointer.grip){const p=xy(e);if(p)pointer.pos=p;queue();}});
 const cancel=e=>{if(pointer?.id!==e.pointerId)return;pointer=null;queue();};cv.addEventListener('pointercancel',cancel);cv.addEventListener('lostpointercapture',cancel);
 cv.addEventListener('pointerup',e=>{if(stopped||pointer?.id!==e.pointerId)return;const p=xy(e),a=pointer;pointer=null;if(!p){queue();return;}const old=state;
  if(a.grip)state=release(state,true,near(p,socket)?'socket':'floor');else if(distance(p,a.origin)<16){const targets=deposits.slice(0,4).map(([x,z],i)=>({i,d:distance(p,at(x,.19,z))})).filter(t=>t.d<=23&&!(state.taken&(1<<t.i))).sort((x,y)=>x.d-y.d);if(targets.length)state=collect(state,targets[0].i);}
  deposits.forEach((_,i)=>{if((state.taken^old.taken)&(1<<i))effects.push({id:i,start:performance.now()});});message();queue();});
 const interrupted=()=>{pointer=null;queue();};
 window.addEventListener('resize',interrupted);window.addEventListener('blur',interrupted);document.addEventListener('visibilitychange',()=>{if(document.hidden)interrupted();});cv.addEventListener('webglcontextlost',unavailable);message();queue();
}

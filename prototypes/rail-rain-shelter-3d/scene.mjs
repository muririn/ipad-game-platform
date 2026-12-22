/* global document, window, requestAnimationFrame, performance */
import {STAGE,initial,walk,sit,pushWindow} from './model.mjs';
const cv=document.querySelector('canvas'),status=document.querySelector('#status');
const gl=cv.getContext('webgl',{antialias:true});
let state=initial(),pointer=null,seatAt=0,frame=0,stopped=false;
const unavailable=()=>{stopped=true;pointer=null;status.textContent='このブラウザーでは3Dを表示できません。';};
if(!gl)unavailable();else try{start();}catch{unavailable();}
function start(){
 const shader=(kind,src)=>{const s=gl.createShader(kind);gl.shaderSource(s,src);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS))throw new Error('3D shader unavailable');return s;};
 const program=gl.createProgram();gl.attachShader(program,shader(gl.VERTEX_SHADER,'attribute vec3 p;attribute vec3 c; varying vec3 rgb;void main(){rgb=c;gl_Position=vec4(p,1.);}'));gl.attachShader(program,shader(gl.FRAGMENT_SHADER,'precision mediump float;varying vec3 rgb;void main(){gl_FragColor=vec4(rgb,1.);}'));gl.linkProgram(program);if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw new Error('3D unavailable');gl.useProgram(program);gl.enable(gl.DEPTH_TEST);
 const buf=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buf);for(const [name,offset] of [['p',0],['c',12]]){const loc=gl.getAttribLocation(program,name);gl.enableVertexAttribArray(loc);gl.vertexAttribPointer(loc,3,gl.FLOAT,false,24,offset);}
 const project=(x,y,z)=>[(.8*x-.55*z)/3.8,(-.3*x-.44*z+.9*y)/2.9,(.49*x+.7*z-.55*y)/-6];
 const at=(x,y,z)=>{const [a,b]=project(x,y,z);return [(a+1)/2,(1-b)/2];};
 const queue=()=>{if(!frame&&!stopped)frame=requestAnimationFrame(draw);};
 const message=()=>{if(stopped)return;const text={rain:'雨を避けよう。軒下の床をタップ。',shelter:'木のベンチに座る。',seated:'窓を右に押す。',open:'ユイ：雨が止むより先に、帰ってくる音を待ってる。'}[state.phase];if(status.textContent!==text)status.textContent=text;};
 function draw(now){frame=0;if(stopped)return;const d=Math.min(2,window.devicePixelRatio||1);const w=Math.round(cv.clientWidth*d),h=Math.round(cv.clientHeight*d);if(w<=0||h<=0){pointer=null;return;}if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h;}gl.viewport(0,0,w,h);gl.clearColor(.08,.12,.21,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);const data=[];
  function box(x,y,z,sx,sy,sz,c){const v=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map(([a,b,j])=>project(x+a*sx,y+b*sy,z+j*sz));[[0,1,2,3],[4,5,6,7],[0,1,5,4],[3,2,6,7],[1,2,6,5],[0,3,7,4]].forEach((f,k)=>{for(const i of [0,1,2,0,2,3])data.push(...v[f[i]],...c.map(l=>l*[.62,.72,.5,1,.8,.86][k]));});}
  box(0,-.1,0,2.3,.1,2.1,[.24,.36,.48]);
  box(0,.002,-.75,2.25,.008,1.2,[.50,.43,.38]);
  for(const x of [-1.95,1.95])box(x,.64,-.56,.055,.64,.055,[.50,.38,.27]);
  box(0,1.34,-1.44,2,.08,.36,[.34,.31,.36]);
  const [bx,bz]=STAGE.bench,[wx,wz]=STAGE.window;
  box(bx,.25,bz,.62,.09,.19,[.82,.60,.33]);box(bx,.48,bz-.16,.62,.10,.05,[.69,.45,.26]);
  for(const x of [wx-.37,wx+.37])box(x,.69,wz,.035,.40,.04,[.54,.35,.22]);
  for(const y of [.32,1.08])box(wx,y,wz,.4,.035,.05,[.54,.35,.22]);
  const open=state.phase==='open',turn=open?1:Math.max(0,Math.min(1,(pointer?.action==='window'&&state.phase==='seated'?pointer.push??0:0)/26));
  if(turn>0){for(let i=0;i<7;i++)box(wx-.33+i*.052,.71,wz-i*.061*turn,.038,.31,.026,[.31,.68,.80]);}
  else box(wx,.71,wz,.34,.33,.032,[.23,.52,.70]);
  for(const z of [-1.59,-1.85])box(0,.035,z,2.13,.025,.027,open?[.97,.81,.39]:[.46,.53,.62]);
  const heroSeated=['seated','open'].includes(state.phase),yuiSeated=heroSeated&&(now-seatAt>=280||open);
  function person(x,z,sitting,yui){const h=sitting?.43:.55,c=yui?[.99,.73,.27]:[.30,.57,.91],side=open?.11:0;
   box(x,h-.15,z,yui?.12:.16,sitting?.12:.19,.09,c);box(x+side,h+.12,z,.095,.106,.099,[1,.79,.62]);
   if(yui){box(x+side,h+.24,z,.10,.05,.09,[.77,.31,.38]);box(x,h+.01,z+.085,.14,.04,.035,[.83,.30,.26]);}
   else {box(x+side,h+.23,z,.105,.035,.145,[.15,.24,.39]);box(x+side,h+.28,z,.084,.05,.084,[.19,.29,.43]);}
   const k=sitting?.11:.02;for(const t of [-.061,.061])box(x+t,.15,z+k,.045,.125,.052,[.20,.24,.34]);
  }
  person(state.x,state.z,heroSeated,false);person(yuiSeated?bx+.26:bx+.62,yuiSeated?bz:bz-.06,yuiSeated,true);
  for(let i=0;i<10;i++)box(-1.9+i*.37,.24+(i%3)*.19,1.28+(i%2)*.25,.008,.10,.011,[.52,.69,.86]);
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,data.length/6);if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR){unavailable();return;}if(heroSeated&&!yuiSeated)queue();
 }
 const xy=e=>{const r=cv.getBoundingClientRect();return r.width>0&&r.height>0?[(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height]:null;};
 const distance=(a,b)=>Math.hypot((a[0]-b[0])*cv.clientWidth,(a[1]-b[1])*cv.clientHeight);
 const benchPoint=at(STAGE.bench[0],.42,STAGE.bench[1]),windowPoint=at(STAGE.window[0],.71,STAGE.window[1]);
 const ground=p=>{const a=(p[0]*2-1)*3.8,b=(1-p[1]*2)*2.9;return[(.44*a-.55*b)/.517,(-.3*a-.8*b)/.517];};
 cv.addEventListener('pointerdown',e=>{if(stopped||pointer||!e.isPrimary||(e.pointerType==='mouse'&&e.button!==0))return;const p=xy(e);if(!p)return;const v=distance(p,windowPoint),u=distance(p,benchPoint);pointer={id:e.pointerId,p,action:v<=30&&v<u?'window':u<=30?'bench':'walk',push:0};try{cv.setPointerCapture(e.pointerId);}catch{pointer=null;}});
 cv.addEventListener('pointermove',e=>{if(stopped||pointer?.id!==e.pointerId||pointer.action!=='window')return;const p=xy(e);if(p){pointer.push=(p[0]-pointer.p[0])*cv.clientWidth;queue();}});
 cv.addEventListener('pointerup',e=>{if(stopped||pointer?.id!==e.pointerId)return;const p=xy(e),a=pointer;pointer=null;if(!p){queue();return;}const old=state;
  if(a.action==='window')state=pushWindow(state,{primary:e.isPrimary,matched:true,cancelled:false,push:(p[0]-a.p[0])*cv.clientWidth});
  else if(distance(p,a.p)<13){if(a.action==='bench'){state=sit(state);if(state!==old)seatAt=performance.now();}else state=walk(state,...ground(p));}
  if(state!==old)message();queue();
 });
 const cancel=e=>{if(pointer?.id===e.pointerId){pointer=null;queue();}};for(const event of ['pointercancel','lostpointercapture'])cv.addEventListener(event,cancel);
 const interrupted=()=>{pointer=null;queue();};
 window.addEventListener('resize',interrupted);window.addEventListener('blur',interrupted);document.addEventListener('visibilitychange',()=>{if(document.hidden)interrupted();});cv.addEventListener('webglcontextlost',unavailable);message();queue();
}

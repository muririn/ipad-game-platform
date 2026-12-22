/* global document, window, requestAnimationFrame */
import {initial,walk,pick,place,hand,WEDGE,BAD,GOOD} from './model.mjs';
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
 function draw(now){frame=0;if(stopped)return;const d=Math.min(2,window.devicePixelRatio||1);const w=Math.round(cv.clientWidth*d),h=Math.round(cv.clientHeight*d);if(w<=0||h<=0){pointer=null;return;}if(cv.width!==w||cv.height!==h){cv.width=w;cv.height=h;}gl.viewport(0,0,w,h);gl.clearColor(.08,.12,.21,1);gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);const data=[];
  function box(x,y,z,sx,sy,sz,c){const v=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map(([a,b,j])=>project(x+a*sx,y+b*sy,z+j*sz));[[0,1,2,3],[4,5,6,7],[0,1,5,4],[3,2,6,7],[1,2,6,5],[0,3,7,4]].forEach((f,k)=>{for(const i of [0,1,2,0,2,3])data.push(...v[f[i]],...c.map(l=>l*[.62,.72,.5,1,.8,.86][k]));});}

  box(0,-.12,0,2.15,.12,2,[.29,.42,.49]);
  for(let i=-4;i<=4;i++)box(i*.45,.004,0,.218,.008,2,[.39,.34,.27]);
  for(const [x,z] of [BAD,GOOD]){const raised=x===GOOD[0];box(x,raised?.25:.19,z,.065,raised?.15:.19,.074,[.61,.36,.19]);}
  for(const x of [-.43,.48])box(x,.19,-.92,.065,.19,.065,[.61,.36,.19]);
  const fixed=state.kind==='wedged',tilt=fixed?0:.14*Math.sin(now/215);
  for(let i=-6;i<=6;i++){const x=i*.089;box(x,.42+x*tilt,-.65,.054,.051,.26,[.78,.52,.29]);}
  for(let i=-6;i<=6;i++){const x=i*.089;box(x,.67+x*tilt,-.89,.054,.08,.03,[.69,.43,.24]);}
  function person(x,z,yui){const c=yui?[.99,.73,.27]:[.30,.57,.91];
   box(x,.39,z,.13,.19,.09,c);box(x,.67,z,.095,.106,.099,[1,.79,.62]);
   box(x,.79,z,.106,.041,.095,yui?[.77,.31,.38]:[.15,.24,.39]);
   for(const t of [-.061,.061])box(x+t,.15,z,.045,.125,.052,[.20,.24,.34]);
  }
  person(state.x,state.z,false);person(.72,-.45,true);
  box(fixed?.81:.62,fixed?.36:.46,-.49,.052,.076,.063,[.99,.73,.27]);
  const [wx,wz]=state.kind==='ground'?WEDGE:fixed?GOOD:pointer?.action==='drag'&&pointer.preview?ground(pointer.preview,.16):hand(state);
  for(let i=0;i<5;i++){const y=.016+i*.014;box(wx-.07+i*.033,fixed?y:y+.045,wz,.021,y,.078,[.97,.72,.27]);}
  gl.bufferData(gl.ARRAY_BUFFER,new Float32Array(data),gl.DYNAMIC_DRAW);gl.drawArrays(gl.TRIANGLES,0,data.length/6);
  cv.dataset.kind=state.kind;cv.dataset.rejected=String(state.rejected);cv.dataset.line=String(state.line);
  if(gl.isContextLost()||gl.getError()!==gl.NO_ERROR){unavailable();return;}if(!fixed)queue();
 }
 const xy=e=>{const r=cv.getBoundingClientRect();return r.width>0&&r.height>0?[(e.clientX-r.left)/r.width,(e.clientY-r.top)/r.height]:null;};
 const distance=(a,b)=>Math.hypot((a[0]-b[0])*cv.clientWidth,(a[1]-b[1])*cv.clientHeight);
 const ground=(p,y=0)=>{const a=(p[0]*2-1)*3.8,b=(1-p[1]*2)*2.9-.9*y;return[(.44*a-.55*b)/.517,(-.3*a-.8*b)/.517];};
 const message=()=>{status.textContent=state.kind==='wedged'?'ベンチが止まった！ ユイ：これなら一人でも座れるね。':state.kind==='held'?(state.rejected?'まだ揺れる。木片は手に残った。':'木片を浮いた脚のすき間へ押し込もう。'):'足元の木片を拾って、がたつくベンチを直そう。';};
 cv.addEventListener('pointerdown',e=>{if(stopped||pointer||state.kind==='wedged'||!e.isPrimary||e.button!==0)return;const p=xy(e);if(!p)return;
 const [x,z]=state.kind==='ground'?WEDGE:hand(state);
 const hit=distance(p,at(x,.16,z))<=27;
 pointer={id:e.pointerId,p,action:hit?(state.kind==='ground'?'pick':'drag'):'walk',preview:null};try{cv.setPointerCapture(e.pointerId);}catch{pointer=null;}});
 cv.addEventListener('pointermove',e=>{if(!stopped&&pointer?.id===e.pointerId&&pointer.action==='drag'){pointer.preview=xy(e);queue();}});
 cv.addEventListener('pointerup',e=>{if(stopped||pointer?.id!==e.pointerId)return;const a=pointer,p=xy(e);pointer=null;if(!p){queue();return;}
 const travel=distance(p,a.p),old=state;
 if(a.action==='drag'&&travel>12){const [x,z]=ground(p,.16);state=place(state,{primary:e.isPrimary,matched:true,cancelled:false,x,z});}
 else if(travel<12){if(a.action==='pick')state=pick(state);else if(a.action==='walk')state=walk(state,...ground(p));}
 if(old!==state)message();queue();});
 const cancel=e=>{if(pointer?.id===e.pointerId){pointer=null;queue();}};for(const event of ['pointercancel','lostpointercapture'])cv.addEventListener(event,cancel);
 const interrupted=()=>{pointer=null;queue();};window.addEventListener('resize',interrupted);window.addEventListener('blur',interrupted);document.addEventListener('visibilitychange',()=>{if(document.hidden)interrupted();});
 cv.addEventListener('webglcontextlost',unavailable);message();queue();
}

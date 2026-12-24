'use strict';
const el=id=>document.getElementById(id);
const canvas=el('world'), pad=el('pad'), nub=el('nub');
let ctx=null;
try{ctx=canvas.getContext('2d',{alpha:false});}catch{ctx=null;}
const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
if(!ctx){el('begin').disabled=true;el('quest').hidden=false;el('quest').textContent='この端末では3D試遊を描画できません。';}
const P={x:0,z:5,face:0}, Y={x:0,z:.5}, S={x:3,z:-1.55};let state='title',step=0,moving=0,last=0,block=0;
const v=(x,y,z)=>[x,y,z],add=(a,b)=>a.map((n,i)=>n+b[i]),sub=(a,b)=>a.map((n,i)=>n-b[i]),mul=(a,s)=>a.map(n=>n*s),dot=(a,b)=>a.reduce((n,x,i)=>n+x*b[i],0),unit=a=>mul(a,1/(Math.hypot(...a)||1)),cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
const fixed=[];let mesh=fixed;
const light=unit(v(-2,5,3));
const shades=new Map();
function shaded(color,vertices){
 const n=cross(sub(vertices[1],vertices[0]),sub(vertices[2],vertices[0]));
 const h=Math.round(15*(.72+.28*Math.abs(dot(unit(n),light))))/15,key=color+h;
 if(!shades.has(key)){const k=parseInt(color.slice(1),16);shades.set(key,'rgb('+[(k>>16)&255,(k>>8)&255,k&255].map(v=>Math.round(v*h)).join(',')+')');}
 return shades.get(key);
}
function poly(points,c,bias=0){mesh.push({points,c:shaded(c,points),bias});}
function box(x,y,z,w,h,d,c){
 const a=x-w/2,b=x+w/2,f=z-d/2,g=z+d/2,t=y+h;
 const q=[[a,y,f],[b,y,f],[b,t,f],[a,t,f],[a,y,g],[b,y,g],[b,t,g],[a,t,g]];
 for(const i of [[0,1,2,3],[4,7,6,5],[0,3,7,4],[1,5,6,2],[3,2,6,7]]) poly(i.map(k=>q[k]),c);
}
function roof(x,y,z,w,d,h,color){
 const a=x-w/2,b=x+w/2,f=z-d/2,g=z+d/2;
 poly([[a,y,f],[x,y+h,f],[x,y+h,g],[a,y,g]],color);
 poly([[b,y,f],[b,y,g],[x,y+h,g],[x,y+h,f]],color);
 poly([[a,y,g],[x,y+h,g],[b,y,g]],'#9b6471');
 poly([[a,y,f],[b,y,f],[x,y+h,f]],'#8f6778');
}
function slab(x,z,w,d,y,c){poly([[x-w/2,y,z-d/2],[x+w/2,y,z-d/2],[x+w/2,y,z+d/2],[x-w/2,y,z+d/2]],c, .005);}
const shelf=[4.20,-4.65,.90,.24];
const noticeboard={x:5.57,z:-5.5};
const ticket=[4.72,.73,-5.10];
const ticketKey='empty-seat-station3d:optional-ticket:v1';
let ticketHit=null;
let ticketFound=false;
try{ticketFound=globalThis.localStorage?.getItem(ticketKey)==='1';}catch{/* Storage is optional. */}
const obstacles=[shelf,[-2.8,-2.65,3.4,2.5],[3,-2.05,2.45,.52],[3.55,-4.8,.10,1.7],[6.35,-4.8,.10,1.7],[4.95,-5.6,2.9,.10],[3.85,-3.98,.7,.10],[6.05,-3.98,.7,.10]];
for(let x=-10;x<=10;x++)for(let z=-12;z<=9;z++){
 const station=z>=-5&&z<=7&&Math.abs(x)<=6;
 const colors=station?['#b6b2a7','#a3a9aa']:z<-6?['#6c8d76','#64836f']:['#5b847d','#567c75'];
 slab(x,z,1.008,1.008,-.03,colors[(x+z)&1]);
 if(station&&((x+z)&1)&&Math.abs(x)%2===0)slab(x,z,1.005,.029,.001,'#899b9a');
}
for(let z=-10;z<9;z++){
 slab(0,z,.72,1.008,.005,'#d8bb92');
 slab(5.82,z,.74,1.01,.008,'#344757');
 slab(5.82,z,.40,1.008,.011,'#f8d172');
 slab(5.82,z,.22,.076,.015,'#87602d');
 for(const x of [7.15,8.05])slab(x,z,.11,1.02,.015,'#d3b2a9');
 slab(7.6,z,1.50,.22,.005,'#655568');
}
for(const [x,z] of [[0,4.1],[0,2.7],[0,1.3]]){
 poly([[x-.20,.02,z+.12],[x,.02,z-.18],[x+.20,.02,z+.12]],'#724e48',.026);
}
// Far landmarks stay within the backdrop; collision and walk bounds do not change.
for(const [x,z,scale] of [[-4.5,-10,1],[.9,-11,.85],[4.3,-10,.72],[8.5,-9,.82]]){
 box(x,0,z,1.8*scale,1.25*scale,1.50*scale,'#72939b');
 roof(x,1.25*scale,z,2.2*scale,1.70*scale,.75*scale,'#587b87');
}
box(-2.8,0,-2.65,3.4,2.5,2.5,'#e8c79c');roof(-2.8,2.5,-2.65,3.8,2.95,.86,'#80516f');
box(-2.8,.04,-1.39,.8,1.76,.055,'#716075');
for(const x of [-3.8,-1.8]){box(x,1.08,-1.37,.68,.67,.06,'#78596d');box(x,1.16,-1.32,.54,.51,.035,'#f4c17c');}
for(const x of [-4.1,-1.55])box(x,0,-.55,.12,2.15,.13,'#725b71');
box(-2.8,2.13,-.73,3.43,.13,1.1,'#997084');
box(3,.51,-2.06,2.34,.15,.52,'#b58068');box(3,.69,-2.30,2.34,.34,.12,'#9c6e65');
for(const x of [2.05,3.95])box(x,0,-2.06,.14,.54,.2,'#54475f');
box(3,.67,-2.02,.65,.05,.4,'#82a59b');
// An actual opening paired with the wall collision bounds above.
const stationForegroundStart=fixed.length;
for(const x of [3.85,6.05])box(x,0,-3.98,.7,1.57,.1,'#97aba0');
box(4.95,1.38,-3.98,1.5,.19,.1,'#97aba0');
box(4.95,1.48,-3.78,2.6,.09,.55,'#47769f');
roof(4.95,1.57,-4.8,3.1,1.9,.55,'#625c78');
const stationForeground=new Set(fixed.slice(stationForegroundStart));
box(3.55,0,-4.8,.1,1.57,1.7,'#97aba0');
box(6.35,0,-4.8,.1,1.57,1.7,'#97aba0');
box(4.95,0,-5.6,2.9,1.57,.1,'#97aba0');
box(4.95,.85,-5.51,.33,.36,.14,'#e4a052');
box(noticeboard.x,.88,noticeboard.z,.65,.43,.10,'#695267');
box(noticeboard.x,.93,noticeboard.z+.06,.53,.33,.025,'#ebddb8');
for(const dx of [-.14,.13])box(noticeboard.x+dx,1.01,noticeboard.z+.08,.15,.17,.014,'#f8f1dc');
box(shelf[0],0,shelf[1],shelf[2],1.36,shelf[3],'#695267');
box(shelf[0],.65,shelf[1],shelf[2]+.02,.07,shelf[3]+.025,'#aa836e');
box(4.64,.01,-4.94,.22,.015,.12,'#d9cdb2');
let stationInside=false,stationBlend=0;
for(const [x,z] of [[-5.2,3.7],[4.7,2.5],[-5.25,-3.3],[4.6,-.3]]){
 box(x,0,z,.1,1.85,.11,'#65576c');box(x,1.76,z,.29,.34,.29,'#f9c97d');roof(x,2.10,z,.35,.35,.13,'#72586c');
}
for(const [x,z] of [[-7,-4],[-8,4],[-6,-8],[2,-8],[6,-8],[-7,-1]]){box(x,0,z,.23,1.4,.25,'#715866');box(x,1.14,z,1.04,1.25,1.14,'#688f86');box(x,1.85,z,.68,1.02,.7,'#78a095');}
/** Local Yui mesh adapter. Feet are the origin, +Z faces the viewer. No UI or dependency. */
const yuiPalette = Object.freeze({
  hair:'#302630', hairLight:'#53424e', skin:'#d7a68f', coat:'#e1c3af', cuff:'#603444',
  scarf:'#673e54', scarfLight:'#9a6e7e', trousers:'#3f303a', boots:'#403039',
  case:'#543b3b', clasp:'#aa7847', eye:'#392d39', lip:'#89535c',
});
function emitYui(box, {x=0,z=0,face=1,pose='idle',expression='neutral',phase=0,reducedMotion=false,palette=yuiPalette}={}) {
  const forward = face < 0 ? -1 : 1;
  const bob = pose==='idle' && !reducedMotion ? .012*Math.sin(phase) : 0;
  const solid=(a,b,c,w,h,d,t)=>box(x+a*forward,b,z+c*forward,w,h,d,palette[t]??yuiPalette[t]);
  for(const a of [-.13,.13]){
    solid(a,0,.028,.18,.14,.27,'boots');
    solid(a,.12,0,.15,.33,.18,'trousers');
  }
  const B=(a,b,c,w,h,d,t)=>solid(a,b+bob,c,w,h,d,t);
  B(0,.29,0,.46,.15,.34,'cuff');
  B(0,.36,0,.51,.21,.35,'coat');
  B(0,.51,0,.47,.35,.34,'coat');
  B(0,.81,.07,.47,.087,.27,'scarf');
  B(.13,.67,.189,.13,.18,.045,'scarfLight');
  B(-.29,.45,pose==='greet'?.11:0,.16,pose==='greet'?.43:.33,.23,'coat');
  B(-.29,pose==='greet'?.81:.43,pose==='greet'?.17:.03,.16,.075,.20,'cuff');
  B(-.29,pose==='greet'?.89:.39,pose==='greet'?.23:.035,.11,.071,.105,'skin');
  B(.29,.47,0,.16,.32,.23,'coat');
  B(.29,.45,.015,.16,.072,.20,'cuff');
  B(.29,.40,.03,.11,.07,.11,'skin');
  B(.39,.24,pose==='wait'?.10:.03,.26,.22,.19,'case');
  B(.36,.455,.026,.10,.061,.08,'case');
  B(.39,.36,pose==='wait'?.202:.131,.055,.042,.024,'clasp');
  B(0,.86,0,.49,.43,.45,'skin');
  B(0,1.23,0,.56,.20,.51,'hair');
  B(-.16,1.157,.21,.22,.12,.12,'hairLight');
  B(.118,1.19,.22,.21,.10,.10,'hair');
  B(-.224,.98,.02,.085,.30,.49,'hair');
  B(.222,.95,.02,.095,.34,.49,'hair');
  for(const [a,y,z0] of [[.247,.91,.105],[.244,.83,.146],[.252,.74,.164],[.261,.65,.172]]){
    B(a,y,z0,.119,.125,.122,y>.8?'hair':'hairLight');
  }
  B(.258,.65,.182,.109,.047,.115,'scarfLight');
  for(const a of [-.102,.102]) B(a,1.056,.233,.047,expression==='warm'?.023:.046,.020,'eye');
  B(0,expression==='worried'?.976:.963,.233,expression==='warm'?.093:.056,.020,.022,'lip');
}

function person(x,z,kind,face,walk){
 if(kind==="yui"){emitYui(box,{x,z,face,reducedMotion:reduced});return;}
 const y=0;
 const hero=kind==='hero',hair=hero?'#30364e':'#536d99',cloth=hero?'#7195a7':'#e7aa70';
 const gait=hero&&walk&&!reduced?Math.sin(walk):0;
 for(const side of [-1,1]){const swing=side*gait,lift=.055*Math.max(0,swing);box(x+side*.14,lift,z+swing*.07*(Math.sign(face)||1),.2,.38-lift,.2,'#35475d');}
 box(x,y+.31,z,.54,.58,.37,cloth);box(x-.32,y+.44,z,.18,.35,.25,cloth);box(x+.32,y+.44,z,.18,.35,.25,cloth);
 box(x,y+.84,z,.52,.48,.49,'#efbd92');box(x,y+1.22,z,.58,.22,.54,hair);
 box(x-.243,y+1.01,z,.085,.22,.50,hair);box(x+.243,y+1.01,z,.085,.22,.50,hair);
 const front=Math.sign(face)||1;
 for(const i of [-1,1])box(x+i*.12,y+1.06,z+front*.247,.055,.05,.037,'#4c425a');
 if(!hero){box(x+.198,y+1.19,z+.254,.106,.085,.055,'#ffd774');box(x,y+.80,z+.19,.48,.095,.07,'#fff0c7');}
 else {box(x,y+.77,z,.58,.095,.425,'#a34939');box(x-.075,y+.65,z-front*.234,.13,.22,.075,'#a34939');box(x+.362,y+.31,z,.29,.255,.31,'#79503a');box(x+.362,y+.477,z+.016,.31,.088,.32,'#a77550');}
}
let W=0,H=0,ratio=1;
function resize(){
 ratio=Math.min(devicePixelRatio||1,1.65);W=canvas.clientWidth;H=canvas.clientHeight;
 canvas.width=Math.round(W*ratio);canvas.height=Math.round(H*ratio);
 if(ctx)ctx.setTransform(ratio,0,0,ratio,0,0);
}
addEventListener('resize',resize);resize();
function render(now){
 ticketHit=null;
 if(!ctx||!W||!H)return;
 const sky=ctx.createLinearGradient(0,0,0,H);sky.addColorStop(0,'#446f91');sky.addColorStop(.68,'#e6bbb1');sky.addColorStop(1,'#9aadc0');ctx.fillStyle=sky;ctx.fillRect(0,0,W,H);
 const wideTarget=v(P.x,.25,P.z-.78),wideOffset=v(3.15,4.45,7.45);
 // At rest only: let the two figures sit side by side, without moving either person.
 // Walking always uses the unchanged camera and controller directions.
 const dx=P.x-Y.x,dz=P.z-Y.z,sep=Math.hypot(dx,dz);
 const rest=state==='play'&&moving===0&&near()==='yui'&&sep>.01;
 const yuiModal=state==='modal'&&el('modal-title').textContent==='ユイ'&&sep>.01;
 const showSide=rest||yuiModal;
 const side=showSide?unit(v(dz,0,-dx)):v(1,0,0);
 const withinBraidView=side[0]<0?mul(side,-1):side;
 const focus=showSide?v((P.x+Y.x)*.5,.63,(P.z+Y.z)*.5):wideTarget;
 const offset=showSide?add(mul(withinBraidView,6.15),v(0,3.25,.92)):wideOffset;
 const blend=showSide||reduced?0:stationBlend;
 const cam=add(focus,add(mul(offset,1-blend),mul(v(.6,2.9,4.7),blend))),f=unit(sub(focus,cam)),r=unit(cross(f,v(0,1,0))),u=cross(r,f),lens=Math.min(W*.96,H*.83);
 const tr=a=>{const p=sub(a,cam);return [dot(p,r),dot(p,u),dot(p,f)]};
 const project=a=>[W*.5+lens*a[0]/a[2],H*.46-lens*a[1]/a[2]];
 const nearClip=(source)=>{const dst=[];for(let i=0;i<source.length;i++){const a=source[i],b=source[(i+1)%source.length];if(a[2]>.20)dst.push(a);if((a[2]>.20)!==(b[2]>.20)){const s=(.20-a[2])/(b[2]-a[2]);dst.push(add(a,mul(sub(b,a),s)));}}return dst;};
 const all=fixed.slice();mesh=all;person(Y.x,Y.z,'yui',1,0);person(P.x,P.z,'hero',P.face,moving);if(ticketAvailable()&&!shelfBlocks(cam,ticket)){box(ticket[0],ticket[1]-.06,ticket[2],.24,.12,.025,'#f9db84');}mesh=fixed;
 const polygons=[];
 for(const a of all){const q=nearClip(a.points.map(tr));if(q.length<3)continue;const xy=q.map(project);
  if(xy.every(p=>p[0]<0)||xy.every(p=>p[0]>W)||xy.every(p=>p[1]<0)||xy.every(p=>p[1]>H))continue;
  polygons.push([q.reduce((sum,n)=>sum+n[2],0)/q.length-a.bias,xy,a.c,stationForeground.has(a)?1-.60*stationBlend:1]);}
 polygons.sort((a,b)=>b[0]-a[0]);
 for(const [,q,color,alpha] of polygons){ctx.beginPath();ctx.moveTo(...q[0]);for(const v of q.slice(1))ctx.lineTo(...v);ctx.closePath();ctx.fillStyle=color;ctx.globalAlpha=alpha;ctx.fill();}
 ctx.globalAlpha=1;
 if(ticketAvailable()&&!shelfBlocks(cam,ticket)){
  const point=tr(ticket);
  if(point[2]>.2){
   const [x,y]=project(point);
   if(x>=22&&x<=W-22&&y>=22&&y<=H-22){
    ticketHit=[x,y];
    ctx.fillStyle='#fff2ae';
    ctx.fillRect(x-5,y-3,10,6);
    ctx.fillStyle='#a8794b';
    ctx.fillRect(x-2,y-2,1,4);
   }
  }
 }
 if(state==='play'){
  for(const [name,x,y,z,color] of [['灯りの駅',-2.8,2.40,-.10,'#3c2946'],['1番のりば',5.4,1.16,-1.35,'#263f59']]){
   const anchor=tr([x,y,z]);if(anchor[2]<.2)continue;
   const [sx,sy]=project(anchor);
   if(sx<35||sx>W-35||sy<35||sy>H-100)continue;
   const px=Math.max(12,Math.min(16,18-anchor[2]*.52));
   ctx.font='bold '+px+'px system-ui';ctx.textAlign='center';
   const width=Math.ceil(ctx.measureText(name).width)+10;
   ctx.fillStyle=color;ctx.fillRect(sx-width/2,sy-px-2,width,px+7);
   ctx.fillStyle='#fff3da';ctx.fillText(name,sx,sy);
  }
 }
 const label=tr([Y.x,1.85,Y.z]);if(label[2]>.2&&state==='play'){
 const [x,y]=project(label);ctx.font='bold 13px system-ui';ctx.textAlign='center';ctx.fillStyle='#283449';ctx.fillRect(x-20,y-15,40,19);ctx.fillStyle='#fff0cc';ctx.fillText('ユイ',x,y);}
}
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x)),dist=q=>Math.hypot(P.x-q.x,P.z-q.z);
function shelfBlocks(from,to){
 const [x,z,w,d]=shelf;
 let lo=0,hi=1;
 const bounds=[[x-w/2,x+w/2],[0,1.36],[z-d/2,z+d/2]];
 for(let i=0;i<3;i++){
  const delta=to[i]-from[i],[a,b]=bounds[i];
  if(Math.abs(delta)<.0001){if(from[i]<a||from[i]>b)return false;continue;}
  const t1=(a-from[i])/delta,t2=(b-from[i])/delta;
  lo=Math.max(lo,Math.min(t1,t2));hi=Math.min(hi,Math.max(t1,t2));
  if(lo>hi)return false;
 }
 return true;
}
function ticketAvailable(){
 return state==='play'&&!ticketFound&&stationInside&&P.z<shelf[1]-shelf[3]/2-.04&&
  Math.hypot(P.x-ticket[0],P.z-ticket[2])<=1.15&&!shelfBlocks([P.x,1.05,P.z],ticket);
}
canvas.onclick=e=>{
 if(!ticketHit||!ticketAvailable())return;
 const rect=canvas.getBoundingClientRect();
 if(rect.width<=0||rect.height<=0)return;
 const x=(e.clientX-rect.left)*W/rect.width,y=(e.clientY-rect.top)*H/rect.height;
 if(!Number.isFinite(x)||!Number.isFinite(y)||Math.hypot(x-ticketHit[0],y-ticketHit[1])>22)return;
 ticketFound=true;ticketHit=null;
 let saved=false;
 try{globalThis.localStorage?.setItem(ticketKey,'1');saved=globalThis.localStorage?.getItem(ticketKey)==='1';}catch{/* Report unavailable storage below. */}
 panel({label:'荷棚の裏',title:'雨粒の切符',copy:'金色の雨粒と、小さな窓の模様がある。ユイに見せてみよう。'+(saved?'':' この端末では取得を保存できませんでした。')});
};
const pressed=new Set();let drag=null,axis=[0,0];
function setAxis(e){const b=pad.getBoundingClientRect(),dx=e.clientX-b.left-b.width/2,dy=e.clientY-b.top-b.height/2,n=Math.max(Math.hypot(dx,dy),b.width*.29);axis=[dx/n,dy/n];nub.style.setProperty('--jx',axis[0]*b.width*.24+'px');nub.style.setProperty('--jy',axis[1]*b.height*.24+'px');}
function clear(){moving=0;drag=null;axis=[0,0];pressed.clear();nub.style.setProperty('--jx','0px');nub.style.setProperty('--jy','0px');}
pad.onpointerdown=e=>{if(state!=='play'||drag!==null)return;try{pad.setPointerCapture?.(e.pointerId);}catch{return;}drag=e.pointerId;setAxis(e);};
pad.onpointermove=e=>{if(e.pointerId===drag)setAxis(e);};
pad.onpointerup=pad.onpointercancel=pad.onlostpointercapture=e=>{if(e.pointerId===drag)clear();};
const navKeys=new Set(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','w','a','s','d']);
addEventListener('keydown',e=>{if(state==='play'&&navKeys.has(e.key)){pressed.add(e.key);e.preventDefault();}if(state==='play'&&!e.repeat&&e.key==='e')interact();if(e.key==='Escape'&&state==='modal'){e.preventDefault();close();}});
addEventListener('keyup',e=>pressed.delete(e.key));addEventListener('blur',clear);document.addEventListener('visibilitychange',clear);
function free(x,z){return x>=-6.1&&x<=6.1&&z>=-6.7&&z<=7.15&&Math.hypot(x-Y.x,z-Y.z)>=.62&&!obstacles.some(([a,b,w,d])=>Math.abs(x-a)<w/2+.23&&Math.abs(z-b)<d/2+.23);}
function near(){if(step===1&&dist(S)<1.53)return 'bench';if(dist(Y)<1.52)return 'yui';if(stationInside&&dist(noticeboard)<.78)return 'noticeboard';return '';}
function goal(){return ['駅舎の前にいるユイに近づく','空席のベンチを調べる','ユイに空席のことを話す','試遊クリア。駅を自由に歩けます。'][step];}
function hud(){
 const playing=state==='play', n=near(),who=n==='bench'?'空席のベンチ':n==='yui'?'ユイ':n==='noticeboard'?'待合室の掲示板':'';
 for(const k of ['menu','act','pad','quest','near'])el(k).hidden=!playing;
 if(el('quest').textContent!==goal())el('quest').textContent=goal();
 const hint=who?'近く：'+who:'目的の近くで操作できます';
 if(el('near').textContent!==hint)el('near').textContent=hint;
 el('act').disabled=!n;
 el('act').textContent=n==='bench'||n==='noticeboard'?'しらべる':'はなす';
}
function tick(now){
 const dt=Math.min(.037,(now-last)/1000||0);last=now;
 if(state==='play'){
 const x=axis[0]+Number(pressed.has('ArrowRight')||pressed.has('d'))-Number(pressed.has('ArrowLeft')||pressed.has('a'));
 const z=axis[1]+Number(pressed.has('ArrowDown')||pressed.has('s'))-Number(pressed.has('ArrowUp')||pressed.has('w'));
 if(Math.hypot(x,z)>.11){const oldX=P.x,oldZ=P.z;const speed=2.85*dt/Math.max(1,Math.hypot(x,z)),nx=P.x+x*speed,nz=P.z+z*speed;
 if(free(nx,P.z))P.x=nx;else block++;if(free(P.x,nz))P.z=nz;else block++;
 if(Math.abs(z)>.2)P.face=Math.sign(z);moving=P.x!==oldX||P.z!==oldZ?(moving||1)+dt*13:0;}else moving=0;
 hud();
 }
 // Keep the previous state in the doorway band instead of oscillating there.
 const aisle=Math.abs(P.x-4.95)<1.4&&P.z>-5.55;
 if(!aisle||P.z>-3.75)stationInside=false;
 else if(P.z<-4.13)stationInside=true;
 const target=Number(stationInside);
 stationBlend=reduced?target:stationBlend+(target-stationBlend)*Math.min(1,dt*7);
 render(now);requestAnimationFrame(tick);
}
let primaryAction=null,secondaryAction=null,returnFocus=null;
const yuiPortrait=el('yui');
const yuiExpressions=['normal','happy','worried'];
function showYuiPortrait(mood){
 if(!yuiExpressions.includes(mood))mood='normal';
 const asset=yuiPortrait.dataset[mood]||yuiPortrait.dataset.normal;
 yuiPortrait.setAttribute('src',asset);
 el('portrait').dataset.mood=mood;
 el('portrait').dataset.layout='headshot';
 yuiPortrait.alt='';
}
function panel({label,title,copy,portrait=false,primary='閉じる',secondary='',confirm=close,back=close}){
 returnFocus=state==='play'?document.activeElement:returnFocus;state='modal';clear();hud();el('modal').hidden=false;
 el('modal-label').textContent=label;el('modal-title').textContent=title;el('modal-copy').textContent=copy;
 if(portrait)showYuiPortrait(portrait);el('portrait').hidden=!portrait;el('modal-primary').textContent=primary;el('modal-secondary').textContent=secondary;el('modal-secondary').hidden=!secondary;
 primaryAction=confirm;secondaryAction=back;el('modal-primary').focus();
}
function close(){el('modal').hidden=true;state='play';clear();hud();const target=returnFocus&&returnFocus!==document.body&&returnFocus!==document.documentElement&&document.contains(returnFocus)&&!returnFocus.hidden&&!returnFocus.disabled?returnFocus:el('pad');target.focus({preventScroll:true});}
function talk(copy,mood='normal'){panel({label:'駅舎の前',title:'ユイ',copy,portrait:mood});}
function interact(){
 if(state!=='play')return;
 const at=near();
 if(at==='noticeboard'){
  panel({label:'待合室',title:'待合室の掲示板',copy:'紙が二枚、画びょうで留めてある。古いほうは端が丸まっている。'});
 }else if(at==='yui'){
 if(step===0){step=1;talk('来てくれたんだ。ねえ、窓の向こうにひとつだけ乾いた席がある。あれ、誰の席だと思う？','worried');}
 else if(step===2){step=3;talk('誰の名前も書いてないね。じゃあ、次にここへ来た人のために、空けておこう。','happy');}
 else if(ticketFound)talk('窓の模様、覚えてる。雨がやむまで、お客さんに貸していた席の印だよ。','happy');
 else talk('黄色い窓のそばで待ってるね。空いたベンチは、あっち。');
 }else if(at==='bench'&&step===1){
 step=2;panel({label:'旧ホームのベンチ',title:'濡れていない席',copy:'座布団の下の券は、まだ誰の名前も書かれていない。ユイに話してみよう。'});
 }
}
function menu(){panel({label:'試遊メニュー',title:'持ちもの・装備',copy:(step>=2?'持ちもの：名前のない切符。':(ticketFound?'持ちもの：':'持ちもの：なし。'))+(ticketFound?(step>=2?' 雨粒の切符。':'雨粒の切符。'):'')+' 装備：旅のコート。 本編のセーブとは別です。',primary:'駅へ戻る',secondary:'試遊を終了',back:()=>panel({label:'確認',title:'タイトルへ戻りますか？',copy:'この試遊の進行だけリセットします。本編のセーブには触れません。',primary:'タイトルへ戻る',secondary:'続ける',confirm:title,back:close})});}
function title(){state='title';stationInside=false;stationBlend=0;clear();step=0;P.x=0;P.z=5;P.face=0;el('modal').hidden=true;el('start').hidden=false;hud();el('begin').focus();}
el('begin').onclick=()=>{state='play';el('start').hidden=true;hud();el('pad').focus({preventScroll:true});};
el('act').onclick=interact;el('menu').onclick=menu;
el('modal-primary').onclick=()=>primaryAction?.();el('modal-secondary').onclick=()=>secondaryAction?.();
el('modal').addEventListener('keydown',e=>{if(e.key==='Tab'){e.preventDefault();const a=el('modal-primary'),b=el('modal-secondary');(!b.hidden&&document.activeElement===a?b:a).focus();}});
if(ctx)requestAnimationFrame(tick);

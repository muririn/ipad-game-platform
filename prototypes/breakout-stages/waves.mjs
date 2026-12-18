export const W=640,H=410, PY=370;
const LAYOUT_CENTER=W/2-30;
const BASE=104, TICKS=60;
export const LIMIT=8;
const PICKUPS=['wide','multi','catch'];
export const clamp=(n,a,b)=>Math.max(a,Math.min(b,n));
export function layout(stage) {
  const cols=9,rows=stage===1?2:Math.min(7,3+stage);
  const blocks=[];
  for(let r=0;r<rows;r++) for(let c=0;c<cols;c++) {
    if(stage===1&&(r===0||c<2||c>6)) continue;
    if(stage>=3&&stage<=5&&(r+c)%7===0) continue;
    if(stage===6&&((r===0&&c>=3&&c<=5)||(r+c)%6===0)) continue;
    if(stage===7&&((c===0||c===8)&&r%2===0||(r+2*c)%7===0)) continue;
    if(stage===8&&((r===0&&c>=2&&c<=6)||(r+c)%6===0)) continue;
    const hp=stage>1&&((r+2*c+stage)%4===0)?(stage>=4?3:2):1;
    blocks.push({x:15+c*68,y:44+r*24,hp,maxHp:hp});
  }
  return blocks;
}
export const pace=stage=>3.5+0.75*(Math.min(stage,5)-1)+0.25*Math.max(0,stage-5);
export function create() { return load({stage:1,lives:3,score:0},1); }
function load(s,stage) {return {...s,stage,stageStartLives:s.lives,phase:'ready',width:BASE,paddle:W/2,blocks:layout(stage),balls:[],drops:[],hits:0,tick:0,lastHit:0,closers:0,wideUntil:0,shield:0,splitPending:false,notice:''};}
export function aim(s,x) {if(Number.isFinite(x))s.paddle=clamp(x,s.width/2,W-s.width/2);}
const spawn=s=>({x:s.paddle,y:PY-12,vx:2,vy:-pace(s.stage)});
export function serve(s) {
  if(s.phase!=='ready')return;
  s.balls=[spawn(s)];
  if(s.splitPending){s.balls.push({...s.balls[0],vx:-2});s.splitPending=false;}
  s.phase='playing';
}
export function upgrade(s,kind){
  if(!PICKUPS.includes(kind))return false;
  if(kind==='wide'){s.wideUntil=s.tick+14*TICKS;s.width=154;aim(s,s.paddle);s.notice='ワイドパドル 14秒';}
  if(kind==='multi'){
    for(const b of s.balls.slice(0,3-s.balls.length))s.balls.push({...b,vx:b.vx>0?-Math.max(1.2,b.vx):Math.max(1.2,-b.vx)});
    if(!s.balls.length)s.splitPending=true;
    s.notice='マルチボール';
  }
  if(kind==='catch'){s.shield=1;s.notice='セーフティキャッチ 1回';}
  return true;
}
export function next(s,kind) {
  if(s.phase!=='clear'||s.stage>=LIMIT||!PICKUPS.includes(kind))return false;
  Object.assign(s,load(s,s.stage+1));
  upgrade(s,kind);
  return true;
}
export function step(s,feedback){
 if(s.phase!=='playing')return;
 s.tick++;
 if(s.wideUntil&&s.tick>=s.wideUntil){s.width=BASE;s.wideUntil=0;}
 const alive=[];
 for(const b of s.balls){
  const x0=b.x,y0=b.y;
  b.x+=b.vx;b.y+=b.vy;
  if(b.x<=5||b.x>=W-5){b.x=clamp(b.x,5,W-5);b.vx*=-1;}
  if(b.y<=5){b.y=5;b.vy=Math.abs(b.vy);}
  if(b.vy>0&&y0<=PY-5&&b.y>=PY-5&&Math.abs(b.x-s.paddle)<=s.width/2+5){
    b.y=PY-5;b.vy=-pace(s.stage);b.vx=clamp((b.x-s.paddle)/(s.width/2)*4,-4,4);
    if(Math.abs(b.vx)<0.7)b.vx=b.vx<0?-0.7:0.7;
    feedback?.('return',b.x,PY,-b.vy);
  }
  const struck=s.blocks.find(k=>k.hp>0&&b.x>=k.x-4&&b.x<=k.x+64&&b.y>=k.y-4&&b.y<=k.y+22);
  if(struck){
    struck.hp--;feedback?.(struck.hp?'chip':'break',struck.x+30,struck.y+9);s.score+=struck.hp?20:100;s.hits++;s.lastHit=s.tick;s.closers=0;
    if(x0<struck.x-4||x0>struck.x+64){b.x=x0;b.vx*=-1;}else{b.y=y0;b.vy*=-1;}
    if(s.stage===1&&s.hits===3&&s.drops.length<2)s.drops.push({x:struck.x+30,y:struck.y,kind:'wide'});
    if(s.hits%6===0&&s.drops.length<2)s.drops.push({x:struck.x+30,y:struck.y,kind:PICKUPS[(s.hits/6+s.stage-2)%3]});
  }
  if(b.y<=H+8)alive.push(b);
 }
 s.balls=alive;
 // After a long drought, move only the final targets into a closer formation.
 // No free hits, score or health changes; the player still has to land a shot.
 const remaining=s.blocks.filter(k=>k.hp>0);
 const gap=5*TICKS;
 if(remaining.length>0&&remaining.length<=3&&s.tick-s.lastHit>=(s.closers+1)*gap&&
    alive.length>0&&alive.every(b=>b.y>=305)){
  const shifts=[0,-72,72];
  const middle=LAYOUT_CENTER+shifts[s.closers%shifts.length];
  for(let i=0;i<remaining.length;i++){
    remaining[i].x=middle+(i-(remaining.length-1)/2)*86;
    remaining[i].y=145;
  }
  s.closers++;s.notice='残りのブロックが手前に降りてきた！';
 }

 if(!s.blocks.some(k=>k.hp>0)){s.phase=s.stage===LIMIT?'victory':'clear';s.notice='ステージクリア！';s.drops=[];return;}
 if(!s.balls.length){
  if(s.shield){s.shield=0;s.notice='キャッチ成功！ もう一度発射';}else{s.lives--;s.notice='ボールを失った';}
  s.phase=s.lives>0?'ready':'over';s.drops=[];return;
 }
 s.drops=s.drops.filter(d=>{
  d.y+=2.1;if(d.y>=PY-8&&d.y<=PY+10&&Math.abs(d.x-s.paddle)<=s.width/2){upgrade(s,d.kind);feedback?.('item',d.x,d.y);return false;}return d.y<=H;
 });
}

export function stageNoDown(s) {
  return (s.phase==='clear'||s.phase==='victory') && s.lives===s.stageStartLives;
}

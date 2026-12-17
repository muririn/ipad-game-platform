import {newRun,advance,tap,chart,BEAT,LEAD} from './chart.mjs';
const $=s=>document.querySelector(s), cv=$('#sky'), g=cv.getContext('2d'), score=$('#score'), msg=$('#msg'), go=$('#go');
const colors=['#78eadc','#f1a0d5','#f9d784'], signs=['◆','●','▲'];
let ctx=null, origin=0, run=null, frame=0, epoch=0;
const elapsed=()=>ctx.currentTime-origin;
function status(){score.textContent=run.score+'点 / '+run.combo+'連';}
function tone(audio,t,freq,duration,gain,wave){const osc=audio.createOscillator(),env=audio.createGain();osc.type=wave;osc.frequency.value=freq;env.gain.setValueAtTime(0.0001,t);env.gain.exponentialRampToValueAtTime(gain,t+0.008);env.gain.exponentialRampToValueAtTime(0.0001,t+duration);osc.connect(env).connect(audio.destination);osc.start(t);osc.stop(t+duration+0.01);}
function draw(t=0){const w=cv.clientWidth,h=cv.clientHeight,px=Math.min(devicePixelRatio||1,2);if(cv.width!==Math.round(w*px)||cv.height!==Math.round(h*px)){cv.width=Math.round(w*px);cv.height=Math.round(h*px);}g.setTransform(px,0,0,px,0,0);g.clearRect(0,0,w,h);const pad=h-23;
 for(let k=0;k<3;k++){const x=(k+.5)*w/3;g.fillStyle=colors[k]+'0c';g.fillRect(k*w/3+1,0,w/3-2,h);g.fillStyle=colors[k];g.fillRect(k*w/3+6,pad,w/3-12,3);g.textAlign='center';g.font='22px sans-serif';for(const n of run?.notes??[]){if(n.done||n.lane!==k)continue;const y=pad-(n.time-t)*(pad/1.4);if(y>-15&&y<=h+12)g.fillText(signs[k],x,y+7);}}}
function stop(label){epoch++;cancelAnimationFrame(frame);run=null;const a=ctx;ctx=null;if(a&&a.state!=='closed')void a.close().catch(()=>{});go.disabled=false;go.textContent='もう一度';msg.textContent=label;draw();}
function tick(){if(!run)return;const t=elapsed();if(advance(run,t)){msg.textContent='MISS';status();}draw(t);if(t>chart.at(-1).time+0.42){stop('結果 '+run.hits+'/'+chart.length+' • 最高 '+run.best+'連');return;}frame=requestAnimationFrame(tick);}
go.addEventListener('click',async()=>{stop('準備中…');go.disabled=true;const attempt=epoch;try{const C=window.AudioContext||window.webkitAudioContext;if(!C)throw Error();ctx=new C();const audio=ctx;await audio.resume();if(attempt!==epoch||document.hidden)return;origin=audio.currentTime+0.08;run=newRun();status();
 for(let i=0;i<36;i++){const t=origin+i*BEAT;tone(audio,t,i%4===0?130:260,0.055,i%4===0?.075:.035,'triangle');}
 for(const n of chart)tone(audio,origin+n.time,[329.63,392,493.88][n.lane],.17,.075,'sine');
 msg.textContent='4拍のあとスタート';go.textContent='演奏中';tick();}catch{if(attempt===epoch)stop('音を開始できません。もう一度お試しください');}});
function hit(k){if(!run||elapsed()<LEAD-0.16)return;msg.textContent=tap(run,k,elapsed());status();}
for(const b of document.querySelectorAll('[data-k]')){b.addEventListener('pointerdown',e=>{e.preventDefault();hit(Number(b.dataset.k));});b.addEventListener('click',e=>{if(e.detail===0)hit(Number(b.dataset.k));});}
window.addEventListener('keydown',e=>{if(e.repeat)return;const k=['a','s','d'].indexOf(e.key.toLowerCase());if(k!==-1)hit(k);});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&ctx)stop('画面が閉じられたため停止');});window.addEventListener('pagehide',()=>{if(ctx)stop('演奏を停止しました');});window.addEventListener('resize',()=>draw(run?elapsed():0));draw();

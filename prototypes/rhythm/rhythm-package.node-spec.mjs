import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
import {Buffer} from 'node:buffer';
import {URL} from 'node:url';
import {bundle,standalone} from './package-rhythm.mjs';
import {BEAT,chart} from './chart.mjs';

test('single file preserves art, Web Audio scheduling, feedback, tempo and mute without imports',async()=>{
 const html=await standalone();
 const image=html.match(/url\(data:image\/webp;base64,([^)]*)\)/);
 assert.deepEqual(Buffer.from(image[1],'base64'),await readFile(new URL('./art.webp',import.meta.url)));
 assert.ok(!html.includes('src="./play.mjs"')&&!html.includes('url(./art.webp)'));
 const scheduled=[], elements=new Map(), attrs={};
 const paint={setTransform(){},clearRect(){},fillRect(){},fillText(){}};
 const instances=[];
 class AudioContext{
  constructor(){instances.push(this);this.currentTime=0;this.state='running';}
  createGain(){const gain={value:1,setValueAtTime(v){this.value=v;},exponentialRampToValueAtTime(){}};return {gain,connect:()=>{}};}
  createOscillator(){return {frequency:{value:0},connect:d=>d,start(t){scheduled.push([t,this.frequency.value,this.type]);},stop(){}};}
  async resume(){}
  async close(){this.state='closed';}
 }
 const ctx={document:{querySelector(s){if(!elements.has(s))elements.set(s,{on:{},dataset:{},clientWidth:390,clientHeight:260,getContext:()=>paint,setAttribute:(k,v)=>{attrs[k]=v;},addEventListener(k,f){this.on[k]=f;}});return elements.get(s);},
  querySelectorAll:()=>[],addEventListener(){},hidden:false},
 window:{AudioContext,on:{},addEventListener(k,f){this.on[k]=f;}},devicePixelRatio:1,cancelAnimationFrame(){},requestAnimationFrame(){return 1;}};
 vm.runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)[1],ctx);
 await elements.get('#go').on.click();
 const [audio]=instances;
 assert.equal(BEAT,0.5);
 assert.equal(scheduled.length,36+chart.length);
 for(let i=0;i<36;i++)assert.equal(scheduled[i][0],.08+i*.5);
 for(let i=0;i<chart.length;i++)assert.deepEqual(scheduled[36+i],[.08+chart[i].time,[329.63,392,493.88][chart[i].lane],'sine']);
 audio.currentTime=chart[0].time+.08;
 ctx.window.on.keydown({key:['a','s','d'][chart[0].lane]});
 assert.deepEqual(scheduled.at(-1),[audio.currentTime+.005,784,'sine']);
 elements.get('#mute').on.click();
 assert.equal(attrs['aria-pressed'],'true');
 audio.currentTime=chart[1].time+.08;
 const previous=scheduled.length;
 ctx.window.on.keydown({key:['a','s','d'][chart[1].lane]});
 assert.equal(scheduled.length,previous);
 ctx.window.on.pagehide();
 assert.equal(audio.state,'closed');
});

test('ZIP extracts the exact standalone HTML and nothing else',async()=>{
 const output=await mkdtemp(join(tmpdir(),'hoshiku-'));
 try{
  await bundle(output);
  const path=join(output,'hoshiku.zip');
  assert.equal(execFileSync('unzip',['-Z','-1',path],{encoding:'utf8'}),'hoshiku.html\n');
  assert.deepEqual(execFileSync('unzip',['-p',path,'hoshiku.html']),await readFile(join(output,'hoshiku.html')));
 }finally{await rm(output,{recursive:true,force:true});}
});

test('five-hit visual is decorative and has a static reduced-motion mode',async()=>{
 const html=await standalone();
 assert.match(html, /<span class="combo-star" aria-hidden="true">✧<\/span>/);
 assert.match(html, /\.mascot\[data-kind="combo"\] \.combo-star\{animation:combo-star-trail/);
 assert.match(html, /@media\(prefers-reduced-motion:reduce\)\{[^{}]+\{animation:none;opacity:1;transform:none\}/);
 assert.match(html, /\.combo-star\{[^{}]*pointer-events:none/);
});

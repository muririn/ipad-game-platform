import {URL} from 'node:url';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {test} from 'node:test';
const html=readFileSync(new URL('./index.html',import.meta.url),'utf8');
const code=html.match(/<script>([\s\S]*?)<\/script>/)[1];
const {start,visit,options}=runInNewContext(code+'\n({start,visit,options})');
const act=(s,id,rest={})=>visit(s,{id,...rest});
const go=(s,place)=>act(s,'go',{place});
const bell=(s,symbol)=>act(s,'ring',{symbol});
test('exploration has three destinations and unique pages',()=>{
 let s=start();assert.equal(options(s).length,3);s=go(s,'pond');s=act(s,'collect');s=act(s,'collect');assert.equal(s.pages.length,1);
});
test('wrong bell resets; missing pages gate progression; right sequence opens Oz',()=>{
 let s=go(start(),'tower');s=bell(s,'tea');s=bell(s,'shoe');assert.equal(s.keys.length,0);
 for(const symbol of ['tea','watch','shoe'])s=bell(s,symbol);
 assert.equal(act(s,'door').scene,'tower');
 for(const place of ['pond','table','tower'])s=act(go(s,place),'collect');
 s=act(s,'door');assert.equal(s.scene,'oz');assert.equal(options(s).length,0);assert.match(html,/銀河鉄道の夜/);
});
test('single page has no dependencies or storage',()=>{
 assert.doesNotMatch(html,/(?:src|href)="|fetch\(|localStorage/);
 assert.match(html,/min-height:48px/);
});

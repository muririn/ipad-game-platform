import {expect,test} from 'vitest';
import {board} from './model.mjs';
const ticks=(b,n)=>{for(let i=0;i<n;i++)b.tick();};
test('drag applies fixed-step acceleration and only the owning pointer controls tilt',()=>{
 const b=board();expect(b.start(1,0)).toBe(true);expect(b.start(2,0)).toBe(false);
 b.move(2,90);ticks(b,60);expect(b.read().x).toBe(-.62);
 b.move(1,60);ticks(b,60);expect(b.read().x).toBeGreaterThan(-.62);expect(b.read().v).toBeGreaterThan(0);
 b.end(2);expect(b.read().a).toBe(.24);b.end(1);expect(b.read().a).toBe(0);
 const x=b.read().x;ticks(b,10);expect(b.read().x).toBeGreaterThan(x);
});
test('wrong direction falls; right direction reaches the socket exactly once',()=>{
 const b=board();b.start(1,0);b.move(1,60);ticks(b,480);expect(b.read().state).toBe('won');
 const won=b.read();expect(b.start(2,0)).toBe(false);ticks(b,100);expect(b.read()).toEqual(won);
 const other=board();other.start(1,0);other.move(1,-60);ticks(other,480);expect(other.read().state).toBe('fall');
 expect(board().read().state).toBe('play');
});

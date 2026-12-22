import {expect,test} from 'vitest';
import {arrival,rue,grade} from './model.mjs';
test('the station card must reach the ferryman on foot; the central fence blocks the short route',()=>{
 const g=arrival();expect(g.give()).toBe(false);expect(g.move(1,1)).toBe(false);
 for(let i=0;i<3;i++)expect(g.move(0,1)).toBe(true);
 expect(g.move(0,1)).toBe(false);expect(g.give()).toBe(false);
 expect(g.move(-1,0)).toBe(true);
 for(let i=0;i<9;i++)expect(g.move(0,1)).toBe(true);
 expect(Math.hypot(g.state().x-rue.x,g.state().z-rue.z)<.82).toBe(true);
 expect(g.give()).toBe(true);expect(g.give()).toBe(false);
 expect(g.state().delivered).toBe(true);expect(grade(.65)>grade(rue.z)).toBe(true);
});

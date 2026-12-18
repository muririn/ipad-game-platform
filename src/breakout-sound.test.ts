import {describe,expect,it,vi} from 'vitest';
import {createBreakoutSound} from './breakout-sound';

function fixture() {
  let present=true,running=false;
  let complete=()=>undefined as void;
  const wait=new Promise<void>(resolve=>{complete=resolve;});
  const volume={gain:{setValueAtTime:vi.fn(),exponentialRampToValueAtTime:vi.fn()},connect:vi.fn(),disconnect:vi.fn()};
  const tone={frequency:{value:0},connect:vi.fn(()=>volume),addEventListener:vi.fn(),start:vi.fn(),stop:vi.fn(),disconnect:vi.fn()};
  const context={
    resume:vi.fn(async()=>{await wait;running=true;}),
    close:vi.fn(async()=>{running=false;}),
    createOscillator:vi.fn(()=>tone),
    createGain:vi.fn(()=>volume),
    get state(){return running?'running':'suspended';},
    currentTime:0,destination:{},
  };
  const factory=vi.fn(()=>context as unknown as AudioContext);
  const audio=createBreakoutSound(factory,()=>present);
  return {audio,context,factory,tone,volume,complete,hidden:()=>{present=false;},shown:()=>{present=true;}};
}

describe('optional breakout sound',()=>{
  it('never creates AudioContext without explicit activation',()=>{
    const f=fixture();
    f.audio.pulse('brick');f.audio.silence();
    expect(f.factory).not.toHaveBeenCalled();
  });
  it('only emits bounded tone after confirmed resume',async()=>{
    const f=fixture(),waiting=f.audio.toggle();
    f.audio.pulse('brick');expect(f.tone.start).not.toHaveBeenCalled();
    f.complete();await expect(waiting).resolves.toBe(true);
    f.audio.pulse('win');
    expect(f.tone.frequency.value).toBe(660);
    expect(f.tone.start).toHaveBeenCalledOnce();expect(f.tone.stop).toHaveBeenCalledWith(.085);
    expect(f.volume.gain.setValueAtTime).toHaveBeenCalledWith(.038,0);
  });
  it('blocks a hidden activation before creating context',async()=>{
    const f=fixture();f.hidden();await expect(f.audio.toggle()).resolves.toBe(false);
    expect(f.factory).not.toHaveBeenCalled();
  });
  it('ignores a resume that finishes after background cancellation',async()=>{
    const f=fixture(),waiting=f.audio.toggle();f.hidden();f.audio.silence();f.complete();
    await expect(waiting).resolves.toBe(false);f.shown();f.audio.pulse('brick');
    expect(f.tone.start).not.toHaveBeenCalled();expect(f.context.close).toHaveBeenCalledOnce();
  });
  it('silences on explicit toggle off even if originally activated',async()=>{
    const f=fixture(),waiting=f.audio.toggle();f.complete();await waiting;
    f.hidden();f.audio.pulse('brick');f.shown();
    await expect(f.audio.toggle()).resolves.toBe(false);f.audio.pulse('miss');
    expect(f.tone.start).not.toHaveBeenCalled();
  });
  it('handles a missing browser audio implementation without gameplay exception',async()=>{
    const f=createBreakoutSound(()=>{throw new Error('not supported');},()=>true);
    await expect(f.toggle()).resolves.toBe(false);
    expect(()=>f.pulse('brick')).not.toThrow();
  });
});

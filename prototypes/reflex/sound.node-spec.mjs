import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makeGameSound} from './sound.mjs';

test('distinct sounds, explicit mute, and no unsupported-audio failure',()=>{
  const sounds=makeGameSound();
  sounds.unlock();sounds.play('hit');sounds.mute(true);
  let frequencies=[], stops=0;
  const link={connect(){},disconnect(){}};
  class MockAudio{
    currentTime=10;state='running';destination={};
    createGain(){return {...link,gain:{setValueAtTime(){},exponentialRampToValueAtTime(){}}}}
    createOscillator(){return {...link,frequency:{value:0},start(){frequencies.push(this.frequency.value)},stop(){stops++}}}
  }
  const audio=makeGameSound(MockAudio);
  audio.play('hit');assert.equal(frequencies.length,0);
  audio.unlock();audio.play('hit');audio.play('miss');audio.play('combo');
  assert.deepEqual(frequencies,[640,920,250,180,523.25,659.25,783.99,1046.5]);
  audio.mute(true);assert.equal(stops,16);
  audio.unlock();audio.play('miss');assert.equal(frequencies.length,8);
  audio.mute(false);audio.play('miss');assert.equal(frequencies.length,10);
});

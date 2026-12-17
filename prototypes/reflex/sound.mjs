const notes = {
  hit: [[640,0,.08],[920,.065,.10]],
  miss: [[250,0,.09],[180,.075,.12]],
  combo: [[523.25,0,.10],[659.25,.085,.11],[783.99,.17,.12],[1046.50,.255,.17]],
};

export function makeGameSound(Context) {
  let context, muted=false;
  const active=new Set();
  function mute(value) {
    muted=value;
    if(value) for(const voice of active) { try { voice.stop(); } catch { /* already ended */ } }
  }
  function unlock() {
    if(muted || !Context) return;
    try {
      context??=new Context();
      if(context.state!=='running') context.resume().catch(()=>{});
    } catch { /* No audio support; the game still works. */ }
  }
  function play(cue) {
    if(muted||context?.state!=='running'||!notes[cue])return;
    const at=context.currentTime;
    for(const [hz,offset,length] of notes[cue]){
      const oscillator=context.createOscillator(), volume=context.createGain(), start=at+offset;
      oscillator.type=cue==='miss'?'triangle':'sine';
      oscillator.frequency.value=hz;
      volume.gain.setValueAtTime(.001,start);
      volume.gain.exponentialRampToValueAtTime(.10,start+.012);
      volume.gain.exponentialRampToValueAtTime(.001,start+length);
      oscillator.connect(volume);
      volume.connect(context.destination);
      active.add(oscillator);
      oscillator.onended=()=>{active.delete(oscillator);oscillator.disconnect();volume.disconnect()};
      oscillator.start(start);oscillator.stop(start+length+.015);
    }
  }
  return {mute,unlock,play};
}

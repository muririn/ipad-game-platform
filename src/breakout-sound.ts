/** An optional local sound path; it never changes simulation, saves or score reporting. */
export function createBreakoutSound(make: () => AudioContext, visible: () => boolean) {
  let active: AudioContext | null = null;
  let generation = 0;
  let ready = false;

  function silence() {
    generation++;
    ready = false;
    const context = active;
    active = null;
    try { void context?.close().catch(() => undefined); } catch { /* optional audio */ }
  }

  async function toggle() {
    if (active) { silence(); return false; }
    if (!visible()) return false;
    const attempt = ++generation;
    let context: AudioContext;
    try {
      // Created only on the explicit sound button activation, never by visibility or game start.
      context = make();
      active = context;
      await context.resume();
    } catch {
      if (attempt === generation) silence();
      return false;
    }
    if (attempt !== generation || active !== context) return false;
    if (!visible() || context.state !== 'running') { silence(); return false; }
    ready = true;
    return true;
  }

  function pulse(kind: 'brick' | 'miss' | 'win') {
    const context = active;
    if (!ready || !context || !visible() || context.state !== 'running') return;
    try {
      const source = context.createOscillator();
      const volume = context.createGain();
      const now = context.currentTime;
      source.frequency.value = kind === 'win' ? 660 : kind === 'miss' ? 164 : 480;
      volume.gain.setValueAtTime(.038, now);
      volume.gain.exponentialRampToValueAtTime(.001, now + .085);
      source.connect(volume).connect(context.destination);
      source.addEventListener('ended', () => { source.disconnect(); volume.disconnect(); }, {once:true});
      source.start(now);
      source.stop(now + .085);
    } catch { /* The game remains playable even when optional audio fails. */ }
  }

  return {toggle,pulse,silence,isOn:()=>ready};
}

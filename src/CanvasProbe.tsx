import { useEffect, useRef, useState, type PointerEvent } from 'react';

export function CanvasProbe() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const audio = useRef<AudioContext | null>(null);
  const x = useRef(0.5);
  const [paused, setPaused] = useState(true);
  const [status, setStatus] = useState('音声はボタンを押したときだけ再生します。');

  function draw(value: number) {
    const surface = canvas.current;
    const context = surface?.getContext('2d');
    if (!context || !surface) return;
    context.fillStyle = '#293a55';
    context.fillRect(0, 0, surface.width, surface.height);
    context.fillStyle = '#5dccca';
    const edge = 42;
    context.fillRect(edge + value * (surface.width - 2 * edge) - 34, surface.height - 48, 68, 16);
  }

  useEffect(() => { draw(x.current); }, []);
  useEffect(() => {
    const pause = () => {
      setPaused(true);
      void audio.current?.suspend().catch(() => undefined);
    };
    const onVisibility = () => {
      if (document.visibilityState !== 'visible') pause();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', pause);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', pause);
      const instance = audio.current;
      audio.current = null;
      void instance?.close().catch(() => undefined);
    };
  }, []);

  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (paused || !event.isPrimary) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    if (!bounds.width) return;
    x.current = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width));
    draw(x.current);
  }

  async function playTone() {
    if (document.hidden) return;
    let instance: AudioContext;
    try {
      instance = audio.current ??= new AudioContext();
      await instance.resume();
      if (document.hidden || instance.state !== 'running') return;
      const pulse = instance.createOscillator();
      const gain = instance.createGain();
      const now = instance.currentTime;
      pulse.frequency.value = 440;
      gain.gain.setValueAtTime(0.06, now);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);
      pulse.connect(gain).connect(instance.destination);
      pulse.start(now);
      pulse.stop(now + 0.12);
      pulse.addEventListener('ended', () => { pulse.disconnect(); gain.disconnect(); }, { once: true });
      setStatus('短い確認音を再生しました。');
    } catch {
      setStatus('この環境では確認音を再生できません。');
    }
  }

  return <section aria-label="iPad操作確認">
    <button type="button" onClick={() => setPaused((previous) => !previous)}>{paused ? '操作を開始・再開' : '操作を一時停止'}</button>{' '}
    <button type="button" onClick={() => void playTone()}>確認音を鳴らす</button>
    <p role="status">{paused ? '一時停止中' : '操作中'}。{status}</p>
    <canvas width={640} height={320} aria-label="操作中に指でバーを動かすキャンバス" onPointerDown={(event) => {
      if (!paused && event.isPrimary) {
        event.currentTarget.setPointerCapture(event.pointerId);
        move(event);
      }
    }} onPointerMove={(event) => {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) move(event);
    }} />
  </section>;
}

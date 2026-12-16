import { useEffect, useRef, useState, type PointerEvent, type KeyboardEvent } from 'react';
import { BOARD, MAX_INPUTS, encodeTarget, initialState, step, verifyReplay, type BreakoutReplay, type BreakoutState } from './breakout-rules';
import { boardTarget, emptyClock, frameBudget } from './breakout-clock';

type ReplayInput = BreakoutReplay['inputs'][number];
type View = {score: number; lives: number; status: BreakoutState['status']; paused: boolean};

function draw(canvas: HTMLCanvasElement | null, game: BreakoutState) {
  const ctx = canvas?.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#111e32';
  ctx.fillRect(0, 0, BOARD.width, BOARD.height);
  for (const brick of game.bricks) if (brick.alive) {
    ctx.fillStyle = brick.y % 4 === 0 ? '#609ee4' : '#70c9ae';
    ctx.fillRect(brick.x, brick.y, brick.w, brick.h);
  }
  ctx.fillStyle = '#f5b461';
  ctx.fillRect(game.paddle - BOARD.paddleW / 2, BOARD.paddleY, BOARD.paddleW, 8);
  ctx.beginPath(); ctx.arc(game.x / 100, game.y / 100, BOARD.radius, 0, Math.PI * 2); ctx.fill();
}

export function Breakout() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const sim = useRef({ state: initialState(0), seed: 0, clock: emptyClock(), target: 0, used: 0, replay: [] as ReplayInput[], paused: true });
  const [view, setView] = useState<View>({score: 0, lives: 3, status: 'playing', paused: true});
  const [receipt, setReceipt] = useState<number | null>(null);
  const [hasStarted, setStarted] = useState(false);

  function sync() {
    const current = sim.current;
    setView({score: current.state.score, lives: current.state.lives, status: current.state.status, paused: current.paused});
  }

  function newGame() {
    if (document.hidden) return;
    const seed = crypto.getRandomValues(new Uint32Array(1))[0] ?? 0;
    sim.current = {state: initialState(seed), seed, clock: emptyClock(), target: 0, used: 0, replay: [], paused: false};
    setStarted(true); setReceipt(null); sync();
    canvas.current?.focus();
  }

  function togglePause() {
    if (document.hidden || sim.current.state.status !== 'playing') return;
    sim.current.paused = !sim.current.paused;
    sim.current.clock = emptyClock();
    sync();
  }

  useEffect(() => {
    const pause = () => {
      sim.current.paused = true;
      sim.current.clock = emptyClock();
      sync();
    };
    const onVisibility = () => { if (document.hidden) pause(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', pause);
    draw(canvas.current, sim.current.state);
    let request: number;
    function tick(time: number) {
      const current = sim.current;
      if (!current.paused && !document.hidden && current.state.status === 'playing') {
        const frames = frameBudget(current.clock, time);
        const score = current.state.score, lives = current.state.lives;
        for (let i = 0; i < frames && current.state.status === 'playing'; i++) {
          if (current.state.frame % 2 === 0 && current.target !== current.used && current.replay.length < MAX_INPUTS) {
            current.used = current.target;
            current.replay.push({frame: current.state.frame, buttons: current.used});
          }
          step(current.state, current.used);
        }
        if (current.state.status !== 'playing') {
          current.paused = true;
          setReceipt(verifyReplay(current.seed, {frames: current.state.frame, inputs: current.replay}));
        }
        if (frames > 0) draw(canvas.current, current.state);
        if (score !== current.state.score || lives !== current.state.lives || current.paused) sync();
      }
      request = requestAnimationFrame(tick);
    }
    request = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(request);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', pause);
    };
  }, []);

  function pointer(event: PointerEvent<HTMLCanvasElement>) {
    if (sim.current.paused || !event.isPrimary) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const x = boardTarget(event.clientX, rect.left, rect.width, BOARD.width);
    if (x !== null) sim.current.target = encodeTarget(x);
  }

  function keys(event: KeyboardEvent<HTMLCanvasElement>) {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key) || sim.current.paused) return;
    event.preventDefault();
    const x = sim.current.state.paddle + (event.key === 'ArrowLeft' ? -12 : 12);
    sim.current.target = encodeTarget(x);
  }

  return <section aria-label="ブロック崩し">
    <button type="button" onClick={newGame}>{hasStarted ? '最初から' : 'プレイ開始'}</button>{' '}
    <button type="button" onClick={togglePause} disabled={!hasStarted || view.status !== 'playing'}>{view.paused ? '再開' : '一時停止'}</button>
    <p>スコア {view.score} / 残機 {view.lives}</p>
    <p role="status">{view.status === 'won' ? 'クリア' : view.status === 'lost' ? 'ゲーム終了' : view.paused ? '一時停止中' : 'プレイ中'}</p>
    <canvas ref={canvas} className="game-board" width={BOARD.width} height={BOARD.height} tabIndex={0}
      aria-label="ブロック崩しの操作面。左右キーでも操作できます。" onKeyDown={keys}
      onPointerDown={(event) => {
        if (!sim.current.paused && event.isPrimary) {
          event.currentTarget.setPointerCapture(event.pointerId);
          pointer(event);
        }
      }} onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) pointer(event);
      }} />
    <p>指でパドルを左右に動かします。画面を離れたら自動で停止し、タップで再開します。</p>
    {receipt !== null && <p>ローカル再計算スコア: {receipt}</p>}
  </section>;
}

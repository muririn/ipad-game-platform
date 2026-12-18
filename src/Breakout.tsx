import { useEffect, useLayoutEffect, useEffectEvent, useRef, useState, type PointerEvent, type KeyboardEvent } from 'react';
import { BOARD, MAX_INPUTS, encodeTarget, initialState, step, verifyReplay, type BreakoutReplay, type BreakoutState } from './breakout-rules';
import { createBreakoutSound } from './breakout-sound';
import { AUTOSAVE_INTERVAL_MS, canAttemptSave, shouldAutosave } from './autosave';
import { attachBreakoutSuspension, boardTarget, createStartFence, emptyClock, frameBudget } from './breakout-clock';
import { createSaveAttempt, decodeCheckpoint, encodeCheckpoint, type GameApi, type LocalRun, type RankEntry, type SaveAttempt } from './local-client';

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

export function Breakout({api, onPracticeFrame, suspended = false}: {api?: GameApi; suspended?: boolean; onPracticeFrame?: (result: Pick<BreakoutState, 'score' | 'lives' | 'status'>) => void}) {
  const usesServer = Boolean(api);
  const [sound] = useState(() => createBreakoutSound(() => new AudioContext(), () => !document.hidden));
  const [soundOn, setSoundOn] = useState(false);
  function toggleSound() {
    if (!suspended) void sound.toggle().then(enabled => { if (enabled) sound.pulse('brick'); setSoundOn(sound.isOn()); });
  }
  const canvas = useRef<HTMLCanvasElement>(null);
  const sim = useRef({ state: initialState(0), seed: 0, clock: emptyClock(), target: 0, used: 0, replay: [] as ReplayInput[], paused: true });
  const [view, setView] = useState<View>({score: 0, lives: 3, status: 'playing', paused: true});
  const [receipt, setReceipt] = useState<number | null>(null);
  const [hasStarted, setStarted] = useState(false);
  const [network, setNetwork] = useState('');
  const [busy, setBusy] = useState(false);
  const [ranking, setRanking] = useState<RankEntry[]>([]);
  const [submitted, setSubmitted] = useState(false);
  const [restoredUnranked, setRestoredUnranked] = useState(false);
  const active = useRef<LocalRun | null>(null);
  const revision = useRef(0);
  const pending = useRef(false);
  const startFence = useRef(createStartFence());
  const unacknowledged = useRef<SaveAttempt | null>(null);
  const [saveRetry, setSaveRetry] = useState(false);
  const [saveConfirmation, setSaveConfirmation] = useState<number | 'restored' | null>(null);
  const saveConflict = useRef(false);
  const [saveBlocked, setSaveBlocked] = useState(false);
  const saveClock = useRef({frame: 0, dueAt: 0});

  function resetSaveProgress(frame = 0) {
    clearSaveRetry();
    saveConflict.current = false;
    setSaveBlocked(false);
    setSaveConfirmation(null);
    saveClock.current = {frame, dueAt: performance.now() + AUTOSAVE_INTERVAL_MS};
  }

  function clearSaveRetry() {
    unacknowledged.current = null;
    setSaveRetry(false);
  }

  async function withApi(work: () => Promise<void>) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    try { await work(); } catch (error) {
      const code = error instanceof Error ? error.message : '';
      setNetwork(code === 'CONFLICT' ? '別画面で保存が更新されました。保存を復元してからやり直してください。' :
        code === 'API_TIMEOUT' ? '通信の応答がありません。もう一度お試しください。' :
        code === 'SAVE_UNCONFIRMED' ? '保存結果を確認できません。「前回の保存を再試行」で確認するまで、最初からの開始と復元は停止します。' :
        code === 'RUN_EXPIRED' ? 'スコア受付期限を過ぎました。' :
        code === 'AUTH_REQUIRED' ? 'ログインし直してください。' : 'サーバーで操作を完了できませんでした。');
    } finally { pending.current = false; setBusy(false); }
  }

  function sync() {
    const current = sim.current;
    if (!api) onPracticeFrame?.(current.state);
    setView({score: current.state.score, lives: current.state.lives, status: current.state.status, paused: current.paused});
  }

  function begin(seed: number, run: LocalRun | null, startToken = startFence.current.capture()) {
    const paused = startFence.current.mustPause(startToken, document.hidden);
    resetSaveProgress();
    active.current = run;
    setRestoredUnranked(false);
    sim.current = {state: initialState(seed), seed, clock: emptyClock(), target: 0, used: 0, replay: [], paused};
    setStarted(true); setReceipt(null); setSubmitted(false); sync();
    draw(canvas.current, sim.current.state);
    if (!paused) canvas.current?.focus();
    return paused;
  }

  function newGame() {
    if (document.hidden || unacknowledged.current) return;
    if (!api) {
      begin(crypto.getRandomValues(new Uint32Array(1))[0] ?? 0, null);
      return;
    }
    const startToken = startFence.current.capture();
    void withApi(async () => {
      const [run, saved] = await Promise.all([api.startRun(), api.getSave()]);
      revision.current = saved?.revision ?? 0;
      const paused = begin(run.seed, run, startToken);
      setNetwork(paused ? 'プレイを準備しました。再開を押してください。' : 'サーバーでプレイを開始しました。');
    });
  }

  function togglePause() {
    if (document.hidden || unacknowledged.current || sim.current.state.status !== 'playing') return;
    sim.current.paused = !sim.current.paused;
    sim.current.clock = emptyClock();
    sync();
  }

  function saveGame(manual: boolean) {
    const run = active.current, current = sim.current;
    if (!api || !run || document.hidden || !canAttemptSave({
      playing: current.state.status === 'playing', manual,
      unacknowledged: unacknowledged.current !== null, blocked: saveConflict.current,
    })) return;
    const frame = current.state.frame;
    if (!manual && !shouldAutosave({frame, now: performance.now(), previous: saveClock.current,
      pending: pending.current, unacknowledged: unacknowledged.current !== null})) return;
    void withApi(async () => {
      if (manual) { current.paused = true; current.clock = emptyClock(); sync(); }
      const retry = unacknowledged.current;
      const attempt = retry ?? createSaveAttempt(
        revision.current, crypto.randomUUID(),
        encodeCheckpoint(run, {frames: frame, inputs: current.replay}),
      );
      const snapshotFrame = retry ? saveClock.current.frame : frame;
      saveClock.current = {frame: snapshotFrame, dueAt: performance.now() + AUTOSAVE_INTERVAL_MS};
      unacknowledged.current = attempt;
      try {
        const save = await api.putSave(attempt);
        if (save.revision !== revision.current + 1) throw new Error('INVALID_SAVE_RECEIPT');
        revision.current = save.revision;
        clearSaveRetry();
        setSaveConfirmation(Date.now());
        setNetwork(manual ? (retry && current.state.status !== 'playing'
          ? '前回の保存を確認しました。' : 'サーバーに保存しました。再開を押すと続けられます。') : '');
      } catch (error) {
        current.paused = true; current.clock = emptyClock(); sync();
        const code = error instanceof Error ? error.message : '';
        if (['CONFLICT', 'BAD_REQUEST', 'IDEMPOTENCY_MISMATCH'].includes(code)) {
          clearSaveRetry();
          saveConflict.current = true; setSaveBlocked(true);
          throw error;
        }
        setSaveRetry(true);
        throw new Error('SAVE_UNCONFIRMED', {cause: error});
      }
    });
  }

  const autosaveIfDue = useEffectEvent(() => { saveGame(false); });
  useEffect(() => {
    if (!usesServer) return;
    const id = window.setInterval(() => autosaveIfDue(), 1000);
    return () => window.clearInterval(id);
  }, [usesServer]);

  function resumeSave() {
    if (!api || unacknowledged.current) return;
    void withApi(async () => {
      const record = await api.getSave();
      if (!record) { setNetwork('保存データがありません。'); return; }
      const checkpoint = decodeCheckpoint(record.payload);
      if (!checkpoint) { setNetwork('この保存は読み込めない形式です。'); return; }
      const {state, run, inputs, ranked} = checkpoint;
      setRestoredUnranked(!ranked);
      const used = inputs.at(-1)?.buttons ?? 0;
      resetSaveProgress(state.frame);
      setSaveConfirmation('restored');
      active.current = run; revision.current = record.revision;
      sim.current = {state, seed: run.seed, clock: emptyClock(), target: used, used, replay: inputs, paused: true};
      draw(canvas.current, state);
      setStarted(true); setReceipt(null); setSubmitted(false); sync();
      setNetwork('保存を復元しました。再開を押してください。');
    });
  }

  function submitResult() {
    if (!api) return;
    const current = sim.current, run = active.current;
    if (!run || restoredUnranked || current.state.status === 'playing') return;
    // The server decides expiry and can return an already-committed receipt after expiry.
    void withApi(async () => {
      const accepted = await api.finishRun(run.runId, {frames: current.state.frame, inputs: current.replay});
      setReceipt(accepted.score); setSubmitted(true);
      if (accepted.score !== current.state.score) {
        setNetwork('画面の得点とサーバーの再計算結果が一致しません。記録にはサーバーの得点が使われます。');
        return;
      }
      try {
        setRanking(await api.getRanking());
        setNetwork('サーバーでスコアを再計算し、順位表を更新しました。');
      } catch (error) {
        setNetwork(error instanceof Error && error.message === 'AUTH_REQUIRED'
          ? 'スコアは記録されました。順位表を見るにはログインし直してください。'
          : 'スコアは記録されました。順位表だけ取得できませんでした。「順位表を取得」で再試行できます。');
      }
    });
  }

  function refreshRanking() {
    if (!api) return;
    void withApi(async () => { setRanking(await api.getRanking()); setNetwork('順位表を更新しました。'); });
  }

  useLayoutEffect(() => {
    if (!suspended) return;
    sound.silence(); setSoundOn(false);
    startFence.current.suspend();
    sim.current.paused = true;
    sim.current.clock = emptyClock();
    sync();
  },[suspended,sound]);

  useEffect(() => {
    const pause = () => {
      sound.silence(); setSoundOn(false);
      startFence.current.suspend();
      sim.current.paused = true;
      sim.current.clock = emptyClock();
      sync();
    };
    const detachSuspension = attachBreakoutSuspension(document, window, pause);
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
          if (!usesServer) setReceipt(verifyReplay(current.seed, {frames: current.state.frame, inputs: current.replay}));
        }
        if (frames > 0) draw(canvas.current, current.state);
        if (sim.current.state.status === 'won') sound.pulse('win');
        else if (lives > current.state.lives) sound.pulse('miss');
        else if (score < current.state.score) sound.pulse('brick');
        if (score !== current.state.score || lives !== current.state.lives || current.paused) sync();
      }
      request = requestAnimationFrame(tick);
    }
    request = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(request);
      detachSuspension();
      sound.silence();
    };
  }, [usesServer,sound]);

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
    <button type="button" onClick={newGame} disabled={busy || saveRetry}>{hasStarted ? '最初から' : 'プレイ開始'}</button>{' '}
    <button type="button" onClick={togglePause} disabled={busy || saveRetry || !hasStarted || view.status !== 'playing'}>{view.paused ? '再開' : '一時停止'}</button>
    <button type="button" onClick={toggleSound} aria-pressed={soundOn} disabled={suspended}>{soundOn ? '効果音をオフ' : '効果音をオン'}</button>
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
    {receipt !== null && <p>{usesServer ? 'サーバー再計算スコア' : 'ローカル再計算スコア'}: {receipt}</p>}
    {usesServer && <section aria-label="保存と順位表">
      <button type="button" onClick={() => saveGame(true)} disabled={busy || !hasStarted || !canAttemptSave({playing: view.status === 'playing', manual: true, unacknowledged: saveRetry, blocked: saveBlocked})}>{saveRetry ? '前回の保存を再試行' : '保存する'}</button>{' '}
      <button type="button" onClick={resumeSave} disabled={busy || saveRetry}>保存を復元</button>{' '}
      <button type="button" onClick={submitResult} disabled={busy || view.status === 'playing' || submitted || restoredUnranked}>スコア登録</button>{' '}
      <button type="button" onClick={refreshRanking} disabled={busy}>順位表を取得</button>
      {restoredUnranked && <p role="status">{view.status === 'playing' ? 'ランキング対象外です。プレイと保存は続けられます。' : 'ランキング対象外のプレイです。スコアは登録されません。'}</p>}
      <p>最終保存確認: {saveConfirmation === null ? 'この画面では未確認' :
        saveConfirmation === 'restored' ? 'サーバー保存から復元済み' :
        <time dateTime={new Date(saveConfirmation).toISOString()}>{new Date(saveConfirmation).toLocaleTimeString('ja-JP')}</time>}</p>
      <p role="status">{network}</p>
      <h3>順位表</h3>
      {ranking.length === 0 ? <p>表示中の記録なし</p> : <ol>{ranking.map((entry) => <li key={entry.rank}>{entry.displayName}：{entry.score}</li>)}</ol>}
    </section>}
  </section>;
}


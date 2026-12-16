import { platformTitle } from './platform';
import { CanvasProbe } from './CanvasProbe';

export function App() {
  return <main>
    <p>ローカル開発用</p>
    <h1>{platformTitle}</h1>
    <p>iPad Safari の共有メニューから「ホーム画面に追加」を選べます。</p>
    <CanvasProbe />
    <p>操作確認用です。ゲーム、アカウント、セーブ、順位表はまだありません。</p>
  </main>;
}

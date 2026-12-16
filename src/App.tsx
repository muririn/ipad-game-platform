import { platformTitle } from './platform';
import { Breakout } from './Breakout';
export function App() {
  return <main>
    <p>ローカル開発用</p><h1>{platformTitle}</h1>
    <h2>ブロック崩し</h2><Breakout />
    <p>現在は端末内だけで遊ぶ試作版です。ログイン、サーバー保存、ランキングは未接続です。</p>
  </main>;
}

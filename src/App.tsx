import { platformTitle } from './platform';
import { Breakout } from './Breakout';
import { localApiEnabled } from './local-client';
export function App() {
  return <main>
    <p>ローカル開発用</p><h1>{platformTitle}</h1>
    <h2>ブロック崩し</h2><Breakout />
    <p>{localApiEnabled ? "開発専用アカウントで動作します。保存と順位表はサーバー再起動で消えます。" : "端末内だけで遊べる試作版です。公開ビルドには開発用APIを含みません。"}</p>
  </main>;
}

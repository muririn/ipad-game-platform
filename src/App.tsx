import { platformTitle } from './platform';

export function App() {
  return <main>
    <p>ローカル開発用</p>
    <h1>{platformTitle}</h1>
    <p>認証、ランキング、セーブの実装は後続チケットで追加します。</p>
  </main>;
}

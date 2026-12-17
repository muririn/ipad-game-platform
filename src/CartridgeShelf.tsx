import './cartridge-shelf.css';

export function CartridgeShelf({onLaunch,playable}: {onLaunch:()=>void;playable:boolean}) {
  return <section aria-labelledby="cartridge-shelf-heading" className="cartridge-shelf">
    <h2 id="cartridge-shelf-heading" tabIndex={-1}>カセット棚</h2>
    <p>遊ぶカセットを選んでください。</p>
    <ul className="cartridge-shelf__grid">
      <li className="cartridge-shelf__card">
        <span className="cartridge-shelf__art" aria-hidden="true">▰ ▰ ▰</span>
        <h3>ブロック崩し</h3>
        {playable ? <button type="button" onClick={onLaunch} aria-labelledby="breakout-launch breakout-cartridge"><span id="breakout-launch">遊ぶ</span><span hidden id="breakout-cartridge">ブロック崩し</span></button> : <p>ログインして遊ぶ</p>}
      </li>
      <li className="cartridge-shelf__card cartridge-shelf__card--upcoming">
        <span className="cartridge-shelf__art" aria-hidden="true">♫</span>
        <h3>音ゲー</h3>
        <p>準備中</p>
      </li>
    </ul>
  </section>;
}

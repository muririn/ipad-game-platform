# iPad ゲームのデザイン・試遊基準

## 外部の知見を使う

- [OpenAI Game Studio](https://github.com/openai/plugins/tree/main/plugins/game-studio) を UI・絵素材・ブラウザ試遊に使う。今回確認した [上流リビジョン](https://github.com/openai/plugins/tree/b81fd9eb0c96f5cfa06cab4479560bdec4c52592/plugins/game-studio/skills) の9スキルを作業環境に取得し、構造と取得内容を照合済み。標準スキルディレクトリへの書き込みは不可。ここで上流をフォークしたり独自スキルを保守したりせず、必要なスキルを上流または取得済みのコピーから明示的に読む。
- UIは [game-ui-frontend](https://github.com/openai/plugins/blob/main/plugins/game-studio/skills/game-ui-frontend/SKILL.md)、絵の工程は [sprite-pipeline](https://github.com/openai/plugins/blob/main/plugins/game-studio/skills/sprite-pipeline/SKILL.md)、画面と動作の確認は [game-playtest](https://github.com/openai/plugins/blob/main/plugins/game-studio/skills/game-playtest/SKILL.md)。スキルが提案するエンジンやツールは用途に合わせて選び、現行のReact/Canvasを理由なく入れ替えない。
- 遊びは [MDA原論文](https://aaai.org/papers/ws04-04-001-mda-a-formal-approach-to-game-design-and-game-research/) を使い、欲しい感覚、観察できる行動、それを生むルールの順に設計する。[Game Design Workshop](https://www.gamedesignworkshop.com/) のように、先に小さく動かし、初見の行動を見て次の変更を決める。

## 試遊で何を見るか

| 対象 | まず確かめること |
| --- | --- |
| カセット棚 | 「絵を見る → 遊びたい一本を選ぶ → すぐ始まる」。はちみつ色とミントの案内キャラは視線誘導の補助に留め、主役はゲームの表紙。案内キャラ・表紙は画像生成。タイトル・開始・状態表示はテキストと操作可能な要素で実装。キャラは48pxの明暗両背景で耳・顔・カセットが識別できるか。 [Valveの造形論文](https://cdn.fastly.steamstatic.com/apps/valve/2007/NPAR07_IllustrativeRenderingInTeamFortress2.pdf) |
| ブロック崩し | 最初の画面でパドルまで見える。円・輪郭でボールを追える。最初は誘導を覚え、その後は硬いブロック・狭い隙間などに応用。無強化でも進め、アイテムは戦略を変える。 |
| 3D脱出 | 「何を目指すか」と「何が触れるか」を最初に伝え、正解は教えない。操作→影の変化→一致の反応を即座に示す。通常脱出と隠し紋章は分離。初見が点灯するまでの時間・誤操作・ヒントなしの到達点を観察する。 |
| インクリメンタル | 連打量だけでなく、直近の増産と先行投資を選べるようにする。最初の自動化・次の有効な選択・大きな倍率の時間を、複数のプレイ方針で測る。任意図鑑は進行や強さと分け、ハズレが続く場合の上限も表示。中央値だけでなくp90と最大も確認。 [Pecorellaの設計解説](https://www.kongregate.com/id/pages/the-math-of-idle-games-part-i) |
| 音ゲー | 一入力一判定を守り、無音でも誤差と成否が分かる。実機では「入力→画面」「入力→効果音」「譜面→拍」を別に測る。減動では演出を抑えても結果は残す。 |

## 共通の合格線

- iPad Safari縦・横で、主要操作のヒット領域をプロジェクト基準の44×44 CSS px以上にし、端タップや隣接誤爆を確認する。Appleの44ptはネイティブ指針で、CSS pxへの換算ではない。[AppleのGame controls](https://developer.apple.com/design/human-interface-guidelines/game-controls)・[WCAG 2.2](https://www.w3.org/TR/WCAG22/#target-size-enhanced)。
- 色・効果音だけに必須情報を載せない。通常文字4.5:1、必須の操作部品・図形は隣接色との3:1を目安にし、消音・グレースケール・減動でも確認する。[WCAG 2.2](https://www.w3.org/TR/WCAG22/)。
- ブラウザ自動テスト、実機での操作、初見プレイで観察した楽しさは別に記録する。試遊前の数値は仮説であり、達成や好評とは書かない。

## iPad Safariで起動と復帰を確認する

1. 実機のiPad Safariで試遊ページを開き、まずタイトル画面が表示されたか確認する。アクセスできたこと（HTTP 200など）だけでは、ゲームの初回描画や操作開始の証拠にしない。
2. 3D試遊の入口をタップし、駅やキャラが画面に描かれ、開始操作が反応するまでを確認する。入口を押した時刻と、最初にゲーム画面が見えた時刻は別に記録する。
3. 3Dが描画されない場合は、前面のまま待ち、入口を押してから約4秒を目安に復帰案内が出るか確認する。連打や自動再試行に頼らず、「もう一度試す」で手動再試行、または「本編に戻る」から2Dの既存セーブを再開できるかを見る。案内が出ない場合も、その状態を失敗として記録する。セーブを消して試し直さない。
4. 確認した版、iPadOS、縦横、Safari／ホーム画面起動の別、案内と再開の成否を残す。Chromiumで描画例外を起こす合成テストは復帰の仕組みの証拠で、実機Safariで描画・操作できた証拠とは分ける。

### タッチが反応した証拠を残す

- 最初の描画と、最初の入力結果を別々に判定する。駅が見えても、左下のジョイスティックで主人公が実際に移動し、指を離すと止まるまでは「操作できた」としない。タッチの代わりにキーボードやボタンのプログラム実行で通った場合は、別の証拠として記録する。
- 入口を1回だけ押してから、案内が出た時刻と、手動で「もう一度試す」を押した時刻を分ける。再試行後も「最初の描画 → 最初の移動」を確認する。「本編に戻る」を選んだときは、既存セーブから再開できたかを別に記録する。条件を揃えて操作したのに案内や移動が現れなければ「失敗」、条件を揃えられず試せなければ「未確認」と残す。
- 記録例：`版 / Safari・ホーム画面 / 縦横 / 描画までの秒数 / 最初に動いた操作 / 案内・手動再試行 / 既存セーブ再開`。Chromiumで表示領域を一時的にゼロにする試験と、描画の例外を注入する試験は別ケース。前者の復帰が通っても後者が通ったとはみなさず、どちらも実機Safariの合格には数えない。

# iPadゲーム基盤

2D専用ブロック崩しはアプリ棚と独立練習版から退役しました（[#354](https://github.com/muririn/ipad-game-platform/issues/354)）。既存保存記録の再生検証と共通SDKは維持しています。AWS本番の初回リリース判定は [#35](https://github.com/muririn/ipad-game-platform/issues/35) で追跡しています。

## ローカル開発

Node.js 24 と npm を使用します。AWSアカウントは不要です。
`npm ci && npm run dev` を実行し、同じPCのブラウザーで **http://127.0.0.1:5173/** を開きます。
現在のアプリ棚・ログイン導線の確認に利用します。旧2Dゲームの試遊入口ではありません。
開発用APIはlocalhost専用です。LANや公開環境には接続しません。

## iPadの操作・PWA確認

`npm run build && npm run preview` は静的ファイルと起動画面の確認用です。認証未設定のプレビューではログインやプレイはできません。旧2D練習版は提供しません。配布ビルドに開発用APIは入らず、Viteの開発中はサービスワーカーが無効です。

iPadでは信頼済みのHTTPS検証URLをSafariで開き、共有 → ホーム画面に追加を選びます。縦横表示、指での操作、別アプリやホーム画面から戻っても停止したままであることを確認します。PCのlocalhostや平文のLAN IPはiPad実機確認の代わりにはなりません。実機の受け入れは #11 で追います。

サービスワーカーはハッシュ付きJS/CSSとアイコンのみをキャッシュし、認証・APIの応答をキャッシュしません。HTMLのオフライン起動は対象外です。

本番相当の[フロントエンドビルド](docs/frontend-release-like-build.md)と[配布物の照合](quality/release-artifact/README.md)は公開や実機合格を意味しません。[初回リリース判定票](infra/preflight/FIRST_RELEASE_EVIDENCE.md)を先に確認し、公開前に[iPadの受け入れ手順](docs/IPAD_ACCEPTANCE.md)を実施します。

## 開発・確認コマンド

`npm run lint && npm run typecheck && npm test && npm run build`

5173番ポートを空けて `node dev/local-api-smoke.mjs` を実行すると、実HTTPで採点・保存・順位表を確認できます。

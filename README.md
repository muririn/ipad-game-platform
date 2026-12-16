# iPadゲーム基盤 / F02
Node.js 24 と npm を使用します。AWSアカウントは不要です。

1. npm ci
2. npm run dev
3. 表示された localhost URL をPCのブラウザで開きます。

CI相当: npm run lint && npm run typecheck && npm test && npm run build

## iPadの操作・配信確認
- PWA確認には `npm run build && npm run preview` を使います。Viteの開発サーバーではサービスワーカーが無効です。
- iPadでは信頼済みHTTPSのURLをSafariで開き、共有 → ホーム画面に追加。PCの平文LAN IPはPWAの確認用にしません。
- ブロック崩しを開始し、指で左右に操作します。別アプリに切り替えて戻ると自動再開しません。画面上の再開操作を使います。これらの動作は、実機の受け入れ手順で確認します。
- サービスワーカーは配信用のハッシュ付きJS/CSSとアイコンだけをキャッシュします。HTMLのオフライン起動、認証、セーブ、ランキング、運用通知は未実装です。更新はプレイ中に強制しません。

## iPad Safariでの確認

信頼済みのHTTPS検証URLをSafariで開き、「共有」から「ホーム画面に追加」を選びます。縦横表示と、ホームに戻って開き直した後の停止状態を確認します。PCのlocalhostではiPad実機の代わりになりません。

## ブロック崩し

このPRはゲーム単体です。ローカルAPIとの統合は #22、iPadの受け入れは #11 で追います。

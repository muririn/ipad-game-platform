# フロントエンドの本番相当ビルド（オフライン候補）

`npm run build:release-like` は認証設定を検証して静的ファイルを作るだけです。AWSやGitHubへは送信しません。通常の `npm run dev` と `npm run build` は引き続き開発・検証用です。通常ビルドをリリースの代替にしないでください。

承認済みの公開用設定を実行時の環境変数で渡してください。設定は**ブラウザーに配信される公開値**であり、クライアントシークレット、AWSキー、トークンは指定しません。以下は値の形式を示す架空の設定です。

```sh
VITE_GAME_APP_ORIGIN=https://release-fixture.example.test \
VITE_COGNITO_DOMAIN=https://release-fixture.auth.ap-northeast-1.amazoncognito.com \
VITE_COGNITO_ISSUER=https://cognito-idp.ap-northeast-1.amazonaws.com/ap-northeast-1_FixturePool \
VITE_COGNITO_CLIENT_ID=FixtureClient1 \
npm run build:release-like
```

既存の `productionAuthConfig` と同じ基準で、HTTPSオリジン、東京のCognitoドメインと発行元、公開用クライアントIDを検証します。不足・不正値・Viteのデバッグ出力が有効な場合は、入力値をログに出さず停止します。この専用設定では `.env*` は読み込まず、ほかの `VITE*` キーは埋め込みません。配信前はビルド成功を必須とし、失敗後に既存の `dist` を再利用しないでください。設定の形式確認は、実在の認証設定やログインの検証ではありません。

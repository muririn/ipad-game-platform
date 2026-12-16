# #35 第2段階：CloudFront 認証ルートの候補（未デプロイ）

第1段階の makeStack(app)／freshProject の既存テンプレートは変更しない。第2段階だけ makeStack(app,{freshProject, apiRegionalHost}) を選択する。apiRegionalHost は、所有者が確認した**同一の本番 AWS アカウントと東京のランタイム**から得た API Gateway の正確なホスト名。URL、ステージ、別リージョン、カスタムドメイン、CloudFormationの未解決トークンは受理しない。文字形式の検査は所有権を証明しない。対象のAPI ID・リージョン・所有者・ステージ・Lambdaバージョン/alias・ルート/認可設定を、非公開の記録で照合する。ソース、公開ログ、公開Issueには実配信先・実テナント設定を書かない。

- **/api/***: CloudFront → 検証済み execute-api ホスト、接続はHTTPS/TLS 1.2。AWS管理の CachingDisabled / AllViewerExceptHostHeader を使用する意図は、ブラウザーが送る Authorization を通し、オリジンの Host だけを正しいAPIホストにすること。Cookie・Referer・クエリを落とし、Content-TypeとAuthorizationを保持。CloudFrontの許可グループには GET/PUT/POST だけの構成がないため ALLOW_ALL を選択し、Viewer Requestでそれ以外を405にする。Route/JWTはAPIGWで必須。直接到達する execute-api も既存のJWT認可で閉じ、エッジ経由を認証とみなさない。別オリジンへ許すCORSやSPAへの403/404書き換えは加えない。
- **/auth/callback**: 完全一致のGET/HEADを既存非公開S3/OACの index.html に内部書き換えする。ブラウザーは元URLのcode/stateを参照できるが、S3にもAPIにもクエリを渡さない。Cookieも転送しない。リダイレクトしない。類似パスへSPAを配らない。明示的な no-store・no-referrer・nosniff・framing禁止・限定HSTS。デフォルトの静的配信、自動フォールバック、サードパーティ送信、デバッグ出力、CloudFrontアクセス/リアルタイムログは追加しない。実際のAPI/OS/ブラウザー、アプリJS処理前の利用者側履歴までこの設定が消すことはできない。PWA内のPKCE処理が読み取り後にURLを消すことを実機試験する。
- デフォルトにない二つのキャッシュ動作は両方HTTPSのみ。既知の CloudFront エラーコードにはTTL 0のみを設定し、ステータス/本文/エラーページを置き換えない。CloudFront自身が生成するレスポンスに常に同じポリシーヘッダーが付くとはみなさない。WAF、料金プラン、サブスクリプション、課金想定は変更しない。

## 2段階・確認・ロールバック

1. **ログイン未公開の静的セットアップ。** #35 の予算停止、既存資産、変更セット、復旧とデータ保持の事前確認を別で実施。CloudFront 固定の HTTPS ホストと既存プライベートOACを確認。Auth Callback URLは正確なホストの /auth/callback のみに設定。東京ランタイムを用意した後、5ルートすべての認証付き／なし、誤scope/期限切れ/ID token、未定義パス/メソッド、直接API endpointのガードを先に確認する。この時点では利用者にログインを案内しない。
2. **エッジの別のレビュー済み差分。** 既存 Distribution のインプレース変更とViewer Request Function 2件、ResponseHeadersPolicy 1件のみ。第1段階の「Dataのみ/GSI追加」検査を転用して適用することは不可。実権限も想定しない。配信反映を待ち、非公開の合成トークン・テストアカウントで 401/403/404/405、PUT/POST の body、認可違いの同URLに対するキャッシュ漏れ、正しい Host、APIの5xx、Callbackのキャッシュ/Referrer/Origin転送と実機SafariのURL消去を確認してからログインを有効化する。S3/App/APIログ・公開Issueに秘密の検証文字列を残さない。実行前と実行後のCLIの出力は非公開。
3. **障害時。** まず利用者向けのログイン導線/新規招待を止める。通常は直前の検証済み静的版とLambda aliasに戻し、エッジの callback 保護は残す。API停止が必要なら callbackGuardOnly:true（apiRegionalHost は渡さない）を別の検証済み復旧テンプレートとして事前に用意。APIオリジンを除去しつつ /api/* はViewer Requestで no-store 503 とし、/auth/callback のクエリ除去・OAC・保護ヘッダーを維持。発行済みの認可コードが残る間は第1段階への戻しやSPAフォールバックをしない。ログイン停止後も既発行JWTは直ちに無効にならず、CloudFrontを閉じても直接APIは残る。予算停止・認証事故の完全停止には、承認済みのランタイム側停止を別途実行・確認する。それらをこのIaCは自動実行しない。

Node 24 / 手元のインストール済みCDKで node --test edge-phase2.node-spec.mjs。第1段階の旧合成JSONがある場合は LOCAL_PHASE1_SYNTH を指定し、完全一致を追加検証する。候補はローカル合成とin-processのイベント試験のみ。AWS権限変更、本番Edge、Gateway、S3、iPadでの受け入れは未実行。

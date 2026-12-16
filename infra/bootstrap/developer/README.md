# iPadゲーム基盤：開発用ロールの初回設定

この手順で作るのは、開発用IAMロールと実行ロールの権限上限の2件だけです。前に案内した「配信専用ロール」のJSONとは別です。S3、CloudFront、APIなどの本番リソースはこの作業では作りません。

1. AWS東京のCloudFormationで「スタックの作成」→「新しいリソースを使用（標準）」を選びます。既存の疎通用スタックは更新しません。
2. `ipad-game-developer-bootstrap.json` をアップロードし、スタック名を `ipad-game-dev-bootstrap`、パラメータ `DevelopmentEnabled` を `true` にします。
3. カスタム名付きのIAMリソース作成に同意します。変更セットの追加が `DeveloperRole`（IAMロール）と `RuntimeBoundary`（IAMポリシー）の2件だけであることを確認し、実行します。
4. `CREATE_COMPLETE` になったら「できた」とだけ知らせてください。出力のARNやアクセスキーを送る必要はありません。既存のGitHub→AWSの短期認証から接続を組み立てます。

開発用ロールは、このリポジトリの保護済みmainのみが使用できます。対象はゲーム専用S3・DynamoDB・Lambda・CloudFormationと、上限付きのゲーム実行ロールです。アカウント全体のIAM・請求設定や、CloudFront・Cognitoの新設、データ削除はこの版の権限に含みません。権限不足の場合、管理者権限を追加しないでください。本番の全機能が稼働したという意味ではありません。

**有効期限はありません。** あなたが閉じるよう明示した後でのみ、保護された同じスタックの `DevelopmentEnabled` を `false` に切り替えます。開発の終了や定期チェックでは切り替えず、ロールを削除しません。

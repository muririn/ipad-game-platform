iPadゲーム基盤｜本番の静的配信用ロール作成

この手順で作るのは配信用 IAM ロール1個だけ。新しい OIDC プロバイダや長期アクセスキーは不要です。S3、CloudFront、DynamoDB、Cognito、API、予算設定の作成・変更やアプリのデプロイは行いません。本番設備を作る変更セットは別です。

1. ipad-game-release-role.json をダウンロードし、iPhoneの場合は「ファイル」に保存します。中身の編集は不要です。
2. AWSコンソールの東京（ap-northeast-1）で CloudFormation を開きます。既存の疎通用スタックを更新せず、新規に「スタックの作成」→「新しいリソースを使用（標準）」を選びます。
3. 「テンプレートファイルをアップロード」で JSON を選択し、「次へ」。スタック名は ipad-game-github-release。パラメータはありません。
4. 既存の疎通ロールを実行ロールとして選ばず、MFA付きの利用権限があるアカウントで実行します。レビュー画面で「カスタム名の IAM リソースを作成することを承認する」にチェック。変更セットを作る場合は AWS::IAM::Role / GithubReleaseRole の追加1件だけであることを確認してから実行します。
5. イベントが CREATE_COMPLETE になったら「出力」タブの ReleaseRoleArn をコピーします。同じリポジトリの Settings → Secrets and variables → Actions → New repository secret に AWS_RELEASE_ROLE_ARN として登録します。既存の疎通用 Secret は上書きしません。アクセスキーは貼らないでください。
6. CloudFormation の画面で CREATE_COMPLETE、GitHub に AWS_RELEASE_ROLE_ARN が登録されたら作業完了。値はチャットへ送らず「登録した」とだけ伝えてください。この時点ではまだ本番配信は行いません。

権限：対象リポジトリの保護済みmainブランチだけが既存OIDCを使って引き受けられます。東京のこのプロジェクト専用S3バケットに決められた静的ファイルをアップロードするだけで、削除、IAM変更、セーブ・認証・予算変更はできません。バケットは別のCDKスタックで作る前提です。権限不足や名前重複の場合は、管理者権限を追加せず、エラー文だけ知らせてください。

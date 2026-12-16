# iPadゲーム基盤：開発用ロールの初回設定

この手順で作るのは、開発用IAMロールと実行ロールの権限上限の2件だけです。前に案内した「配信専用ロール」のJSONとは別です。S3、CloudFront、APIなどの本番リソースはこの作業では作りません。

1. AWS東京のCloudFormationで「スタックの作成」→「新しいリソースを使用（標準）」を選びます。既存の疎通用スタックは更新しません。
2. `ipad-game-developer-bootstrap.json` をアップロードし、スタック名を `ipad-game-dev-bootstrap`、パラメータ `DevelopmentEnabled` を `true` にします。
3. カスタム名付きのIAMリソース作成に同意します。変更セットの追加が `DeveloperRole`（IAMロール）と `RuntimeBoundary`（IAMポリシー）の2件だけであることを確認し、実行します。
4. `CREATE_COMPLETE` になったら「できた」とだけ知らせてください。出力のARNやアクセスキーを送る必要はありません。既存のGitHub→AWSの短期認証から接続を組み立てます。

開発用ロールは、このリポジトリの保護済みmainのみが使用できます。対象はゲーム専用S3・DynamoDB・Lambda・CloudFormationと、上限付きのゲーム実行ロールです。アカウント全体のIAM・請求設定や、CloudFront・Cognitoの新設、データ削除はこの版の権限に含みません。権限不足の場合、管理者権限を追加しないでください。本番の全機能が稼働したという意味ではありません。

**有効期限はありません。** あなたが閉じるよう明示した後でのみ、保護された同じスタックの `DevelopmentEnabled` を `false` に切り替えます。開発の終了や定期チェックでは切り替えず、ロールを削除しません。

## プロジェクト限定モードで既存スタックを更新する（F07d）

対象は東京の **既存** `ipad-game-dev-bootstrap`。ロール `ipad-game-github-developer` を作り直さない。長期キーやARNの共有は不要。以下は更新権限のある既存のセッションで行う。開発ロール自体にはこのスタックの更新権限を与えない。

1. CloudFormationで対象スタックを選び「更新」から、同梱の `ipad-game-developer-bootstrap.json` で既存テンプレートを置き換える。別スタックや他のサービスロールを選ばない。
2. 実際に使っている `DevelopmentEnabled=true` を維持し、`ProjectDeploymentEnabled=true` を指定する。作成ではなく変更セットを先に確認する。
3. 追加が `ProjectHostingPolicy` と `ProjectRuntimePolicy` のみで、`DeveloperRole` と `RuntimeBoundary` が変更・置換・削除されないことを確認。違う場合は実行しない。カスタムIAMリソースの確認後、この変更セットだけを実行する。
4. `UPDATE_COMPLETE` 後にOIDC疎通と対象リソースの読み取りを検証する。AWSのアプリ配信、JWTの動作、予算停止はこの更新の完了とは別。

追加権限にはゲーム用S3、CloudFront、Cognito、東京のHTTP API、プロジェクトのコード・実行ロールが含まれる。新規配信とCognitoは `Project=ipad-game` タグ付き。CloudFront OAC・Functions・レスポンスヘッダーポリシーの新規作成だけはAWS側にリソース/タグ条件がないためアカウント内で新規作成が可能だが、既存OACや他案件のポリシー変更は許可しない。これは初回作成の例外で、変更セット外で使わない。旧スタックにタグを自動付与しない。

保護対象：自分のロールや境界の変更、データ削除、予算・停止ガードの管理は不可。プロジェクト予算の読み取りだけを含む。停止ガードには独立した権限・実動作確認が引き続き必要。既存資産・タグ・CloudFormationの実効権限は未確認時はHOLD。HTTP API v2の子リソースでタグ条件が実際に評価されるかは未検証。拒否時にタグ条件を外さない。新しい権限で実行できることを理由にアプリ側の公開・承認条件を省略しない。

権限の有効期限は追加しない。所有者の明示指示までは `DevelopmentEnabled` や `ProjectDeploymentEnabled` を変更しない。ロールの削除はこの手順に含まれない。

AWS公式：[CloudFrontの権限](https://docs.aws.amazon.com/service-authorization/latest/reference/list_cloudfront.html)、[Cognitoの権限](https://docs.aws.amazon.com/service-authorization/latest/reference/list_cognito-idp.html)、[HTTP APIの権限](https://docs.aws.amazon.com/service-authorization/latest/reference/list_apigatewayv2.html)、[Budgetsの権限](https://docs.aws.amazon.com/service-authorization/latest/reference/list_budgets.html)。

## 所有者が明示選択した AdministratorAccess モード（F07e）
こちらはプロジェクト限定版と異なり、既存の `ipad-game-github-developer` にAWS管理ポリシー [AdministratorAccess](https://docs.aws.amazon.com/aws-managed-policy/latest/reference/AdministratorAccess.html) を付けます。IAM変更、データ削除、既存の他プロジェクト、予算の変更を含む、アカウント全体に影響し得る権限です。この権限があっても、プロジェクト実行側はレビュー済み差分、費用上限、対象限定で運用し、未承認の削除・置換をしません。AWS IAMによりプロジェクトに限定されるわけではありません。

1. 東京の既存 `ipad-game-dev-bootstrap` を更新し、この版のJSONをアップロード。 `DevelopmentEnabled=true`、`ProjectDeploymentEnabled=false`、`ProjectAdministratorEnabled=true` を指定。
2. 差分が `DeveloperRole` の **Modify / Replacement=False** のみであることを確認。F07dを適用済みの場合は、旧 `ProjectHostingPolicy` と `ProjectRuntimePolicy` の削除も正常。ロールの置換・削除や `RuntimeBoundary` の変更があれば停止。
3. `UPDATE_COMPLETE` を確認。ARNやキーを送らない。ロールの付け替えは本番リリースではない。

Adminモードの既定値はfalse。OIDCの正確なrepo/main信頼は変更しません。有効期限や自動無効化は追加しません。所有者が後で明示指示した場合、同じスタックで `ProjectAdministratorEnabled=false` に戻せます。ロール信頼も止める場合は `DevelopmentEnabled=false` を指定します。

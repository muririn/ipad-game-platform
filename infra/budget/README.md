# 東京 プロジェクト予算スタック

`baseline.json` は `ipad-game-budget-guard` 専用。適用はまだしていない。口座全体の予算や他環境には切り替えない。請求で有効な `IpadGameBudgetScope=production` タグで対象を計上。USD 16/月は税抜、170円/USD・消費税10%で約2,992円。実額は為替・税・計上遅延・タグ未割当・停止後も残る費用により上回る可能性があり、3,000円を保証するものではない。

1. Billing で原価タグの有効化と反映、CloudFront/API/Cognito/S3/Lambda/ログ/DynamoDB などの対象費用、タグ未配賦分と為替を確認。実際の支出を観測できていなければ保護確認を完了にしない。
2. 東京の変更セットで通知のみを先行。受信者は非公開のパラメータ経由。CloudFormation NoEcho はAWS Budgetsの購読者閲覧権限を制限しない。メール・AWS ID・ARN・請求額は公開PR/ログに書かない。実際の50/80/100%超過時メールを確認する。
3. 配布専用ロールと東京APIがあり、今の予約同時実行数と復旧手順が確認できた後だけ、別の変更セットで `FreezeEnabled=true` を検討する。100%超過で専用静的配布ロールへ拒否を付け、別のSNS通知でAPI Lambdaのみ同時実行数を0にして読戻す。一般開発者のAdminロールは対象外。既存のLambda実行、CloudFront/API入口、DynamoDB/PITR、S3、CloudWatchの課金は残り得る。
4. SNS到達、Action、API読戻しは隔離した検証で確認する。購読開始前に閾値を超えても通知の再配信を仮定しない。予算やAction状態が不明な場合、あるいは通常のIaC経路が停止を上書きできる間はリリース禁止。これは静的配布と関数の設定だけであり、本番IaC排他は別途必要。
5. 復旧は所有者承認後、請求・現在月・Action履歴と停止結果を再点検し、専用ロールの拒否を解除し、レビュー済みIaCで記録済みの同時実行数に戻す。月変わりだけで復旧しない。再びロール、関数、ログイン、保存・復元、スコアの疎通確認をする。セーブや既存ロールは削除しない。

参照: [Budgets SNS](https://docs.aws.amazon.com/cost-management/latest/userguide/budgets-sns-policy.html)、[Budgets Actions](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-budgets-budgetsaction.html)、[原価タグのフィルター例](https://docs.aws.amazon.com/cli/latest/userguide/cli_budgets_code_examples.html)、[原価タグ有効化](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/activating-tags.html)。

ローカル検証は `python3 infra/budget/test_baseline.py`。AWS APIは使わない。

### 初回の原価タグ登録

専用キーでない一般の `Project` を会計側で有効化しない。AWSは同一キーの全値に有効化を適用する。タグ未検出のときは東京の空・非公開S3バケットだけを別スタック `ipad-game-budget-tag-seed` として検討できる。合成: `npm run synth:budget-seed`（`infra/storage`）。生成名なのでアプリ本体のバケットとは別。オブジェクトのアップロードや監視は行わない。S3の常設容量の課金を持たせず、作成/タグ付けAPI、AWS Config/CloudTrail等のアカウント既存設定に伴う費用は事前確認する。本番稼働や予算の作成を含む操作ではない。

1. 変更セットが東京の新規バケットとTLSポリシーだけか、既存資源への変更がないか確認する。
2. タグが請求側に現れたら `IpadGameBudgetScope` のみ有効化する。AWS公式ではキーの表示と有効化にそれぞれ最大24時間かかる。タグの `Active` は各費用が計上済みという意味ではない。
3. 専用タグの予算を作成後、各サービスの費用・未配賦分を確認。専用タグが無効・未確認のときに他プロジェクトや口座全体へ切り替えない。

### 初回の通知専用ステージ（#562）

`python3 -B infra/budget/test_baseline.py` を実行し、`python3 -B infra/budget/monitor_only.py > /tmp/ipad-game-budget-monitor-only.json` で合成する。AWS APIは呼ばない。初回通知には既存IaCと同じ予算名、直接メール購読先・閾値・専用原価タグを使う。SNSや停止用のActionは作らない。 `ProjectCostAllocationTagActive=true` は専用キーがActiveだったことだけを表し、各サービスの費用がタグに含まれるという証明ではない。

実適用は別の作業。東京の同名スタックと予算の不在、専用キーActive、受信者の非公開経路を確認してから変更セットを作る。権限エラーは不存在にしない。変更セットで `MonthlyBudget` の追加1件だけを確認し、同一スタック・予算名・タグ条件・閾値・Actionなしを読み戻す。 `AlertEmail` はNoEchoのみではBudgets側の閲覧権限を制限しないため、値を公開入力やGitHubのログに載せない。

通知到達・実費のタグ計上・停止/復旧は別の確認。専用ロールは停止したままにする。いずれも確認した後、停止用baselineは同じスタックへの更新として検討する。予算が置換・削除される差分は中止。 [CloudFormationの仕様](https://docs.aws.amazon.com/AWSCloudFormation/latest/TemplateReference/aws-resource-budgets-budget.html#cfn-budgets-budget-notificationswithsubscribers) では通知設定の変更は置換なので、この段階で再定義しない。

### 通知専用設定の読戻し（#567）

通知専用ステージを適用した場合、同じアカウントと予算を指定した
[予算](https://docs.aws.amazon.com/cli/latest/reference/budgets/describe-budget.html)、
[閾値](https://docs.aws.amazon.com/cli/latest/reference/budgets/describe-notifications-for-budget.html)、
[各閾値の購読先](https://docs.aws.amazon.com/cli/latest/reference/budgets/describe-subscribers-for-notification.html)、
[予算アクション](https://docs.aws.amazon.com/cli/latest/reference/budgets/describe-budget-actions-for-budget.html)
の読み取り結果を `monitor_readback.check_monitor` で突き合わせる。不完全なページや
異なる購読先や追加のSNS購読を合格にしない。期待するメール宛先は保護された入力から渡し、生レスポンスは公開ログやPRへ出さない。
公開可能な結果は定型の判定だけ。設定確認はメール到達・実費計上を証明しない。

再現用の合成検査（リポジトリ直下・GitHubの予算CIと同じ入口）:

```sh
python3 -B infra/budget/test_baseline.py &&
python3 -B infra/budget/test_reconcile_candidate.py &&
python3 -B infra/budget/test_monitor_readback.py
```

`test_baseline.py` には請求証跡の模擬検査も含まれます。単独の探索コマンドに置き換えず、上の3本を実行してください。AWS API・本物の通知先は不要です。

### 初回変更セットの前提条件を模擬確認する（#654）

上の3本目に含まれる `monitor_preflight.check_preflight` は、模擬の読み取り結果だけを検査する。
同じ認証済みセッションのアカウント、東京にある同名の CloudFormation スタック、
アカウントの同名予算、完全な結果の専用ユーザー定義タグを照合する。
[DescribeStacks](https://docs.aws.amazon.com/AWSCloudFormation/latest/APIReference/API_DescribeStacks.html) の一般的な
`ValidationError` ではなく対象名の明示的不在のみ、[DescribeBudget](https://docs.aws.amazon.com/aws-cost-management/latest/APIReference/API_budgets_DescribeBudget.html)
では対象リクエストに対する HTTP 400 の `NotFoundException` のみを不在候補として認める。
既存・拒否・別対象・不明・不完全は停止し、公開記録には固定判定以外を出さない。

実行アダプターは含まない。将来接続する場合は、呼び出しを行った信頼済み実行元が同じセッション内で
リクエスト条件と結果を結び付ける。人手で作った JSON を実証跡や書き込み許可にしない。
メールの保護入力と到達、実費、対象証拠の鮮度、適用承認はこの判定とは別。

### 初回照会と判定を同じ実行内で結び付ける

`monitor_preflight_source.read_preflight` は固定対象の読み取りと既存判定を結び付ける。
信頼済み実行側が固定した短期認証情報を使い、公式エンドポイントへの通信と AWS エラーの
整形を担当する。前後の STS 本人性の一致は補助検査であり、認証情報の固定に代わらない。
受入テストは模擬通信のみ。実クライアント・起動処理・ワークフロー・IAM変更は含めない。
公開できるのは定型判定だけ。通知先の登録・受信・費用・書き込み許可は確認しない。

### 通知先のローカル事前検査候補（#567）

`monitor_input.py` は `BUDGET_ALERT_EMAIL` から単独のASCIIメールアドレスを
取り、未設定・形式不一致・形式合格の固定判定を1行だけ返す。汎用メールアドレス
検証ではない。表示名・複数宛先・引用形式・国際化アドレスは対象外。
登録元の信頼性、送信可能性、所有者、AWS設定、受信は合格から推定しない。

`python3 -B infra/budget/test_monitor_readback.py` はダミー宛先だけで入力検査の
実行結果・標準出力・標準エラーを確認する。ここにはSecretを取得するWFも
AWS操作も含めない。将来つなぐ場合は、mainの手動実行専用かつ production
Environment Secret のみに制限し、入力検査ジョブにAWS認証を付与しない。

### GitHubで通知先の形式を確認

`Check production budget alert input` は所有者が当リポジトリの
`main` から手動実行する場合だけ対象。AWS認証、引数欄、成果物は使わない。
必要なら所有者が GitHub の `production` 環境に
`PRODUCTION_BUDGET_ALERT_EMAIL` を直接登録する。値をチャットやIssueに書かない。

GitHubのsecretsコンテキストは環境より広い範囲の同名Secretも解決する。
初回実行前に名前のメタデータだけを確認し、リポジトリ・組織側にはこの名前を
登録しない。名前の衝突、設定範囲またはmain限定の環境保護が不明なら実行しない。
このWFはSecretの登録元やメール受信を証明しない。
[GitHubのSecretの優先順位](https://docs.github.com/en/actions/reference/security/secrets)。

### CLIによる事前読み取り（#662）

`python3 -B infra/budget/test_monitor_preflight_cli.py` は一時ディレクトリの
偽AWS CLIで入口を実行し、対象・リージョン・引数・公開出力を検査する。
実AWSや資格情報は使わない。本番実行はこの変更に含まない。

別途承認された実行元は、固定アカウントを `BUDGET_PREFLIGHT_ACCOUNT` に設定し、
信頼できるPATHのAWS CLI v2（`--cli-error-format legacy` 対応版）と、
STSの短期認証3点を同一ジョブの環境に固定する。エラー形式はlegacyを明示し、
フラグ互換性は[AWS CLI公式リファレンス（2.44.8で記載あり）](https://docs.aws.amazon.com/cli/latest/reference/)を参照し、
非対応版はその場で不合格として扱う。
`python3 -B infra/budget/monitor_preflight_cli.py` に追加引数は不要。
CLI設定／endpoint上書き／プロファイル／メタデータ認証を引き継がず、固定された
東京のスタック・請求リージョンの予算と専用タグだけを読む。ページ途中、拒否、
時間切れや不明は停止し、AWS原文・機微情報は出力しない。
判定一致は通知作成や配備の承認ではなく、実行WFと実効権限は別の受入とする。

### AWS事前読取WF（#664、実行は別承認）

所有者の手動・main・初回実行のみ受け付ける。固定範囲、実行するmainの版と
AWSの承認を揃えてから着手する。既存IaCの信頼条件は正規repo ID・所有者IDを
含むmainブランチのOIDC subject。GitHub Environmentを付けてsubjectを変更
しない。既存のアカウント設定だけを使い、通知先・費用・成果物は取得しない。
オフラインCLI互換検査に失敗したら認証前で停止する。

短時間のセッションは東京の予算スタック名と生成ID範囲・同名予算の読取・
米国東部（バージニア北部）の原価タグ状態だけに限定。原価タグは単独アクションと
CLIの固定キー・型で絞る。既存ロールの実効権限との積集合なので、WFで権限は増えない。
既存の請求用WFのセッション定義やbootstrap IaCは、実環境の権限の証明ではない。
不明・権限拒否・既存・未完の読取は保留。拒否を不存在と扱わない。再起動・管理者への
切替・権限追加はせず、実際の通知専用差分と設定・受信は別途判断する。

\`python3 -B infra/budget/test_monitor_preflight_workflow.py\` で固定境界と
互換性検査を偽CLIにより再現できる。実AWS接続はこの試験の対象外。

### 固定診断（#666）

成功は従来の照合結果のまま。停止は \`HOLD_PREFLIGHT_<段階>_<分類>\`
一行のみ。段階は INPUT、STS_FIRST、STACK、BUDGET、TAG、STS_LAST。
CLIの実行失敗は止まった呼び出し、内容の照合失敗は証明できなかった対象を指す。
AUTHZは明示拒否であり拒否した権限層は特定しない。AUTH_ENVは認証・CLI環境、
USAGEはCLI入力、SERVICE_UNKNOWNは特定対象の既知の不存在・拒否に分類できない
サービスエラー、UNPARSEDは形式・終了状態の不一致、INCOMPLETEはページ未完、
TIMEOUTはローカルのCLI期限超過。未知でも原文・ID・入力を出さない。
このコード変更は過去の未分類エラーの原因を示さず、再実行を許可しない。

### CLI v2.42.5 のエラー形式の回帰確認

承認済み監視ジョブと同版の公式 CLI を使い、認証・実 AWS 呼び出しなしで、
ループバックの CloudFormation XML 応答（成功、不在、拒否、スロットリング）を検査した。
`AWS_MAX_ATTEMPTS=1` のとき CLI の旧来形式は、サービスエラーに
` (reached max retries: 0)` を付けて終了コード254を返す場合がある。
旧診断コードはこの形式を分類できない。実ジョブで受け取った生の応答は記録して
いないため、その失敗が「不在」「拒否」のどちらだったかは断定できない。

回帰: `cd infra/budget && python -B -m unittest test_monitor_preflight_cli`。
従来と同じ操作名、正確な対象名と不在文、空の標準出力、終了コードを検査し、
追加許容は上記の固定文字列だけ。認証失敗、不明な注記や混在出力で先へ進めない。

### 通知専用の初回CloudFormation差分検査（#702）

`python3 -B infra/budget/monitor_change_set.py <describe-change-set.json> <get-template.json> <describe-stacks.json> <account> <pinned-change-set-arn>`
は、東京の新規スタックに未実行の予算追加1件だけを認める。
識別子は作成時に保護された実行元が受領して固定し、GetTemplate は同じ変更セットの
`TemplateStage=Original` を明示する。入力は AWS の同一短期認証で取得し、
終端ページまでが一応答で確認できない場合は停止する。元テンプレートの内容は通知専用合成結果と照合する。
`AlertEmail` の実値、通知到達、呼出元の権限は別に検証する。
AWSへの接続、変更セットの作成・実行、AWS証拠の認証は行わない。
この判定を適用承認に流用せず、入力・識別子・エラー原文は公開しない。

### 通知差分専用OIDCロール候補（#704）

`python3 -B infra/budget/monitor_preview_role.py` は別スタック用のIAMロール1件を合成する。
既存のDeveloperロールは変更しない。既存の `production` Environment の通知先は
他のジョブ・成果物やリポジトリSecretへ移送しない。ロールの信頼は固定のEnvironment subject、
Audience、既存OIDCプロバイダのみに限定し、事前に実際のmain限定ブランチ規則を確認すること。
AWS側は東京の予算スタックの読み取りと `budget-monitor-*` の変更セット作成だけを許容。
承認済み実行元では、さらに実行ごとの名前・固定テンプレート・`CREATE`・再実行の禁止を
固定する。ロール自体がテンプレートや差分を検査するわけではない。実行・削除・
既存リリース停止の変更・S3書き込みは不可。ロール作成、実AWSのOIDC照合と
プレビューはこの合成試験とは別に実証すること。

### 初回の直接メール通知

通知専用テンプレートは AWS Budgets 1件に絞り、50／80／100%を従来の
非公開パラメータで直接メール通知する。SNS、追加権限、停止アクションは入らない。
AWS::SNS::Topic の未対応プロパティを含む古い候補は実行しない。
既存プレビューの状態が不明なら停止し、削除や上書きはこの修正では行わない。

CloudFormation CLI プレビュー検証: 元テンプレートの JSON 文字列と JSON オブジェクトはいずれも同じ固定定義に照合する。未指定のインポート設定を null で返す場合は受け付けるが、インポート有効化・Import 差分・ネスト・別資源の追加は引き続き拒否する。

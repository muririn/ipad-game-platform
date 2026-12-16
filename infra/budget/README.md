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

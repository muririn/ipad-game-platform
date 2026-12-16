# #35 本番アカウントの初回事前確認（計画のみ・未実行）

**現在は HOLD。** #32 の OIDC/STS 疎通は本人性のみ。#43/#45 の認証・PWA/IaC がローカルで動いても、AWSアカウントの存在状態、既存資源、支出停止、実効権限、CloudFront の本番経路、iPad 実機までは証明しない。このディレクトリには取得済みAWSの情報も認証情報も記録しない。

## 1回の非公開・読み取りプラン

以下は所有者側で今後使う **読み取り操作の一覧のみ**。GitHub Actions・公開Issueで実行/投稿しない。新規権限を追加せず、既に持つ読み取り身元を所有者が確認した場合だけ、ローカルの非公開ファイルへ取得する。CLIの標準出力・標準エラー・オプションに実際のIDを含めて共有しない。AccessDenied、ネットワークエラー、404/403、ページ欠落、既存名不明は「存在しない」と解釈しない。明確なサービス固有「対象なし」で、正しいアカウントとリージョンだと確認できる場合のみ欠在を記録する。

| 照合 | 取得操作（実行しない・引数は非公開で管理） |
| --- | --- |
| 読み取り身元 | STS GetCallerIdentity。所有者が指定したアカウントと短期の確認用身元のみ。東京を固定。#32 GitHub developer/smoke は使わない。 |
| アプリスタック | CloudFormation DescribeStacks → ListStackResources → GetTemplate。正確な3つ（ipad-game-app-storage / ipad-game-app-runtime / ipad-game-app-observability）のみ。既存の場合は ARN のスタックID部分、サービスロールなし、状態、物理ID全部を固定。以前の既定論理名 IpadGameStorage の存在も別検査するが、採用・変更はしない。 |
| 名前衝突 | 上記に加え、既存のプロジェクトDynamoDB・S3（バケット名は全AWSで一意。所有者/地域/名前を照合）、CloudFront distribution/OAC・API Gateway・Cognito pool/Hosted UI domain・Lambda/alias・ロググループを List/Describe/Get で取得。プロジェクト候補だけを抽出し、タグのない候補も保持する。データ項目・S3オブジェクト・ログ本文・Cognitoユーザーは取得しない。 |
| 保護ロール | IAM GetRole / GetPolicy / GetPolicyVersion / ListRolePolicies / GetRolePolicy / ListAttachedRolePolicies。ロールパス、Lambda専用信頼、境界、他の管理ポリシー不在を確認。OIDCプロバイダ/既存Bootstrapの所有者設定と変更経路も照合。SCP等は別で確認。 |
| 予算・復旧 | 既存の対象プロジェクトの予算だけ DescribeBudget / DescribeBudgetAction / DescribeNotificationsForBudget と対象配信・APIを照合。通知先は非公開で検証、停止は本番適用前にモック/設計を確認。本番の停止・再開・データ削除は行わない。 |
| 変更セット・テンプレート | 既に許可された別工程で所有者自身が唯一のレビュー対象を作成した後に限り、DescribeChangeSet とその GetTemplate を取得。実行・変更セット作成・リポジトリ変更はこの計画に含めない。全ページ結合の整合性を所有者が確認できない場合は HOLD。 |

既存スタック・資源一覧の照合は、変更セット作成**前**の観測を使う。CREATE の変更セット作成は REVIEW_IN_PROGRESS を発生させるため、事後にその状態を孤立した既存資源と取り違えない。変更セットは所有者が保存した実際の作成要求/変更セットARNと突合し、サービスロール指定なしを明示的に記録する。DescribeChangeSetのRoleARN省略だけでは無指定の証拠にしない。確認中に別変更や時刻の不整合があれば、レビューをやり直す。

## 非公開の固定資料と結果

1. 既存の保護設定とは分け、対象リリースのコミット・合成成果物・変更セット ARN・該当テンプレートの正規化SHA-256・許可論理ID一覧・予算停止/復旧/担当を単一の所有者レビュー資料に固定する。これは各ロールを個別手作業にする要求ではない。バケットの公開ポリシー、CloudFront OAC・Origin・no-store、認証経路、Lambdaロール/ログの保持範囲をレビューする。Cognito・API パスや IAM インラインポリシーは既知のハッシュで固定するだけでは十分ではなく、所有者が意味を確認する。既存境界や開発者ロールは変更しない。
2. Parserへの安全な入力は、外部へ保存しない private_review と private_evidence の分離スナップショット。合成テストの example() をスキーマ見本にする。全3スタックは hold / create / rank-only のいずれか。既存の明示的な所定スタックでのみ rank-only（既存物理名 ipad-game-data、変えない、ResourceChangeがData/Modify/Replacement=Falseで属性・GSI以外なし、旧テンプレートと突合）。CREATEは完全な同一候補の Add のみ。既に自動採番された表、移管、外部/親の権限を持つサービスロール、曖昧な差分、別の既存スタックの更新はこの計画外。
3. 取得された JSON をローカルで原本と照合してから、既存 RoleARN の欠在が明確な場合にのみ null を記録。完全なページ列を全て集約し、NextToken を消して合格させない。生テンプレートはJSONとして正規化し、取得した同一変更セットのテンプレートと別の所有者レビューで固定した値を比較する。probes の reviewed は読み取り事実と根拠・時刻が別の非公開資料に載る場合のみ。文字列は証拠を暗号的に認証せず、本番権限・実在する設定・タグ・現時点の状態を証明しない。JSONの雛形を機械的に補完して通してはいけない。
4. 追加課金の計画、AWS Budgetsの遅延、対象CloudFront/API停止、保存・PITR残費用と復旧の承認を別の実証として要求する。金額上限を保証しない。既存SCP、boundary、CloudFormationの呼び出し-実行権限をこの parser はシミュレートしない。後日に開発ロールを閉じるのは明示的な本人指示後のみ。
5. 出力は固定文言のみ、2 = オフライン照合一致、3 = 不一致/不明。**どちらもHOLD**。証拠ファイル名、例外、ARN、アカウント、テンプレート発行先、実名、実IDをログや GitHub Artifact に出さない。作業結果の公開は HOLD / 未確認の理由の一般化に限る。

標準ライブラリのみ。オフライン検証: このディレクトリから python3 -B -m unittest -v。実データをテストに置かない。check.py の既存の比較器を再利用している。任意の補足試験には、実アカウントと無関係な合成用の before.json・after.json・bootstrap.json を一つの一時ディレクトリに置き、IPAD_SYNTH_FIXTURES で指定する。指定がない場合だけ、そのテストをスキップする。


初回リリースの順序は[オペレーター判定票](FIRST_RELEASE_EVIDENCE.md)を参照。

既存の短期プロファイルで対象を絞る[非公開の読み取り手順](OWNER_READ_ONLY_HANDOFF.md)も参照。
